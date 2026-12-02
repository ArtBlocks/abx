// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {LibString} from "solady/utils/LibString.sol";
import {AbxBase64} from "../libraries/AbxBase64.sol";
import {AbxMem} from "../libraries/AbxMem.sol";

import {IAbxMetadataRenderer} from "../uri/IAbxMetadataRenderer.sol";
import {IAbxFieldRenderer} from "../uri/IAbxFieldRenderer.sol";
import {IAbxOnChainMetadata} from "../extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {IAbxOnChainReader} from "../extensions/onchain-metadata/IAbxOnChainReader.sol";

/// @dev Minimal view of the token's ERC-721 collection name (for the `name` fallback).
interface ICollectionName {
    function name() external view returns (string memory);
}

/// @title AbxMetadataRenderer — the canonical on-chain metadata renderer
/// @notice Assembles a token's ERC-721 JSON and a collection's ERC-7572 JSON entirely
///         on-chain, as `data:application/json;base64` URIs, by reading the token's
///         {IAbxOnChainMetadata} fields. Stateless and shared — one deployment serves
///         every ABX token on the chain. The Solidity twin of the off-chain resolver:
///         same spec, both surfaces agree on which fields resolve, which fall back, and
///         how. Spec-versioned via {specVersion}.
/// @dev Field requiredness + fallbacks:
///      - REQUIRED `name` (fallback `"{collection name} #{tokenId}"`) and `image`
///        (fallback: a simple deterministic SVG from the contract address + tokenId,
///        byte-identical to the off-chain resolver's fallback).
///      - everything else OPTIONAL → omitted when unset.
///
///      **Field resolution is two-scope:** for a token field the renderer reads the
///      TOKEN scope first, then falls back to the COLLECTION scope. So one collection-scope
///      field (e.g. `image` as a `url-template`, or a shared `description`) covers every
///      token in O(1) storage, while a per-token field overrides it. `abx_provenance`
///      marks a collection-sourced value with `[collection]`.
///
///      Supported on-chain representations: `inline` (bytes as content), `reader`
///      (call {IAbxOnChainReader.read} — stored bytes), `renderer` (call
///      {IAbxFieldRenderer.render} — COMPUTED bytes: in-chain SVG, on-chain trait arrays,
///      full HTML documents; collection-surface reads pass `tokenId = type(uint256).max`),
///      `url` (a locator, passed through), `url-template` (`{id}` → the decimal
///      `tokenId`, so one field addresses a whole IPFS/Arweave directory), and — as of v11 —
///      `ipfs`/`arweave`, projected through the collection's preferred gateway (see below).
///      NOT renderable on-chain: `keccak256`/`sha256` (off-chain custody, hash only) and any
///      off-chain-decode tag (e.g.
///      `inline-gzip`) — a required field with such a representation falls back; an
///      optional one is omitted; either way `abx_provenance` says so. Inline/`reader`
///      `image` bytes are interpreted as SVG and inline/`reader` `animation_url` bytes as
///      HTML — both wrapped as a `data:` URI (v4), since both fields are URI-valued;
///      `renderer` bytes carry their own contentType. A text-field renderer returning
///      contentType `text/uri-list` is a computed LOCATOR: its bytes land verbatim as the
///      field's value (never data-wrapped) — the canonical generator's directory branch
///      rides this.
/// @dev v2 adds the data plane's `artifacts` manifest: one namespaced array of
///      `{key, mimeType, uri}` entries, emitted only when non-empty. The protocol
///      lets an on-chain renderer omit entries that duplicate reserved keys it already emits — "an
///      EVM-efficiency reduction, never a semantic one" — and **as of v9 this renderer takes that
///      allowance for every reserved key**, so on the on-chain lanes the manifest is empty and the
///      key is omitted entirely. v2–v8 made one exception, a `renderer`-represented `image`, on the
///      grounds that its entry contributed an on-chain-declared `mimeType`. It did not: the value is
///      a `data:` URI, which states its own mediatype, so the entry's whole contribution was a
///      second copy of the image inside the same document — then base64-encoded again with it. On
///      the on-chain-SVG lane that roughly doubled the inner payload of the read this protocol most
///      wants to keep cheap. Locator/custody representations were already omitted (no honest
///      on-chain type to declare), and a `renderer` `animation_url` always was (same doubling,
///      larger document). Future sources (the staged `files` field, effect write-back locator
///      params) are additive in a later spec version.
/// @dev v3 adds the authorship + rights reserved collection fields to `contractURI` —
///      `creator`, `display_notes`, `creator_links`, `license` — each an optional text field
///      (omitted when unset), so fully-on-chain projects surface them without a dedicated
///      extension. These are reserved On-Chain Metadata keys, not events of their own.
/// @dev **Params are NOT in `tokenURI`.** v4 added an `abx_params` object here and v8 removed it.
///      It was emitted by this renderer AND by the off-chain resolver and read back by nobody: the
///      params store is enumerable on chain ({IAbxParams.tokenParamKeys} /
///      {IAbxParams.contractParamKeys} / {IAbxConfigurableParams.paramSchemaKeys}), which is
///      canonical, needs no indexer, and is what a chain-only reader should use; a code project's
///      script receives them through `tokenData`. So the projection was a third serialization of
///      data available two better ways — uncapped in size, quadratic to build, and duplicated across
///      two implementations, which is exactly the sibling drift that let a computed `image` locator
///      be data-wrapped on one path and not the other. Traits meant for marketplaces go in
///      `attributes`.
///
/// @dev Version history, because each bump changed what the document CONTAINS and `isCurrentRenderer`
///      gates on it: v5 escaped the provenance `note`; v6 changed rendered output for hostile input;
///      v7 renamed the `artist` collection field to `creator`; v8 removed `abx_params`, dropped
///      `onChain`/`verifiedAgainstChain` from `abx_provenance`, and made a computed `text/uri-list`
///      locator land verbatim for `image` as it already did for `animation_url`; v9 stopped
///      duplicating a computed `image` into `artifacts` (so the manifest key no longer appears on
///      the on-chain lanes) and deleted three orphaned `abx_params`-era param getters; v10 started
///      projecting four reserved keys the spec had always listed and this renderer never emitted —
///      `background_color` and `youtube_url` on the token, `banner_image` and `featured_image` on
///      the collection — and deleted the last four `abx_params`-era constants; v11 finished the
///      `ipfs` / `arweave` projection (below), which moves two representations out of the
///      fallback set and into the document; v12 declared stored image types (below); v13 changed
///      how the document is built and nothing in it (below).
///
/// @dev **v13 — the same documents, built once.** Given the gas v12 needs for a call, every
///      `tokenURI` and `contractURI` is byte-identical to v12's — same reads in the same order, same
///      reverts — which `test/RendererParity.t.sol` checks by running the deployed v12 bytecode beside
///      this one over every branch, hostile inputs and fuzzed return shapes included. Two edges are
///      not identical by nature: under gas pressure the two fail at different budgets (v13 finishes
///      where v12 runs out), and for a malformed foreign length within a few megabytes of 2^64 the
///      revert data can be `Panic(0x41)` on one and empty on the other (see {AbxMem.dynamicReturn}).
///      The version moves
///      because the runtime did, and because a v12 renderer is now the expensive way to serve the
///      same bytes: on a code project whose dependency rides on chain (an AB500 library through the
///      dependency registry, hundreds of kilobytes of base64) v12 spends most of its gas copying.
///      v13 records the JSON as pieces and writes it once into the buffer it returns from
///      (see "the document, built once"), base64-encodes with {AbxBase64} (24 bytes per step), skips
///      `escapeJSON` over base64 payloads (provably the identity there), copies a field renderer's
///      or reader's return once instead of decoding and re-encoding it, and streams the generator's
///      HTML document straight into its place in the output.
///
/// @dev **v11 — `ipfs` / `arweave` resolve on-chain, through a gateway the collection chooses.**
///      The spec said "CID/txid encoding is a later spec version" and that was a fig leaf: the
///      values were already UTF-8 CID / txid strings, and the canonical generator had wrapped
///      directory `code` roots for as long as it had existed. The renderer never learned the wrap,
///      so the two representations that are content-addressed — the two where the locator IS the
///      integrity hash, the ones this protocol tells creators to prefer — were the two it could not
///      serve. The visible cost was that `abx deploy --onchain-uri --backend ipfs|arweave` had to
///      bake a gateway HOST into a `url` field to produce a renderable document, which welded a
///      hostname the creator could then never migrate and made `abx_provenance` report
///      `source: url` for bytes that live on IPFS. The chain stopped saying what was true.
///
///      Emitting a raw `ipfs://` would have been the easy wrong answer — browsers, wallets and most
///      marketplaces do not dereference it. So the real question was never the encoding; it was
///      WHOSE https, and WHEN it is bound. The answer splits the two facts that the baked URL had
///      fused: the CID/txid stays identity, in the field, under that field's own lock; the serving
///      prefix is a project-wide preference, in the two reserved COLLECTION-scope fields
///      {F_GATEWAY_IPFS} / {F_GATEWAY_ARWEAVE}, with the public floors as the fallback. A dead or
///      slow gateway is then a REPOINT — one `setContractField`, one ERC-4906 ping, every token
///      moved — and never a rewrite of `image` and never a rot.
///
///      Art Blocks V3 Flex kept the same two facts apart (`preferredIPFSGateway` on the core, the
///      CID on the asset) but left the concatenation to the artist's script, which is right for an
///      asset the PROGRAM loads and wrong for the `image` a MARKETPLACE reads. Here the renderer is
///      the concatenator, so a wallet gets an `https://` without the piece having to know a gateway.
///
///      Those two keys are a serving preference and NOT metadata: nothing projects them into
///      `tokenURI` or `contractURI` (this renderer emits a fixed key list), and the off-chain
///      resolver excludes them from the data plane's `artifacts` listing. Storing them in the field
///      store rather than as new token getters is what kept this a two-singleton change: the store
///      already gives an owner-gated setter, a `ContractFieldSet` event, the ERC-4906 ping and a
///      per-field freeze on all six token kinds, so no token implementation, factory, or
///      `initialize` ABI moved. (`SeriesCode` had 862 bytes of EIP-170 headroom; the getter pair the
///      design first called for measured 909.)
///
/// @dev **v12:** stored image bytes declare their media type. Through v11 every `inline` / `reader`
///      `image` was wrapped as `data:image/svg+xml`, whatever the bytes were — while the CLI staged
///      JPEG, PNG, GIF and WebP files behind a `reader` field. The served `image` was a raster
///      labelled SVG, which browsers and marketplaces refuse to draw, and nothing in the document
///      said so: the bytes matched the source file exactly, only the label was wrong.
///
///      The type is DECLARED, never sniffed, in the reserved field {F_IMAGE_TYPE}
///      (`abx_image_type`, `inline`, token scope then collection scope — the same fallback the
///      `image` field itself takes). Unset or malformed → `image/svg+xml`, so every token that
///      rendered under v11 renders byte-identically here. Like the gateway keys it is a serving
///      declaration, not metadata: never projected, never an artifact, and freezable with the
///      field store's own per-field lock.
///
/// @dev **Which keys this renderer projects, and which are the resolver's alone.** The field store is
///      one; serving is two planes, and they are not meant to match key-for-key. This renderer emits
///      what a chain-reachable representation can produce (`inline` / `reader` / `renderer` / `url` /
///      `url-template`), falling back or omitting otherwise and saying which in `abx_provenance`. The
///      off-chain resolver may add what an `eth_call` cannot: `abx_provenance.status` (re-hashing
///      gateway bytes is off-chain work), the operator `display.*` overlay, effect and live-view
///      seams, the `artifacts` listing, a collection `image` courtesy drawn from a representative
///      token (a contract has no token id on `contractURI`), `image_data`, and any value behind an
///      off-chain load or decode (`keccak256` / `sha256` / `*-gzip`).
///      The maintained metadata documentation carries the authoritative three-list table. What must
///      NOT happen is the two planes disagreeing on a key BOTH can emit — that sibling drift is what
///      produced the computed-`image` wrapping bug and the `abx_params` duplication.
/// @dev **v5:** the `abx_provenance` `note` is JSON-escaped. Before it was not,
///      and `note` carries up to 32 raw bytes of a field's owner-chosen `representation` — enough to
///      close the JSON string and write new structure: 23 bytes flipped `onChain` from false to true
///      while keeping the document valid, 28 injected a top-level `"image"` that shadowed the real
///      one, and a single `"` made `tokenURI` unparseable for every consumer. A provenance block the
///      party it exists to hold accountable can rewrite is worse than none, so this is a version bump
///      and not a silent patch: a project pointed at a v4 renderer must be able to tell.
contract AbxMetadataRenderer is IAbxMetadataRenderer {
    uint256 private constant SPEC_VERSION = 13;

    /// @dev The tokenId a field renderer receives for collection-surface reads (no token).
    uint256 private constant COLLECTION_TOKEN_ID = type(uint256).max;

    // field tags — bytes32 string literals mirroring the off-chain METADATA_FIELD vocab.
    bytes32 private constant F_NAME = "name";
    bytes32 private constant F_DESCRIPTION = "description";
    bytes32 private constant F_IMAGE = "image";
    bytes32 private constant F_ANIMATION_URL = "animation_url";
    bytes32 private constant F_EXTERNAL_URL = "external_url";
    bytes32 private constant F_ATTRIBUTES = "attributes";
    bytes32 private constant F_BACKGROUND_COLOR = "background_color";
    bytes32 private constant F_YOUTUBE_URL = "youtube_url";
    bytes32 private constant F_EXTERNAL_LINK = "external_link";
    bytes32 private constant F_BANNER_IMAGE = "banner_image";
    bytes32 private constant F_FEATURED_IMAGE = "featured_image";
    // authorship + rights (collection scope) — reserved fields, projected into contractURI (v3).
    bytes32 private constant F_CREATOR = "creator";
    bytes32 private constant F_DISPLAY_NOTES = "display_notes";
    bytes32 private constant F_CREATOR_LINKS = "creator_links";
    bytes32 private constant F_LICENSE = "license";

    // reserved tokenData coordinates — never enumerated as params (the params store already
    // excludes `seed` from its key lists; the rest are defensive against a hostile list).

    // representation tags this renderer can resolve on-chain.
    bytes32 private constant R_INLINE = "inline";
    bytes32 private constant R_READER = "reader";
    bytes32 private constant R_RENDERER = "renderer";
    bytes32 private constant R_URL = "url";
    bytes32 private constant R_URL_TEMPLATE = "url-template";
    bytes32 private constant R_IPFS = "ipfs";
    bytes32 private constant R_ARWEAVE = "arweave";

    // Reserved COLLECTION-scope fields carrying the project's preferred gateway prefixes (v11).
    // A serving preference, not metadata: never projected into `tokenURI` / `contractURI`, and
    // excluded from the data plane's `artifacts` listing on the off-chain side. Owner-settable
    // through the field store's existing `setContractField` (owner-gated, `ContractFieldSet`,
    // ERC-4906 `BatchMetadataUpdate`) and freezable per field, so this needed no token-contract
    // surface of its own.
    bytes32 private constant F_GATEWAY_IPFS = "abx_gateway_ipfs";
    bytes32 private constant F_GATEWAY_ARWEAVE = "abx_gateway_arweave";

    // Reserved field declaring the media type of stored (`inline` / `reader`) image bytes (v12).
    // Token scope, else collection scope; only `inline` counts. See {_imageType}.
    bytes32 private constant F_IMAGE_TYPE = "abx_image_type";

    /// @dev The public floors, used when a collection states no preference. Constants rather
    ///      than constructor args so the renderer stays argument-free and `predictRenderer()`
    ///      remains `CREATE2(salt, creationCode)` with nothing appended.
    string private constant FLOOR_IPFS = "https://ipfs.io/ipfs/";
    string private constant FLOOR_ARWEAVE = "https://arweave.net/";

    /// @dev The content type inline/`reader` `animation_url` bytes are wrapped with (v4) —
    ///      the twin of the SVG assumption inline/`reader` `image` bytes already ride.
    string private constant CT_HTML = "text/html";

    /// @dev The media type stored image bytes are wrapped with when `abx_image_type` is unset (v1–v11
    ///      applied it unconditionally).
    string private constant CT_SVG = "image/svg+xml";

    /// @inheritdoc IAbxMetadataRenderer
    function specVersion() external pure returns (uint256) {
        return SPEC_VERSION;
    }

    // ── token metadata (ERC-721 JSON) ────────────────────────────────────────--

    /// @inheritdoc IAbxMetadataRenderer
    function tokenURI(address token, uint256 tokenId) external view returns (string memory) {
        Doc memory doc = _doc();
        // required: name + image (always resolve to something)
        (string memory nameVal, string memory nameProv) = _resolveName(token, tokenId);
        (string memory imageText, bytes memory imageBody, string memory imageProv) =
            _resolveImage(token, tokenId);

        _add(
            doc,
            string.concat(
                '{"name":"', LibString.escapeJSON(nameVal), '","image":"', LibString.escapeJSON(imageText)
            )
        );
        _addBase64(doc, imageBody);
        _add(doc, '"');
        string memory prov = string.concat(nameProv, ",", imageProv);

        // optional text fields → omit when unset (or unrenderable).
        prov = _appendText(doc, token, tokenId, F_DESCRIPTION, "description", prov);
        prov = _appendText(doc, token, tokenId, F_EXTERNAL_URL, "external_url", prov);
        prov = _appendText(doc, token, tokenId, F_ANIMATION_URL, "animation_url", prov);
        // v10: two more reserved token keys the spec has always listed and this renderer never
        // projected — a documented reserved key that neither surface emits is a protocol hole, not a
        // saved byte.
        prov = _appendText(doc, token, tokenId, F_BACKGROUND_COLOR, "background_color", prov);
        prov = _appendText(doc, token, tokenId, F_YOUTUBE_URL, "youtube_url", prov);

        // optional attributes → embed inline JSON verbatim when present.
        prov = _appendAttributes(doc, token, tokenId, prov);

        // (v9+: no `artifacts` member on this surface — every reserved-key duplicate is omitted, so
        // the manifest is always empty here and the key never appears. See the contract natspec.)
        _add(doc, ',"abx_provenance":[');
        _add(doc, prov);
        _add(doc, "]}");
        _emitJsonDataUri(doc);
    }

    // ── collection metadata (ERC-7572 JSON) ──────────────────────────────────--

    /// @inheritdoc IAbxMetadataRenderer
    function contractURI(address token) external view returns (string memory) {
        Doc memory doc = _doc();
        // required: name (fallback = the ERC-721 collection name). image is omitted by spec.
        (bytes32 rep, bytes memory value) = IAbxOnChainMetadata(token).contractField(F_NAME);
        string memory nameVal;
        string memory prov;
        if (value.length != 0 && (rep == R_INLINE || rep == R_READER)) {
            nameVal = _text(rep, value);
            prov = _prov("name", rep == R_INLINE ? "inline" : "reader", _sourceNote(rep));
        } else {
            // ERC-721 collection name is on-chain storage → reconstructable from chain alone.
            nameVal = ICollectionName(token).name();
            prov = _prov("name", "fallback", "on-chain (ERC-721 name())");
        }

        _add(doc, string.concat('{"name":"', LibString.escapeJSON(nameVal), '"'));
        prov = _appendContractText(doc, token, F_DESCRIPTION, "description", prov);
        prov = _appendContractText(doc, token, F_EXTERNAL_LINK, "external_link", prov);
        // authorship + rights — optional reserved collection fields (omitted when unset).
        prov = _appendContractText(doc, token, F_CREATOR, "creator", prov);
        prov = _appendContractText(doc, token, F_DISPLAY_NOTES, "display_notes", prov);
        prov = _appendContractText(doc, token, F_CREATOR_LINKS, "creator_links", prov);
        prov = _appendContractText(doc, token, F_LICENSE, "license", prov);
        // v10: the two reserved COLLECTION image keys, same omission as the token pair above. Locators
        // or inline strings either way, so `_appendContractText` handles them; `url-template` is
        // meaningless at collection scope and it already omits that.
        prov = _appendContractText(doc, token, F_BANNER_IMAGE, "banner_image", prov);
        prov = _appendContractText(doc, token, F_FEATURED_IMAGE, "featured_image", prov);

        _add(doc, ',"abx_provenance":[');
        _add(doc, prov);
        _add(doc, "]}");
        _emitJsonDataUri(doc);
    }

    // ── field resolution ──────────────────────────────────────────────────────

    /// @dev Read a token field with COLLECTION-scope fallback: token scope first, else the
    ///      contract-wide field. `fromCollection` is true when the value came from the
    ///      collection scope (both empty → returns empty, `fromCollection` false).
    function _field(address token, uint256 tokenId, bytes32 field)
        private
        view
        returns (bytes32 rep, bytes memory value, bool fromCollection)
    {
        (rep, value) = IAbxOnChainMetadata(token).tokenField(tokenId, field);
        if (value.length != 0) return (rep, value, false);
        (bytes32 crep, bytes memory cval) = IAbxOnChainMetadata(token).contractField(field);
        if (cval.length != 0) return (crep, cval, true);
        return (rep, value, false);
    }

    /// @dev Required `name`: on-chain value (token→collection) if renderable, else
    ///      `"{collection name} #{id}"`.
    function _resolveName(address token, uint256 tokenId)
        private
        view
        returns (string memory value, string memory prov)
    {
        (bytes32 rep, bytes memory v, bool fromColl) = _field(token, tokenId, F_NAME);
        if (v.length != 0 && (rep == R_INLINE || rep == R_READER)) {
            return (
                _text(rep, v),
                _prov(
                    "name",
                    rep == R_INLINE ? "inline" : "reader",
                    _scopeNote(_sourceNote(rep), fromColl)
                )
            );
        }
        if (v.length != 0 && rep == R_RENDERER) {
            (, bytes memory data) = _renderField(v, token, tokenId, F_NAME);
            return (
                string(data),
                _prov("name", "renderer", _scopeNote(_sourceNote(rep), fromColl))
            );
        }
        // The ERC-721 collection name lives in on-chain contract storage and the tokenId is
        // on-chain, so the composed `{name} #{id}` is fully reconstructable from chain alone —
        // onChain is true. `source: "fallback"` only means "not from the metadata field store."
        string memory composed =
            string.concat(ICollectionName(token).name(), " #", LibString.toString(tokenId));
        return (composed, _prov("name", "fallback", "on-chain (ERC-721 name() + #id)"));
    }

    /// @dev Required `image`: a `data:` URI / locator if renderable on-chain (token→collection),
    ///      else a deterministic fallback SVG. Inline/reader bytes are wrapped with the declared
    ///      `abx_image_type`, else as SVG (v12; see {_imageType}).
    ///
    ///      The value comes back in two parts, `text` then `body`: the field's value is
    ///      `text ‖ base64(body)`. A `data:` URI splits as `("data:<type>;base64,", payload)` and
    ///      anything else is all `text` with an empty `body`. The split is what lets the payload be
    ///      base64'd once, straight into the document, and skip the JSON escape — see {_addBase64}.
    ///      (v2–v8 also returned an `artifacts` entry from here; v9+ omits every reserved-key
    ///      duplicate, so there is none — see the contract natspec.)
    function _resolveImage(address token, uint256 tokenId)
        private
        view
        returns (string memory text, bytes memory body, string memory prov)
    {
        (bytes32 rep, bytes memory v, bool fromColl) = _field(token, tokenId, F_IMAGE);
        if (v.length != 0) {
            if (rep == R_INLINE) {
                return (
                    _dataUriText(_imageType(token, tokenId)),
                    v,
                    _prov("image", "inline", _scopeNote(_sourceNote(R_INLINE), fromColl))
                );
            }
            if (rep == R_READER) {
                // the declared type is read before the reader, as it always was
                text = _dataUriText(_imageType(token, tokenId));
                return (
                    text,
                    _readViaReader(v),
                    _prov("image", "reader", _scopeNote(_sourceNote(R_READER), fromColl))
                );
            }
            if (rep == R_URL) {
                return (
                    string(v),
                    "",
                    _prov("image", "url", _scopeNote(_sourceNote(R_URL), fromColl))
                );
            }
            if (rep == R_URL_TEMPLATE) {
                return (
                    _applyTemplate(v, tokenId),
                    "",
                    _prov("image", "url-template", _scopeNote(_sourceNote(R_URL_TEMPLATE), fromColl))
                );
            }
            if (rep == R_IPFS || rep == R_ARWEAVE) {
                string memory wrapped = _gatewayUrl(token, rep, v, tokenId, true);
                if (bytes(wrapped).length != 0) {
                    return (
                        wrapped,
                        "",
                        _prov(
                            "image", _sourceOf(rep), _scopeNote(_sourceNote(rep), fromColl)
                        )
                    );
                }
            }
            if (rep == R_RENDERER) {
                (text, body) = _computedField(v, token, tokenId, F_IMAGE, true);
                // NO `artifacts` entry, in either direction, and for two different reasons that
                // happen to agree. A computed LOCATOR declares the POINTER's type, not the content's —
                // there is no honest `mimeType` to put in the manifest. Computed CONTENT used to get
                // an entry, which meant the whole base64 data URI was emitted TWICE — once as `image`,
                // once inside `artifacts` — and then the entire document was base64-encoded around
                // both. The data-plane rules allow an on-chain renderer to omit entries that
                // duplicate reserved keys it already emits — "an EVM-efficiency reduction, never a
                // semantic one" — and a `data:` URI already carries its own mediatype.
                return (
                    text,
                    body,
                    _prov("image", "renderer", _scopeNote(_sourceNote(rep), fromColl))
                );
            }
            // present, but this representation isn't on-chain-renderable here.
            (text, body) = _fallbackImage(token, tokenId);
            return (text, body, _prov("image", "fallback", _unrenderableNote(rep)));
        }
        (text, body) = _fallbackImage(token, tokenId);
        return (text, body, _prov("image", "fallback", "fallback - image field unset"));
    }

    /// @dev Append an optional token text field (token→collection scope) to `doc`/`prov`;
    ///      omit when unset or unrenderable (noting the omission when a value existed).
    function _appendText(
        Doc memory doc,
        address token,
        uint256 tokenId,
        bytes32 field,
        string memory key,
        string memory prov
    ) private view returns (string memory) {
        (bytes32 rep, bytes memory v, bool fromColl) = _field(token, tokenId, field);
        if (v.length == 0) return prov; // unset → silently omit
        if (rep == R_INLINE || rep == R_READER) {
            // `animation_url` is URI-valued: stored bytes ARE the document, so they wrap as a
            // data: URI exactly as `image` does (v4). Every other text field carries its bytes.
            string memory val = _text(rep, v);
            if (field == F_ANIMATION_URL) {
                _addValue(doc, key, _dataUriText(CT_HTML), bytes(val));
            } else {
                _addValue(doc, key, val, "");
            }
            prov = string.concat(
                prov, ",", _prov(key, _sourceOf(rep), _scopeNote(_sourceNote(rep), fromColl))
            );
        } else if (rep == R_URL || rep == R_URL_TEMPLATE || rep == R_IPFS || rep == R_ARWEAVE) {
            string memory val;
            if (rep == R_IPFS || rep == R_ARWEAVE) {
                val = _gatewayUrl(token, rep, v, tokenId, true);
                // `ipfs://` with nothing after it is a locator that locates nothing — omit it
                // rather than emit a bare gateway prefix that 404s.
                if (bytes(val).length == 0) {
                    return string.concat(prov, ",", _prov(key, "omitted", _unrenderableNote(rep)));
                }
            } else {
                val = rep == R_URL_TEMPLATE ? _applyTemplate(v, tokenId) : string(v);
            }
            _addValue(doc, key, val, "");
            prov = string.concat(
                prov,
                ",",
                _prov(key, _sourceOf(rep), _scopeNote(_sourceNote(rep), fromColl))
            );
        } else if (rep == R_RENDERER) {
            // computed: URI-valued fields become a data: URI; text fields carry the bytes.
            // EXCEPTION — contentType `text/uri-list` (RFC 2483: "this payload is a URI"):
            // the computed bytes ARE a locator and land VERBATIM as the field's value, never
            // data-wrapped, so a renderer-computed URL (e.g. the canonical generator's
            // directory branch) stays dereferenceable to marketplaces. Coherent across every
            // text field this path serves.
            if (field == F_ANIMATION_URL) {
                _streamComputed(doc, v, token, tokenId, key);
            } else {
                (string memory text, bytes memory body) = _computedField(v, token, tokenId, field, false);
                _addValue(doc, key, text, body);
            }
            prov = string.concat(
                prov, ",", _prov(key, "renderer", _scopeNote(_sourceNote(rep), fromColl))
            );
        } else {
            // present but unrenderable on-chain → omit the field, record why.
            prov = string.concat(prov, ",", _prov(key, "omitted", _unrenderableNote(rep)));
        }
        return prov;
    }

    /// @dev Append optional `attributes` (token→collection scope) — embedded verbatim only when
    ///      carried as inline JSON.
    function _appendAttributes(Doc memory doc, address token, uint256 tokenId, string memory prov)
        private
        view
        returns (string memory)
    {
        (bytes32 rep, bytes memory v, bool fromColl) = _field(token, tokenId, F_ATTRIBUTES);
        if (v.length == 0) return prov;
        if (rep == R_INLINE) {
            // RAW JSON, verbatim and unvalidated — that is what `inline` MEANS for this field.
            // `attributes` is an array, so it cannot be a quoted string, so there is nothing to
            // escape: the owner is writing JSON directly into the document by design.
            //
            // A malformed value therefore breaks the document, and a value like `[…],"image":"…"`
            // appends a sibling member that a last-wins parser prefers. Both are the OWNER doing
            // something to their OWN collection, and neither reaches anything they could not do
            // more directly — `image` is a field they already set. Structure-checking this on chain
            // would mean a JSON parser in Solidity to prevent a creator from misrepresenting their
            // own project, which is a trust question, not a protocol one. See
            // `site/content/docs/protocol/owner-powers.mdx`.
            _add(doc, ',"attributes":');
            _add(doc, string(v));
            prov = string.concat(
                prov,
                ",",
                _prov("attributes", "inline", _scopeNote(_sourceNote(R_INLINE), fromColl))
            );
        } else if (rep == R_RENDERER) {
            // computed trait array — embedded verbatim (contentType application/json by convention)
            (, bytes memory data) = _renderField(v, token, tokenId, F_ATTRIBUTES);
            // An empty render would splice to `,"attributes":,` — not "the owner wrote something
            // odd", but no value at all in a position that requires one, giving a document no parser
            // can read. Omit the field instead, which is what every other unrenderable value does
            // here. One length check, and it turns a silent brick into a missing field.
            if (data.length == 0) return prov;
            // the RENDERED bytes are the array here, not `v` (which encodes the renderer address)
            _add(doc, ',"attributes":');
            _add(doc, string(data));
            prov = string.concat(
                prov,
                ",",
                _prov("attributes", "renderer", _scopeNote(_sourceNote(rep), fromColl))
            );
        } else {
            prov = string.concat(
                prov, ",", _prov("attributes", "omitted", _unrenderableNote(rep))
            );
        }
        return prov;
    }

    /// @dev Collection-scope counterpart of {_appendText} (ERC-7572, no tokenId → no template).
    function _appendContractText(
        Doc memory doc,
        address token,
        bytes32 field,
        string memory key,
        string memory prov
    ) private view returns (string memory) {
        (bytes32 rep, bytes memory v) = IAbxOnChainMetadata(token).contractField(field);
        if (v.length == 0) return prov;
        if (rep == R_INLINE || rep == R_READER || rep == R_URL) {
            _addValue(doc, key, _text(rep, v), "");
            prov = string.concat(
                prov, ",", _prov(key, _sourceOf(rep), _sourceNote(rep))
            );
        } else if (rep == R_IPFS || rep == R_ARWEAVE) {
            // No tokenId on the collection surface, so no `{id}` substitution — the same reason
            // `url-template` is omitted here.
            string memory val = _gatewayUrl(token, rep, v, COLLECTION_TOKEN_ID, false);
            if (bytes(val).length == 0) {
                return string.concat(prov, ",", _prov(key, "omitted", _unrenderableNote(rep)));
            }
            _addValue(doc, key, val, "");
            prov = string.concat(prov, ",", _prov(key, _sourceOf(rep), _sourceNote(rep)));
        } else if (rep == R_RENDERER) {
            // collection surface has no token — the sentinel id tells the renderer so.
            (, bytes memory data) = _renderField(v, token, COLLECTION_TOKEN_ID, field);
            _addValue(doc, key, string(data), "");
            prov = string.concat(prov, ",", _prov(key, "renderer", _sourceNote(rep)));
        } else {
            prov = string.concat(prov, ",", _prov(key, "omitted", _unrenderableNote(rep)));
        }
        return prov;
    }

    /// @dev Project a content-addressed locator (`ipfs` / `arweave`) into the `https://` URL a
    ///      marketplace or wallet can actually dereference. The CID/txid stays identity; the
    ///      serving prefix is the collection's, so a dead or slow gateway is a REPOINT (one
    ///      `setContractField`, one ERC-4906 ping) and never a rewrite of `image`.
    ///
    ///      Emitting a raw `ipfs://` here is the easy wrong answer — browsers, wallets and most
    ///      marketplaces do not resolve it — which is why this representation used to fall back
    ///      instead, and why `--onchain-uri --backend ipfs` had to bake a gateway host into a
    ///      `url` field and misreport its own provenance as `source: url`.
    ///
    ///      Order matters: strip the scheme, THEN template, THEN check for an absolute URL. A
    ///      value that already names its own host is emitted verbatim — never double-prefixed.
    /// @param template whether `{id}` substitution applies (false on the collection surface,
    ///        which has no tokenId — the same reason `url-template` is omitted there).
    /// @return The https URL, or the empty string when the value locates nothing (caller omits).
    function _gatewayUrl(
        address token,
        bytes32 rep,
        bytes memory v,
        uint256 tokenId,
        bool template
    ) private view returns (string memory) {
        string memory id = string(v);
        if (rep == R_IPFS) {
            if (LibString.startsWith(id, "ipfs://")) id = LibString.slice(id, 7);
        } else if (LibString.startsWith(id, "ar://")) {
            id = LibString.slice(id, 5);
        }
        if (bytes(id).length == 0) return "";
        // One collection-scope `ipfs` field addresses a whole pinned directory (`<cid>/{id}.png`),
        // the O(1) series pattern `url-template` already serves for non-content-addressed hosts.
        if (template) id = LibString.replace(id, "{id}", LibString.toString(tokenId));
        if (LibString.startsWith(id, "https://") || LibString.startsWith(id, "http://")) return id;
        return string.concat(_gatewayPrefix(token, rep), id);
    }

    /// @dev The collection's preferred gateway prefix for a scheme, else the public floor. Read
    ///      from the reserved COLLECTION-scope field only: a gateway is a project-wide serving
    ///      preference, so there is deliberately no token-scope override to disagree with it.
    ///      Only an `inline` value counts — a prefix is a short UTF-8 string, and accepting one
    ///      representation keeps this rule identical on both serving planes.
    function _gatewayPrefix(address token, bytes32 rep) private view returns (string memory) {
        (bytes32 grep, bytes memory gv) = IAbxOnChainMetadata(token).contractField(
            rep == R_IPFS ? F_GATEWAY_IPFS : F_GATEWAY_ARWEAVE
        );
        if (gv.length != 0 && grep == R_INLINE) return string(gv);
        return rep == R_IPFS ? FLOOR_IPFS : FLOOR_ARWEAVE;
    }

    /// @dev The media type of stored image bytes: the declared `abx_image_type` (token scope, else
    ///      collection scope) when it is `inline` and a well-formed `image/*` type, else SVG.
    ///
    ///      The value is owner-chosen and lands inside a `data:` URI, whose mediatype ends at the
    ///      first `,` and takes parameters after `;`. An unrestricted string could therefore make
    ///      part of the type the payload. {_isImageType} admits only `image/` plus a lowercase
    ///      RFC 6838 subtype, so neither delimiter can appear, and anything else renders exactly as
    ///      v11 did rather than producing a document no consumer can read.
    function _imageType(address token, uint256 tokenId) private view returns (string memory) {
        (bytes32 rep, bytes memory v,) = _field(token, tokenId, F_IMAGE_TYPE);
        if (rep == R_INLINE && _isImageType(v)) return string(v);
        return CT_SVG;
    }

    /// @dev `image/` followed by 1–58 of `[a-z0-9.+-]`, starting with a letter or digit.
    function _isImageType(bytes memory v) private pure returns (bool) {
        uint256 n = v.length;
        if (n < 7 || n > 64) return false;
        if (!LibString.startsWith(string(v), "image/")) return false;
        for (uint256 i = 6; i < n; ++i) {
            uint8 c = uint8(v[i]);
            bool alnum = (c >= 0x61 && c <= 0x7A) || (c >= 0x30 && c <= 0x39);
            if (!alnum && (i == 6 || (c != 0x2B && c != 0x2D && c != 0x2E))) return false;
        }
        return true;
    }

    /// @dev Substitute the decimal `tokenId` for every `{id}` in a URL template.
    function _applyTemplate(bytes memory tmpl, uint256 tokenId)
        private
        pure
        returns (string memory)
    {
        return LibString.replace(string(tmpl), "{id}", LibString.toString(tokenId));
    }

    /// @dev Decode an inline/reader text value to a string (reader → call read(pointer)).
    function _text(bytes32 rep, bytes memory v) private view returns (string memory) {
        return rep == R_READER ? string(_readViaReader(v)) : string(v);
    }

    /// @dev A `reader` field's value is `abi.encode(address reader, address pointer)`. The read is
    ///      `IAbxOnChainReader(reader).read(pointer)` with the typed call's exact semantics — a revert
    ///      bubbles, a return the ABI decoder would refuse reverts as it would — copied once.
    function _readViaReader(bytes memory v) private view returns (bytes memory data) {
        (address reader, address pointer) = abi.decode(v, (address, address));
        bool ok;
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, shl(224, 0xa087a87e)) // read(address)
            mstore(add(m, 0x04), pointer)
            ok := staticcall(gas(), reader, m, 0x24, 0x00, 0x00)
        }
        if (!ok) AbxMem.bubble();
        (uint256 off, uint256 len) = AbxMem.dynamicReturn(0x00, 0x20);
        data = _copyReturn(off, len);
    }

    /// @dev A `renderer` field's value is `abi.encode(address fieldRenderer)` — computed bytes.
    ///      `IAbxFieldRenderer(fieldRenderer).render(token, tokenId, field)` with the typed call's exact
    ///      semantics (see {AbxMem.dynamicReturn}), each member copied once. A field renderer's
    ///      payload is the largest thing this contract handles — the canonical generator's whole
    ///      document — so the decode-then-copy the typed call did was a full extra copy of it.
    function _renderField(bytes memory v, address token, uint256 tokenId, bytes32 field)
        private
        view
        returns (string memory contentType, bytes memory data)
    {
        uint256 dataOff;
        uint256 dataLen;
        (contentType, dataOff, dataLen) = _renderFieldRaw(v, token, tokenId, field);
        data = _copyReturn(dataOff, dataLen);
    }

    /// @dev {_renderField} with `data` left where it is — in the return data, at `dataOff` — for a
    ///      caller that copies it straight to its final place ({_streamValue}). Valid only until the
    ///      next external call (the identity precompile included).
    function _renderFieldRaw(bytes memory v, address token, uint256 tokenId, bytes32 field)
        private
        view
        returns (string memory contentType, uint256 dataOff, uint256 dataLen)
    {
        address fieldRenderer = abi.decode(v, (address));
        bool ok;
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, shl(224, 0x7e60f4f6)) // render(address,uint256,bytes32)
            mstore(add(m, 0x04), token)
            mstore(add(m, 0x24), tokenId)
            mstore(add(m, 0x44), field)
            ok := staticcall(gas(), fieldRenderer, m, 0x64, 0x00, 0x00)
        }
        if (!ok) AbxMem.bubble();
        (uint256 typeOff, uint256 typeLen) = AbxMem.dynamicReturn(0x00, 0x40);
        (dataOff, dataLen) = AbxMem.dynamicReturn(0x20, 0x40);
        contentType = string(_copyReturn(typeOff, typeLen));
    }

    /// @dev `len` bytes of the return data from `off`, as a fresh `bytes` with a zeroed tail word.
    function _copyReturn(uint256 off, uint256 len) private pure returns (bytes memory out) {
        assembly ("memory-safe") {
            out := mload(0x40)
            mstore(out, len)
            returndatacopy(add(out, 0x20), off, len)
            let end := add(add(out, 0x20), len)
            mstore(end, 0)
            mstore(0x40, add(end, 0x20))
        }
    }

    /// @dev A field computed by a field renderer, resolved to its final value — as
    ///      `text ‖ base64(body)` (see {_resolveImage}). THE one implementation of the URI-valued rule
    ///      — `image` and `animation_url` each had their own and only one of them honored it, so a
    ///      computed `image` locator came out as `data:text/uri-list;base64,…`, which no marketplace
    ///      dereferences.
    ///
    ///      `text/uri-list` (RFC 2483: "this payload is a URI") is the renderer DECLARING that it
    ///      computed a locator rather than content. That is a content type we are told, not a string
    ///      we inspect — the renderer never parses a value to guess what it points at.
    /// @param uriValued whether this field's value must be dereferenceable (`image`,
    ///        `animation_url`). Text fields carry their bytes raw either way.
    function _computedField(
        bytes memory v,
        address token,
        uint256 tokenId,
        bytes32 field,
        bool uriValued
    ) private view returns (string memory text, bytes memory body) {
        (string memory contentType, bytes memory data) = _renderField(v, token, tokenId, field);
        bool isLocator = LibString.eq(contentType, "text/uri-list");
        if (uriValued && !isLocator) return (_dataUriText(contentType), data);
        return (string(data), "");
    }

    /// @dev The text in front of a `data:` URI's payload: `data:<contentType>;base64,`.
    ///
    ///      `contentType` is taken verbatim from the field renderer. A `data:` URL's mediatype ends
    ///      at the first comma, so a renderer returning `text/html,<script>…` would make the markup
    ///      the payload rather than the base64 that follows. That renderer is a contract the project
    ///      owner chose and pointed this field at — an owner who wants script in their own
    ///      `animation_url` can put it there directly, so constraining the string here would buy
    ///      nothing and cost every render. Trust boundary, not a validation gap.
    function _dataUriText(string memory contentType) private pure returns (string memory) {
        return string.concat("data:", contentType, ";base64,");
    }

    /// @dev Deterministic placeholder SVG — background from the address, label `#tokenId`.
    ///      Byte-identical to the off-chain resolver's `fallbackImageSvg`. As `(text, body)`.
    function _fallbackImage(address token, uint256 tokenId)
        private
        pure
        returns (string memory text, bytes memory body)
    {
        string memory color = LibString.slice(LibString.toHexStringNoPrefix(token), 0, 6);
        body = bytes(
            string.concat(
                '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500"><rect width="500" height="500" fill="#',
                color,
                '"/><text x="250" y="264" font-family="monospace" font-size="42" fill="#ffffff" text-anchor="middle">#',
                LibString.toString(tokenId),
                "</text></svg>"
            )
        );
        return ("data:image/svg+xml;base64,", body);
    }

    // ── the document, built once ─────────────────────────────────────────────--
    //
    // Through v12 the JSON grew by `string.concat` — every field copied everything before it, so the
    // fields after `animation_url` each re-copied the whole multi-megabyte HTML document — then every
    // `data:` payload went through Solady's table encoder, `escapeJSON` walked that base64 byte by
    // byte, and the finished JSON was copied once more into a base64 of its own. v13 records the
    // document as a list of pieces instead and writes it ONCE, at the end, into the buffer it is
    // returned from:
    //
    //   [0x20][length]["data:application/json;base64,"][base64(JSON) …]
    //                                                    ↑ the JSON itself is laid down here first,
    //                                                      `ceil(L / 3) + 64` bytes in, and encoded
    //                                                      in place (see {AbxBase64.encode})
    //
    // A piece is either JSON text, copied as is, or raw bytes written as their base64 — a `data:`
    // payload, encoded straight into its place in the JSON.
    //
    // **Why the payload skips `escapeJSON`, and why that is provably byte-identical.**
    // `LibString.escapeJSON` maps each byte independently: `"` and `\` gain a backslash, bytes below
    // 0x20 become `\b \t \n \f \r` or `\u00XX`, and every other byte is copied unchanged. A per-byte
    // map distributes over concatenation, so `escapeJSON(text ‖ base64(body))` equals
    // `escapeJSON(text) ‖ escapeJSON(base64(body))`; and the base64 alphabet (`A–Z a–z 0–9 + / =`)
    // is all at or above 0x20 and contains neither `"` nor `\`, so `escapeJSON(base64(body))` is
    // `base64(body)`. The text in front of the payload — `data:`, the content type, `;base64,` —
    // still goes through `escapeJSON`, because the content type is a field renderer's free string.

    /// @dev The pieces of a document in order. `segs[i]` packs a piece as
    ///      `pointer << 128 | length << 1 | isBase64`. Pieces point at memory that is never written
    ///      again (fresh `string.concat` / `escapeJSON` results, decoded field values, copied returns).
    struct Doc {
        uint256[] segs;
        uint256 n;
        // set once a payload has been streamed (see {_streamValue}):
        uint256 out; // the output buffer's base
        uint256 next; // where the next base64 character goes
        uint256 encoded; // JSON bytes already encoded (a multiple of 3)
        uint256 carry; // the 0–2 JSON bytes after them, left-aligned
        uint256 carryLength;
    }

    /// @dev More pieces than any document here can produce. The count is fixed by the code, not the
    ///      input — no loop adds pieces — and peaks at 19 for tokenURI and 20 for contractURI (eight
    ///      collection fields of two pieces each, plus the name and the provenance tail). Every append
    ///      is bounds-checked regardless.
    uint256 private constant MAX_SEGMENTS = 24;

    function _doc() private pure returns (Doc memory doc) {
        doc.segs = new uint256[](MAX_SEGMENTS);
    }

    /// @dev Append JSON text, verbatim.
    function _add(Doc memory doc, string memory s) private pure {
        uint256 piece;
        assembly ("memory-safe") {
            piece := or(shl(128, add(s, 0x20)), shl(1, mload(s)))
        }
        doc.segs[doc.n++] = piece;
    }

    /// @dev Append `base64(raw)` (nothing for empty `raw`).
    function _addBase64(Doc memory doc, bytes memory raw) private pure {
        if (raw.length == 0) return;
        uint256 piece;
        assembly ("memory-safe") {
            piece := or(or(shl(128, add(raw, 0x20)), shl(1, mload(raw))), 1)
        }
        doc.segs[doc.n++] = piece;
    }

    /// @dev Append the member `,"key":"<value>"` where the value is `text ‖ base64(body)`: `text`
    ///      JSON-escaped, the base64 not (see the section note — it is the same bytes).
    function _addValue(Doc memory doc, string memory key, string memory text, bytes memory body)
        private
        pure
    {
        _add(doc, string.concat(',"', key, '":"', LibString.escapeJSON(text)));
        _addBase64(doc, body);
        _add(doc, '"');
    }

    /// @dev The JSON length of pieces `doc.segs[0 … doc.n)`.
    function _length(Doc memory doc) private pure returns (uint256 total) {
        uint256[] memory segs = doc.segs;
        uint256 n = doc.n;
        for (uint256 i; i < n; ++i) {
            uint256 seg = _seg(segs, i);
            uint256 len = (seg >> 1) & type(uint64).max;
            total += seg & 1 == 0 ? len : AbxBase64.encodedLength(len);
        }
    }

    /// @dev `segs[i]` without the bounds check: callers iterate `i < doc.n`, and `doc.n` never exceeds
    ///      the table's length (every append is bounds-checked).
    function _seg(uint256[] memory segs, uint256 i) private pure returns (uint256 seg) {
        assembly ("memory-safe") {
            seg := mload(add(segs, shl(5, add(i, 1))))
        }
    }

    /// @dev Write pieces `doc.segs[0 … doc.n)` from `c`; return the end. Every source sits below the
    ///      destination region. A base64 source's next byte must read as zero (the encoder reads the
    ///      last group's missing bits from it), so the word after each source is zeroed for its
    ///      encoding and put back; sources end at or below the free memory pointer, so that word can
    ///      reach at most 32 bytes past it — the output's header word, which is written last.
    function _writePieces(Doc memory doc, uint256 c) private view returns (uint256) {
        uint256[] memory segs = doc.segs;
        uint256 n = doc.n;
        for (uint256 i; i < n; ++i) {
            uint256 seg = _seg(segs, i);
            uint256 src = seg >> 128;
            uint256 len = (seg >> 1) & type(uint64).max;
            if (seg & 1 == 0) {
                if (len > 0xc0) {
                    c = AbxMem.move(c, src, len);
                } else {
                    // Short text: a word loop beats the precompile call. It may write up to 31 bytes
                    // past the piece; every caller writes the next piece, or a zero word, over them.
                    assembly ("memory-safe") {
                        for { let k := 0 } lt(k, len) { k := add(k, 0x20) } {
                            mstore(add(c, k), mload(add(src, k)))
                        }
                    }
                    c += len;
                }
            } else {
                uint256 saved;
                assembly ("memory-safe") {
                    saved := mload(add(src, len))
                    mstore(add(src, len), 0)
                }
                AbxBase64.encode(src, len, c);
                assembly ("memory-safe") {
                    mstore(add(src, len), saved)
                }
                c += AbxBase64.encodedLength(len);
            }
        }
        return c;
    }

    /// @dev Write `doc` as `data:application/json;base64,<base64(JSON)>` and `return` it as an
    ///      ABI-encoded `string` — the exact bytes `tokenURI` / `contractURI` returned through v12,
    ///      built in the buffer they leave from. Ends the call.
    ///
    ///      Unstreamed: every piece was allocated before this runs, so they all sit below `p`; the JSON
    ///      is written `ceil(L / 3) + 64` bytes past the encoding's start (the in-place margin), each
    ///      base64 piece encoded straight into its place, then the whole JSON encoded in place.
    ///
    ///      Streamed ({_streamValue} already wrote and encoded everything up to the payload): the rest
    ///      — the 0–2 carried bytes, then the pieces since — is gathered past every live byte and
    ///      encoded from there onto the end of the encoding.
    function _emitJsonDataUri(Doc memory doc) private view {
        uint256 p;
        uint256 outLength;
        if (doc.out == 0) {
            uint256 jsonLength = _length(doc);
            assembly ("memory-safe") {
                p := and(add(mload(0x40), 0x1f), not(0x1f))
            }
            uint256 dst = p + 0x40 + 29; // after the header and `data:application/json;base64,`
            uint256 json = dst + (jsonLength + 2) / 3 + 0x40;
            uint256 end = _writePieces(doc, json);
            assembly ("memory-safe") {
                mstore(end, 0) // the zero word the encoder reads past the JSON
                mstore(add(p, 0x40), "data:application/json;base64,")
            }
            AbxBase64.encode(json, jsonLength, dst);
            outLength = 29 + AbxBase64.encodedLength(jsonLength);
        } else {
            p = doc.out;
            uint256 rest = doc.carryLength + _length(doc);
            uint256 next = doc.next;
            uint256 stage;
            assembly ("memory-safe") {
                // a word past the free memory pointer, so no source's borrowed next word reaches it
                stage := add(and(add(mload(0x40), 0x1f), not(0x1f)), 0x20)
            }
            // and clear of everything the encoding below writes: [next, next + 4·ceil(rest/3) + 32)
            uint256 floor = next + AbxBase64.encodedLength(rest) + 0x40;
            if (stage < floor) stage = floor;
            uint256 carry = doc.carry;
            assembly ("memory-safe") {
                mstore(stage, carry)
            }
            uint256 end = _writePieces(doc, stage + doc.carryLength);
            assembly ("memory-safe") {
                mstore(end, 0)
            }
            AbxBase64.encode(stage, rest, next);
            outLength = 29 + AbxBase64.encodedLength(doc.encoded + rest);
        }
        assembly ("memory-safe") {
            mstore(p, 0x20)
            mstore(add(p, 0x20), outLength)
            return(p, add(0x40, and(add(outLength, 0x1f), not(0x1f))))
        }
    }

    /// @dev A computed `animation_url`: the URI-valued rule of {_computedField}, with the payload
    ///      streamed rather than copied (see {_streamValue}). A locator lands verbatim, as always.
    function _streamComputed(Doc memory doc, bytes memory v, address token, uint256 tokenId, string memory key)
        private
        view
    {
        (string memory contentType, uint256 off, uint256 len) =
            _renderFieldRaw(v, token, tokenId, F_ANIMATION_URL);
        if (LibString.eq(contentType, "text/uri-list")) {
            _addValue(doc, key, string(_copyReturn(off, len)), "");
            return;
        }
        // nothing between here and the copy below makes an external call, so the return data is
        // still the render's
        _streamValue(doc, key, _dataUriText(contentType), off, len);
    }

    /// @dev Append `,"key":"<text ‖ base64(payload)>` where the payload is still in the return data —
    ///      the canonical generator's whole HTML document, the largest thing this contract handles —
    ///      and write everything so far straight into the output buffer instead of holding a copy of
    ///      the payload until the end.
    ///
    ///      The output buffer goes at the free memory pointer `p`, laid out for the JSON written so far
    ///      plus the payload's base64 (`s` bytes, all known now): that JSON sits `ceil(s / 3) + 64`
    ///      bytes past the encoding's start; the payload is copied ONCE from the return data to
    ///      `ceil(len / 3) + 64` bytes past its own place in it, and base64'd in place there; then the
    ///      first `3·floor(s / 3)` JSON bytes are base64'd in place onto the output. The 0–2 bytes left
    ///      over are carried; the fields after `animation_url` are appended as usual and
    ///      {_emitJsonDataUri} encodes them onto the end. The payload is never held twice, so the frame
    ///      never needs memory for it beyond the output itself.
    ///
    ///      One stream per document: a second call (none of this contract's paths makes one) falls back
    ///      to an ordinary copy.
    function _streamValue(Doc memory doc, string memory key, string memory text, uint256 off, uint256 len)
        private
        view
    {
        if (doc.out != 0) {
            _addValue(doc, key, text, _copyReturn(off, len));
            return;
        }
        _add(doc, string.concat(',"', key, '":"', LibString.escapeJSON(text)));
        uint256 head = _length(doc);
        uint256 s = head + AbxBase64.encodedLength(len);
        uint256 p;
        assembly ("memory-safe") {
            p := and(add(mload(0x40), 0x1f), not(0x1f))
        }
        uint256 dst = p + 0x40 + 29;
        uint256 json = dst + (s + 2) / 3 + 0x40;
        uint256 c = json + head; // the payload's base64 goes here
        uint256 raw = c + (len + 2) / 3 + 0x40;
        // FIRST, while the return data is still the render's: the payload, parked for its encoding
        assembly ("memory-safe") {
            returndatacopy(raw, off, len)
            mstore(add(raw, len), 0)
            mstore(0x40, add(raw, add(len, 0x40))) // everything below is this buffer's
        }
        _writePieces(doc, json); // ends at `c`, at most 32 bytes past it written; `raw` is 64+ past
        assembly ("memory-safe") {
            mstore(add(p, 0x40), "data:application/json;base64,")
        }
        AbxBase64.encode(raw, len, c);
        uint256 m = s - s % 3;
        uint256 carryLength = s - m;
        uint256 carry;
        assembly ("memory-safe") {
            carry := and(mload(add(json, m)), not(shr(shl(3, carryLength), not(0))))
        }
        AbxBase64.encode(json, m, dst);
        doc.out = p;
        doc.next = dst + AbxBase64.encodedLength(m);
        doc.encoded = m;
        doc.carry = carry;
        doc.carryLength = carryLength;
        doc.n = 0;
        _add(doc, '"'); // the value's closing quote opens what comes after
    }

    /// @dev `note` is JSON-escaped and must stay that way. `field` and `source` are internal
    ///      constants of this contract; `note` is not — it reaches here carrying up to 32 raw bytes
    ///      of a field's `representation`, which the project owner chooses freely (see
    ///      {_repName}/{_unrenderableNote}). Unescaped, that was enough room to close the string and
    ///      write new structure: 28 bytes injected a top-level `"image"` shadowing the real one, and a
    ///      single `"` made `tokenURI` unparseable for every consumer. (The original example here
    ///      was flipping `onChain` from false to true — that field is gone, the escaping is not.)
    ///
    ///      That mattered more than a generic injection because of *what* it forged. This block
    ///      exists so a collector, marketplace or indexer can tell whether a field genuinely
    ///      resolves from chain — a surface that can be rewritten by the party it is meant to hold
    ///      accountable is worse than no surface at all.
    /// @dev One `abx_provenance` entry: `{field, source, note}`.
    ///
    ///      **What this reports, and what it deliberately does not.** `source` says WHERE THE BYTES
    ///      CAME FROM — stored on chain, computed on chain, or composed on chain from a stored
    ///      template. It does not say whether those bytes RESOLVE on chain, because the contract
    ///      cannot know that without interpreting the value, and interpreting a value is off-chain
    ///      work.
    ///
    ///      There used to be an `onChain` boolean here, and it was wrong in both directions: a
    ///      `url` reported `false` even though the URL string is stored on chain, while an `inline`
    ///      value of `"https://example.com/x.png"` reported `true` for a pure pointer. It was trying
    ///      to answer a question no on-chain code can see. A `verifiedAgainstChain` field sat beside
    ///      it, hardcoded `null` on every entry.
    ///
    ///      So the honest report is: these bytes came from the chain, by this route. Whether a given
    ///      value is a fully self-contained `data:` URI or a pointer to something else is visible in
    ///      the value itself — that determination belongs to the reader, which can actually make it.
    function _prov(string memory field, string memory source, string memory note)
        private
        pure
        returns (string memory)
    {
        return string.concat(
            '{"field":"', field, '","source":"', source, '","note":"', LibString.escapeJSON(note), '"}'
        );
    }

    /// @dev Tag a provenance note with `[collection]` when the value came from collection scope.
    function _scopeNote(string memory note, bool fromCollection)
        private
        pure
        returns (string memory)
    {
        return fromCollection ? string.concat(note, " [collection]") : note;
    }

    function _sourceOf(bytes32 rep) private pure returns (string memory) {
        if (rep == R_INLINE) return "inline";
        if (rep == R_READER) return "reader";
        if (rep == R_RENDERER) return "renderer";
        if (rep == R_URL) return "url";
        if (rep == R_URL_TEMPLATE) return "url-template";
        if (rep == R_IPFS) return "ipfs";
        if (rep == R_ARWEAVE) return "arweave";
        return "omitted";
    }

    /// @dev How the bytes reached the document. `url`/`url-template` say "locator" because that is
    ///      what the REPRESENTATION means by construction — not because anything parsed the string.
    function _sourceNote(bytes32 rep) private pure returns (string memory) {
        if (rep == R_URL) return "stored on chain; the value is a locator";
        if (rep == R_URL_TEMPLATE) return "composed on chain from a stored template; a locator";
        if (rep == R_RENDERER) return "computed on chain (field renderer)";
        if (rep == R_IPFS || rep == R_ARWEAVE) {
            // Deliberately NOT a `verified` claim: the locator is on chain, the bytes are not,
            // and a contract cannot re-hash what a gateway serves.
            return "stored on chain; a content-addressed locator, served through the collection's preferred gateway";
        }
        return rep == R_READER ? "stored on chain (chunked)" : "stored on chain";
    }

    function _unrenderableNote(bytes32 rep) private pure returns (string memory) {
        return string.concat("representation not on-chain-renderable: ", _repName(rep));
    }

    /// @dev Best-effort readable tag for a `bytes32` representation (trailing zeros trimmed).
    function _repName(bytes32 rep) private pure returns (string memory) {
        uint256 len;
        while (len < 32 && rep[len] != 0) ++len;
        bytes memory out = new bytes(len);
        for (uint256 i; i < len; ++i) {
            uint8 c = uint8(rep[i]);
            // Printable ASCII only. A representation tag is owner-chosen `bytes32`, and
            // `LibString.escapeJSON` works byte-by-byte: it escapes the JSON metacharacters but
            // passes bytes >= 0x80 through untouched, so a tag carrying arbitrary high bytes made the
            // ENTIRE `tokenURI` invalid UTF-8 and strict parsers rejected the whole document — a
            // valid-JSON-but-unreadable failure that is worse than an omitted field. Substituting
            // keeps the diagnostic legible and the document decodable; a real tag is ASCII anyway.
            out[i] = (c >= 0x20 && c < 0x7F) ? bytes1(c) : bytes1("?");
        }
        return string(out);
    }
}
