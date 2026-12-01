// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {SSTORE2} from "solady/utils/SSTORE2.sol";
import {LibString} from "solady/utils/LibString.sol";
import {Base64} from "solady/utils/Base64.sol";

import {IAbxFieldRenderer} from "../uri/IAbxFieldRenderer.sol";
import {IAbxOnChainScript} from "../extensions/onchain-script/IAbxOnChainScript.sol";
import {IAbxDependencies} from "../extensions/dependencies/IAbxDependencies.sol";
import {IAbxOnChainMetadata} from "../extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {IAbxParams} from "../extensions/params/IAbxParams.sol";
import {IAbxConfigurableParams} from
    "../extensions/configurable-params/IAbxConfigurableParams.sol";
import {IDependencyRegistryV0} from "../interfaces/IDependencyRegistryV0.sol";
import {TokenDataLib} from "../libraries/TokenDataLib.sol";
import {DynamicBuffer} from "../libraries/DynamicBuffer.sol";
import {AbxBase64} from "../libraries/AbxBase64.sol";
import {AbxMem} from "../libraries/AbxMem.sol";

/// @title AbxGenerator — the canonical on-chain generator (the `animation` field renderer)
/// @notice One per-chain singleton serving BOTH code-custody modes:
///
///         - **Template branch** (script chunks present — wins when both): assembles the full
///           HTML document from chain, byte-shaped like the off-chain resolver's reference
///           generator (`packages/token-api/src/code.ts` `assembleGeneratorDocument`):
///           `window.abxTokenData` (via {TokenDataLib}) → `abx.js` → dependencies in order →
///           the script chunks. Registry deps with on-chain bytes ride VERBATIM as inert
///           `text/javascript+gzip` data-URI tags (chunks are stored pre-gzip'd + pre-base64'd
///           — zero transcoding, the AB/scripty pattern) + one gunzip bootstrap tag after the
///           last gzip tag; CDN entries emit `<script src>` (the normal production path);
///           unresolvable refs emit an `abx:unresolved` HTML comment marker naming the
///           `name` + `version` ref — NEVER a revert.
///         - **Directory branch** (`code` collection field present): emits the parameterized
///           locator `{gateway}{root}/index.html?abx=<base64url(tokenData)>` — no-server, but
///           the payload rides a URL (the ~8KB budget; see {onChainStatus}).
///
///         The runtime rides with the generator: `abx.js` and the gunzip bootstrap are baked
///         at deployment (SSTORE2) — a chain-complete document depends on nothing this
///         contract can't reach by staticcall.
///
/// @dev **render() never reverts** for any token state — a `tokenURI` that reverts is
///      strictly worse than one that degrades honestly. All registry reads and token probes
///      are guarded (external self-call try/catch); total failure degrades to an HTML comment
///      marker. **Piecewise getters mirror every intermediate** ({tokenDataJson},
///      {dependencyTag}, {document}, {abxJs}, {gunzipScript}, {registryScriptChunk}) — RPC
///      nodes cap `eth_call` gas, and the honest escape hatch is client-side assembly from
///      the pieces.
///
///      **tokenData scope — on-chain enumeration:** the params store lists its own keys
///      (`IAbxParams.contractParamKeys` / `tokenParamKeys`), so the singleton reads a
///      project's whole param surface from chain — no convention, no off-chain hint, nothing
///      for deploy tooling to keep in sync. Both scopes are enumerated and unioned (a key set
///      at both appears ONCE), the reserved coordinates (`chainId`, `contractAddress`,
///      `tokenId`, `seed`) are skipped, each remaining key resolves token-scope-wins and
///      decodes canonically per its Configurable Params schema (or the schema-less rule:
///      printable-ASCII literals as text, anything else full bytes32 hex, data-backed blobs
///      base64 — the SDK serializer's exact behavior), and ALL keys serialize sorted
///      lexicographically — the canonical (hashed) form. The enumeration reads are guarded
///      ({paramKeysOf}): a token implementation predating the key getters — or a hostile one
///      — degrades to the reserved coordinates + `seed` + the augment hook's entries only.
///      The augment hook remains the read-time compute seam either way (its entries append
///      last, augment-wins).
///
///      Assembly patterns (in-place base64, verbatim gzip'd dependency carriage + gunzip bootstrap)
///      are adapted from Art Blocks' GenArt721GeneratorV0 and scripty.sol V2.
///
///      **The gas generation.** Same ABI, same reads in the same order, and — given the gas the first
///      deployed generator needs — the same bytes for every input; `test/RendererParity.t.sol` runs
///      the two side by side over every branch. Under gas pressure the two degrade at different
///      budgets (this one finishes where the first ran out, and never reverts where it answered), and
///      for a malformed foreign length within a few megabytes of 2^64 the revert data of a piecewise
///      getter can differ (see {AbxMem.dynamicReturn}). What changed is how the document is put
///      together, because large on-chain
///      dependencies (AB500 libraries served from ABX FS through the dependency registry, hundreds of
///      kilobytes of base64) made the copying the cost:
///
///      - the document is written once, front to back, into one buffer, each registry chunk and
///        script chunk landing with a single `returndatacopy` (see the template-branch section);
///      - {render} still isolates the build in its own frame (`document`), but forwards that frame's
///        return with one copy instead of decoding and re-encoding it;
///      - {registryScriptChunk} — the per-chunk isolation frame — copies the registry's return once;
///      - the bootstrap's base64 uses the word-at-a-time {AbxBase64};
///      - the `</script` escape scans a word at a time and edits in place.
contract AbxGenerator is IAbxFieldRenderer {
    // ── branch ids (the {onChainStatus} vocabulary) ─────────────────────────--
    uint8 public constant BRANCH_NONE = 0;
    uint8 public constant BRANCH_TEMPLATE = 1;
    uint8 public constant BRANCH_DIRECTORY = 2;

    /// @notice The URL budget for the directory branch's `?abx=` payload — gateway
    ///         front-ends commonly cap request lines near 8KB (the spec's budget).
    uint256 public constant URL_BUDGET_BYTES = 8192;

    /// @notice The most dependencies either read surface will walk for one token.
    /// @dev A bound on an ALLOCATION driven by a value the token controls, not a gas check. The
    ///      count comes from `dependencyCount()`, so a token reporting `type(uint24).max` made
    ///      `new string[](n)` — and the loop after it — die, which took {onChainStatus} down even
    ///      though {render} degrades honestly around it. That is the piecewise escape hatch the whole
    ///      design leans on, so it must not be the thing that breaks first. Real projects carry a
    ///      handful of dependencies; a project past this ceiling could not be rendered at any count,
    ///      so truncating and saying so beats reverting and saying nothing.
    uint256 public constant MAX_DEPENDENCIES = 256;

    /// @notice The most script chunks this generator will read for one script — the project's own
    ///         and a registry dependency's alike.
    /// @dev Dependency COUNT was bounded and chunk count was not, so an array was allocated straight
    ///      from a project's `scriptChunkCount()` or a registry-reported `uint24 scriptCount`. A
    ///      malformed default registry could force an allocation failure BEFORE the guarded
    ///      per-chunk reads, degrading the whole document to `abx:render-failed` rather than to one
    ///      unresolved dependency. Bounding before allocation keeps a bad neighbour local. 4,096
    ///      chunks is far past any real script (24 KB each ⇒ ~98 MB).
    uint256 public constant MAX_SCRIPT_CHUNKS = 4096;

    // ── wiring (baked at deployment; the generator is a per-chain singleton) ──
    /// @notice The fallback dependency registry (AB's DependencyRegistryV0 on canonical
    ///         chains) — used when the collection's `dependencyRegistry()` is unset.
    address public immutable defaultDependencyRegistry;
    /// @notice SSTORE2 pointer to `abx.js` (the runtime companion, inlined into documents).
    address public immutable abxJsPointer;
    /// @notice SSTORE2 pointer to `gunzipScripts-0.0.1.js` (the fflate bootstrap that
    ///         inflates the inert gzip data-URI tags in the browser).
    address public immutable gunzipScriptPointer;

    /// @notice Directory-branch gateway prefix for `ipfs` code roots (e.g.
    ///         "https://ipfs.io/ipfs/"); the collection's `abx_gateway_ipfs` field overrides.
    string public defaultIpfsGateway;
    /// @notice Directory-branch gateway prefix for `arweave` code roots (e.g.
    ///         "https://arweave.net/"); the collection's `abx_gateway_arweave` field overrides.
    string public defaultArweaveGateway;

    // ── field / representation / param tags ─────────────────────────────────--
    bytes32 private constant F_ANIMATION_URL = "animation_url";
    bytes32 private constant F_ANIMATION = "animation";
    bytes32 private constant F_CODE = "code";
    bytes32 private constant F_GATEWAY_IPFS = "abx_gateway_ipfs";
    bytes32 private constant F_GATEWAY_ARWEAVE = "abx_gateway_arweave";
    bytes32 private constant R_INLINE = "inline";
    bytes32 private constant K_SEED = "seed";
    bytes32 private constant R_URL = "url";
    bytes32 private constant R_IPFS = "ipfs";
    bytes32 private constant R_ARWEAVE = "arweave";

    // ── dep-tag classes (internal) ──────────────────────────────────────────--
    uint8 private constant CLASS_UNRESOLVED = 0;
    uint8 private constant CLASS_GZIP = 1; // registry on-chain bytes → inert gzip data-URI tag
    uint8 private constant CLASS_INLINE = 2; // OnChain-resolution SSTORE2 ref → plain <script>
    uint8 private constant CLASS_CDN = 3;

    // ── document shell (byte-identical to the resolver's reference generator) ──
    string private constant SHELL_HEAD =
        "<!doctype html>\n<html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<style>html,body{margin:0;padding:0;overflow:hidden}canvas{display:block}</style>\n<script>window.abxTokenData=";
    string private constant SHELL_ABXJS_OPEN = ";</script>\n<script>";
    string private constant SHELL_ABXJS_CLOSE = "</script>";
    string private constant SHELL_BODY = "\n</head><body>\n<script>\n";
    string private constant SHELL_TAIL = "\n</script>\n</body></html>";

    // ── tag shells (the AB/scripty carriage) ────────────────────────────────--
    string private constant GZIP_TAG_OPEN =
        "<script type=\"text/javascript+gzip\" src=\"data:text/javascript;base64,";
    string private constant B64_TAG_OPEN = "<script src=\"data:text/javascript;base64,";
    string private constant DATA_TAG_CLOSE = "\"></script>";

    // ── degradation markers (render() never reverts) ────────────────────────--
    string private constant MARKER_NO_CODE = "<!-- abx:no-code -->";
    string private constant MARKER_RENDER_FAILED = "<!-- abx:render-failed -->";
    string private constant MARKER_UNRESOLVED_CODE = "<!-- abx:unresolved code -->";

    // ── content types ───────────────────────────────────────────────────────--
    string private constant CT_HTML = "text/html";
    // The directory branch's output is a LOCATOR, not content — text/uri-list (RFC 2483) IS
    // the MIME type for "this payload is a URI". The canonical {AbxMetadataRenderer} lands
    // text/uri-list renderer output VERBATIM as the field's value (never data-wrapped), so
    // `animation_url = <the url>` reaches marketplaces dereferenceable.
    string private constant CT_URI_LIST = "text/uri-list";
    string private constant CT_PLAIN = "text/plain";
    // the two content types {render} encodes in assembly, as left-aligned words (lengths 13 and 9)
    bytes32 private constant CT_URI_LIST_WORD = "text/uri-list";
    bytes32 private constant CT_HTML_WORD = "text/html";

    /// @param defaultDependencyRegistry_ per-chain fallback registry (AB's; zero = none).
    /// @param abxJsPointer_ SSTORE2 pointer holding the exact `abx.js` bytes.
    /// @param gunzipScriptPointer_ SSTORE2 pointer holding `gunzipScripts-0.0.1.js`.
    /// @param defaultIpfsGateway_ full ipfs prefix incl. trailing path (e.g. "https://ipfs.io/ipfs/").
    /// @param defaultArweaveGateway_ full arweave prefix (e.g. "https://arweave.net/").
    constructor(
        address defaultDependencyRegistry_,
        address abxJsPointer_,
        address gunzipScriptPointer_,
        string memory defaultIpfsGateway_,
        string memory defaultArweaveGateway_
    ) {
        defaultDependencyRegistry = defaultDependencyRegistry_;
        abxJsPointer = abxJsPointer_;
        gunzipScriptPointer = gunzipScriptPointer_;
        defaultIpfsGateway = defaultIpfsGateway_;
        defaultArweaveGateway = defaultArweaveGateway_;
    }

    // ── the field renderer (IAbxFieldRenderer) ──────────────────────────────--

    /// @inheritdoc IAbxFieldRenderer
    /// @dev Serves the `animation_url` field (accepts the `animation` alias). Template →
    ///      `("text/html", document)`; the metadata renderer wraps it as
    ///      `data:text/html;base64`. Directory → `("text/uri-list", url)` — see {CT_URI_LIST}.
    ///      NEVER reverts: any assembly failure returns an HTML comment marker instead.
    function render(address token, uint256 tokenId, bytes32 field)
        external
        view
        returns (string memory contentType, bytes memory data)
    {
        if (field != F_ANIMATION_URL && field != F_ANIMATION) return (CT_PLAIN, bytes(""));
        uint8 branch = _branch(token);
        if (branch == BRANCH_NONE) return (CT_HTML, bytes(MARKER_NO_CODE));
        // `document` runs in its own frame — that frame is what turns ANY failure (a reverting or
        // malformed token, a broken registry, running out of gas) into a marker instead of a revert,
        // exactly as the `try this.document(…)` this replaces did. Its return is our own canonical
        // `string` encoding, so it needs no decoding: on success it is forwarded with one copy.
        bool ok;
        uint256 len;
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, shl(224, 0x5478d0b5)) // document(address,uint256)
            mstore(add(m, 0x04), token)
            mstore(add(m, 0x24), tokenId)
            ok := staticcall(gas(), address(), m, 0x44, 0x00, 0x00)
            if ok {
                returndatacopy(0x00, 0x20, 0x20)
                len := mload(0x00)
            }
        }
        if (!ok) return (CT_HTML, bytes(MARKER_RENDER_FAILED));
        if (branch == BRANCH_DIRECTORY && len == 0) return (CT_HTML, bytes(MARKER_UNRESOLVED_CODE));
        // `(string contentType, bytes data)` as Solidity would encode it: two offsets, the type in
        // one padded word (both types are under 32 bytes), then `document`'s length word, body and
        // zero padding verbatim. The type is a compile-time word, so nothing below allocates.
        bytes32 ct = branch == BRANCH_DIRECTORY ? CT_URI_LIST_WORD : CT_HTML_WORD;
        uint256 ctLen = branch == BRANCH_DIRECTORY ? 13 : 9;
        // `document` can succeed on nearly all of its 63/64 share, leaving this frame too little to
        // copy the document back — which would revert, the one outcome {render} exists to rule out.
        // So check first: an upper bound on the copy's cost (memory expansion to the end of the
        // return buffer, the copy, a margin for the epilogue) against what is left. Short of it, the
        // build is treated as having failed, which is what it is from the caller's side. Any budget
        // that let the previous generation return the document leaves far more than this here: its
        // build cost more, and its copy-back took three copies.
        //
        // The check prices the copy from the free memory pointer the copy then uses, so nothing may
        // allocate between the two: a word or two of drift costs ~w/256 gas per word for a `w`-word
        // document in the quadratic term, which outgrows the margin on multi-megabyte documents.
        if (!_canForward()) return (CT_HTML, bytes(MARKER_RENDER_FAILED));
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, 0x40)
            mstore(add(m, 0x20), 0x80)
            mstore(add(m, 0x40), ctLen)
            mstore(add(m, 0x60), ct)
            let n := sub(returndatasize(), 0x20)
            returndatacopy(add(m, 0x80), 0x20, n)
            return(m, add(0x80, n))
        }
    }

    /// @dev Whether this frame has the gas to copy the current return data back as {render}'s return
    ///      buffer, which starts at the CURRENT free memory pointer: memory expansion to its end
    ///      (`3w + w²/512` over all `w` words, an overestimate that ignores what is already paid), `3`
    ///      per copied word, and 2,000 for the rest. The caller must not allocate between this check
    ///      and the copy.
    function _canForward() private view returns (bool can) {
        assembly ("memory-safe") {
            let w := shr(5, add(add(mload(0x40), add(returndatasize(), 0x60)), 0x1f))
            let need := add(add(mul(w, 3), shr(9, mul(w, w))), add(mul(shr(5, add(returndatasize(), 0x1f)), 3), 2000))
            can := iszero(lt(gas(), need))
        }
    }

    // ── honesty (the `abx verify` / marketplace-tooling surface) ────────────--

    /// @notice The branch this token takes, its chain-completeness, and its failure modes.
    /// @return branch 0 = none, 1 = template, 2 = directory (template wins when both).
    /// @return chainComplete template branch on which every dependency RESOLVES to on-chain bytes
    ///         (gzip tags or inline SSTORE2) rather than to a CDN, gateway, or server. Always false
    ///         off the template branch.
    ///
    ///         Read that precisely: it is a statement about **where each dependency resolves from**,
    ///         which is what this function can verify from the registry's own resolution metadata.
    ///         It is NOT a promise about what the assembled document does at runtime. On-chain bytes
    ///         are still arbitrary JavaScript, and a dependency's script can `fetch()` anything it
    ///         likes, or emit a remote `<script src>` of its own — a registry operator serving a
    ///         dependency can put either inside the payload, and no view could see it without
    ///         executing the code. `chainComplete` means the GRAPH THIS CONTRACT ASSEMBLES pulls
    ///         nothing off-chain; it does not mean the work is hermetic.
    ///
    ///         The honest boundary, stated once: a project using a dependency registry it does not
    ///         control is trusting that registry's operator, exactly as with any CDN. A project that
    ///         wants no such assumption stores its code on-chain or points at a registry it owns.
    /// @return unresolvedRefs refs that emit `<!-- abx:unresolved … -->` markers (CDN-resolved
    ///         deps break chain-completeness but are NOT unresolved — they serve fine).
    /// @return urlOverBudget directory branch: the emitted URL (measured for token 0, the
    ///         series' first mint — representative, not definitive: the enumerated surface
    ///         includes token-scope params, so a later token's payload can be longer) exceeds
    ///         {URL_BUDGET_BYTES}. Always false off the directory branch.
    function onChainStatus(address token)
        external
        view
        returns (uint8 branch, bool chainComplete, bytes32[] memory unresolvedRefs, bool urlOverBudget)
    {
        branch = _branch(token);
        unresolvedRefs = new bytes32[](0);
        if (branch == BRANCH_TEMPLATE) {
            uint256 n = _dependencyCount(token);
            if (n > MAX_DEPENDENCIES) {
                // Truncating AND SAYING SO, which {MAX_DEPENDENCIES} promises and this call used to
                // skip: past the bound the extra dependencies are silently dropped from the walk, so
                // reporting `chainComplete = true` off a partial graph would be the one answer worse
                // than refusing. A project over the bound gets `false` — the document is truncated
                // too, so incomplete is the truth.
                return (branch, false, new bytes32[](0), false);
            }
            unresolvedRefs = new bytes32[](n);
            uint256 unresolved;
            bool allOnChain = true;
            for (uint256 i; i < n; ++i) {
                (uint8 class, bytes32 ref) = _classifyDep(token, i);
                if (class == CLASS_UNRESOLVED) {
                    unresolvedRefs[unresolved++] = ref;
                    allOnChain = false;
                } else if (class == CLASS_CDN) {
                    allOnChain = false;
                }
            }
            assembly {
                mstore(unresolvedRefs, unresolved) // shrink to the filled prefix
            }
            chainComplete = allOnChain;
        } else if (branch == BRANCH_DIRECTORY) {
            try this.document(token, 0) returns (string memory url) {
                urlOverBudget = bytes(url).length > URL_BUDGET_BYTES;
            } catch {}
        }
    }

    // ── piecewise reads (client-side assembly past any RPC gas cap) ─────────--

    /// @notice The raw output {render} builds: the full HTML document (template branch), the
    ///         parameterized locator URL (directory branch; empty when the `code` field's
    ///         representation is unserveable), or a comment marker (no code).
    /// @dev May revert on a non-ABX token — {render} wraps it and degrades; direct callers
    ///      (the CLI) pass real ABX tokens.
    function document(address token, uint256 tokenId) external view returns (string memory) {
        uint8 branch = _branch(token);
        if (branch == BRANCH_TEMPLATE) _templateDocument(token, tokenId); // returns the document
        if (branch == BRANCH_DIRECTORY) return _directoryUrl(token, tokenId);
        return MARKER_NO_CODE;
    }

    /// @notice The canonical `tokenData` JSON this generator injects: the reserved
    ///         coordinates + `seed` + every param the token enumerates (both scopes unioned,
    ///         token-scope-wins, canonical decode, keys sorted lexicographically — the
    ///         canonical serialization; see the contract natspec) + the augment hook's
    ///         entries (last, augment-wins). A token without the enumeration surface:
    ///         coordinates + `seed` + augment entries only. Raw JSON — the inline `<` escape
    ///         is delivery form only, applied in {document}.
    function tokenDataJson(address token, uint256 tokenId) public view returns (string memory) {
        string memory out = _canonicalOpen(token, tokenId);
        // the augment hook is read-time project code — a broken hook must never take
        // tokenData down (matches the off-chain serializer's best-effort rule).
        try this.augmentedEntries(token, tokenId) returns (string memory aug) {
            out = string.concat(out, aug);
        } catch {}
        return TokenDataLib.finish(out);
    }

    /// @notice The augment hook's tokenData entries as a leading-comma JSON fragment
    ///         (`,"key":"value"…`); empty without a hook. External so {tokenDataJson} can
    ///         guard it — also a useful piecewise read.
    function augmentedEntries(address token, uint256 tokenId) external view returns (string memory) {
        return TokenDataLib.augmentedEntries("", token, tokenId);
    }

    /// @notice The assembled `<script>` tag for the dependency at `index`, exactly as it
    ///         rides in {document}: an inert gzip data-URI tag (registry on-chain bytes,
    ///         chunks verbatim), a plain inline tag (OnChain SSTORE2 ref), a CDN `src` tag,
    ///         or the `<!-- abx:unresolved … -->` marker.
    function dependencyTag(address token, uint256 index) external view returns (string memory) {
        (uint256 b, uint256 e) = _open();
        (e,) = _appendDepTag(e, token, index);
        _close(b, e);
    }

    /// @notice The `code` collection field (directory mode), raw. External so {_branch} can
    ///         probe it without trusting the token's ABI — also a useful piecewise read.
    function codeLocator(address token)
        external
        view
        returns (bytes32 representation, bytes memory value)
    {
        return IAbxOnChainMetadata(token).contractField(F_CODE);
    }

    /// @notice The baked `abx.js` source (what template documents inline).
    function abxJs() external view returns (string memory) {
        return string(SSTORE2.read(abxJsPointer));
    }

    /// @notice The baked gunzip bootstrap source (raw JS; documents carry it base64'd).
    function gunzipScript() external view returns (string memory) {
        return string(SSTORE2.read(gunzipScriptPointer));
    }

    /// @notice A registry entry's resolution-relevant details (the 9-tuple, trimmed).
    ///         External so dep resolution can guard it — also a useful piecewise read.
    function registryDetails(address registry, bytes32 ref)
        external
        view
        returns (string memory preferredCDN, bool availableOnChain, uint256 scriptCount)
    {
        (,, string memory cdn,,,,, bool onChain, uint24 count) =
            IDependencyRegistryV0(registry).getDependencyDetails(ref);
        return (cdn, onChain, uint256(count));
    }

    /// @notice One registry script chunk, verbatim (stored pre-gzip'd + pre-base64'd).
    /// @dev `IDependencyRegistryV0(registry).getDependencyScript(ref, index)`, returned re-encoded
    ///      canonically — the same bytes the typed call + Solidity's return encoder produced, with one
    ///      copy instead of three. A registry revert bubbles; a return the ABI decoder would refuse
    ///      reverts as the decoder would ({AbxMem.dynamicReturn}). This is also the per-chunk
    ///      isolation frame of the gzip tag (see {_appendGzipTag}), so its cost is paid per chunk.
    function registryScriptChunk(address registry, bytes32 ref, uint256 index)
        external
        view
        returns (string memory)
    {
        bool ok;
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, shl(224, 0x518cb3df)) // getDependencyScript(bytes32,uint256)
            mstore(add(m, 0x04), ref)
            mstore(add(m, 0x24), index)
            ok := staticcall(gas(), registry, m, 0x44, 0x00, 0x00)
        }
        if (!ok) AbxMem.bubble();
        (uint256 off, uint256 len) = AbxMem.dynamicReturn(0x00, 0x20);
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, 0x20)
            mstore(add(m, 0x20), len)
            returndatacopy(add(m, 0x40), off, len)
            mstore(add(add(m, 0x40), len), 0) // zero the padding
            return(m, add(0x40, and(add(len, 0x1f), not(0x1f))))
        }
    }

    /// @notice The token's set param keys at both scopes — the surface {tokenDataJson}
    ///         serializes (`seed` is never listed; it rides as a reserved coordinate).
    ///         External so the tokenData assembly can guard it — a token without the
    ///         enumeration surface reads as no params — and a useful piecewise read.
    function paramKeysOf(address token, uint256 tokenId)
        external
        view
        returns (bytes32[] memory contractKeys, bytes32[] memory tokenKeys)
    {
        return (IAbxParams(token).contractParamKeys(), IAbxParams(token).tokenParamKeys(tokenId));
    }

    /// @notice A key's Configurable Params schema, trimmed to what the canonical decode
    ///         needs. External so the tokenData assembly can guard it (a token without the
    ///         extension reads as schema-less) — also a useful piecewise read.
    function paramSchemaOf(address token, bytes32 key)
        external
        view
        returns (bool exists, IAbxConfigurableParams.ParamType paramType, uint256 optionCount)
    {
        // The COUNT, not the table. `paramSchema` returns the whole `string[]`, so resolving one
        // selected option used to copy every option on every render — an owner-created 200-entry
        // table then costs every `tokenURI` call for the life of the project, to look up one index.
        (bool ex, IAbxConfigurableParams.ParamType pt,,,,,, uint256 n) =
            IAbxConfigurableParams(token).paramSchemaHead(key);
        return (ex, pt, n);
    }

    /// @dev One option, fetched only once the index is known to be in range. Guarded like every
    ///      other cross-contract read here: a token that reverts degrades, it never blocks.
    function selectOptionOf(address token, bytes32 key, uint256 index)
        external
        view
        returns (string memory)
    {
        return IAbxConfigurableParams(token).selectOption(key, index);
    }

    // ── branch derivation (never reverts) ───────────────────────────────────--

    /// @dev Template wins when both (the AB pattern: chunks for preservation, directory for
    ///      serving — on-chain, the chunks are the stronger promise).
    function _branch(address token) internal view returns (uint8) {
        if (_scriptChunkCount(token) != 0) return BRANCH_TEMPLATE;
        try this.codeLocator(token) returns (bytes32, bytes memory value) {
            if (value.length != 0) return BRANCH_DIRECTORY;
        } catch {}
        return BRANCH_NONE;
    }

    /// @dev Guarded fixed-size read — any failure (no code, revert, wrong shape) reads as 0.
    function _scriptChunkCount(address token) internal view returns (uint256) {
        return _wordOrZero(token, IAbxOnChainScript.scriptChunkCount.selector);
    }

    /// @dev Guarded fixed-size read — any failure reads as 0 dependencies.
    function _dependencyCount(address token) internal view returns (uint256) {
        return _wordOrZero(token, IAbxDependencies.dependencyCount.selector);
    }

    /// @dev `token.selector()` read as one word: the word when the call succeeds with exactly 32 bytes
    ///      of return data, else 0 — the same answer the `(bool ok, bytes memory ret) = staticcall`,
    ///      `ret.length == 32` form gives, without copying the return data first, so a token that
    ///      answers a probe with megabytes cannot exhaust {render}'s own frame on it.
    function _wordOrZero(address token, bytes4 selector) private view returns (uint256 word) {
        assembly ("memory-safe") {
            mstore(0x00, selector)
            if staticcall(gas(), token, 0x00, 0x04, 0x00, 0x20) {
                if eq(returndatasize(), 0x20) { word := mload(0x00) }
            }
        }
    }

    /// @dev The collection's registry pointer, else the per-chain default (the Consumers
    ///      rule). Guarded: an unreadable pointer falls back to the default.
    function _activeRegistry(address token) internal view returns (address) {
        address registry = address(uint160(_wordOrZero(token, IAbxDependencies.dependencyRegistry.selector)));
        if (registry != address(0)) return registry;
        return defaultDependencyRegistry;
    }

    // ── the template branch ─────────────────────────────────────────────────--
    //
    // The document is written ONCE, front to back, into one buffer that grows at the top of memory,
    // in the order its pieces are read from chain: the shell, tokenData, abx.js, each dependency tag,
    // the gunzip bootstrap, then the script. The big pieces go straight to where they belong — abx.js
    // and inline dependencies by `extcodecopy`, registry chunks and script chunks by one
    // `returndatacopy` each — and the small ones (markers, CDN tags, shell constants) are built by the
    // same Solidity as before and moved down onto the end. The buffer then leaves through `return`
    // with no ABI re-encoding.
    //
    // ONE MEMORY RULE makes that safe, and every helper below keeps it: while the document is being
    // written, the free memory pointer is never below the write position `e`, and nothing at or past
    // `e` is live except the one piece about to be moved there. So any Solidity code that runs in
    // between (a typed call, a self-call, `string.concat`) allocates its temporaries above `e`, and the
    // next write simply covers them. {_put} moves a piece down (overlap-safe, see {AbxMem.move}) and
    // pulls the free memory pointer back to the new end; direct writes do the same through {_free}.

    /// @dev The buffer layout shared by {_templateDocument} and {dependencyTag}: a word for the ABI
    ///      offset, a word for the length, then the content. Returns the base and the first write
    ///      position, with the free memory pointer moved onto it.
    function _open() private pure returns (uint256 b, uint256 e) {
        assembly ("memory-safe") {
            b := and(add(mload(0x40), 0x1f), not(0x1f))
            e := add(b, 0x40)
            mstore(0x40, e)
        }
    }

    /// @dev `return` the buffer opened at `b`, written up to `e`, as an ABI-encoded `string` — the
    ///      exact bytes Solidity's encoder would produce (offset, length, content, zero padding).
    function _close(uint256 b, uint256 e) private pure {
        assembly ("memory-safe") {
            let len := sub(e, add(b, 0x40))
            mstore(b, 0x20)
            mstore(add(b, 0x20), len)
            mstore(e, 0) // zero the padding
            return(b, add(0x40, and(add(len, 0x1f), not(0x1f))))
        }
    }

    /// @dev Pull the free memory pointer onto the write position (rounded up to a word) after a
    ///      direct write. The bytes between `e` and the pointer are the buffer's own future.
    function _free(uint256 e) private pure {
        assembly ("memory-safe") {
            mstore(0x40, and(add(e, 0x1f), not(0x1f)))
        }
    }

    /// @dev Move piece `s` to `e` and return the new end. `s` is either below the buffer or was just
    ///      built above `e` (see the memory rule above); either way the move is overlap-safe.
    function _put(uint256 e, bytes memory s) private view returns (uint256 end) {
        uint256 src;
        uint256 len;
        assembly ("memory-safe") {
            len := mload(s)
            src := add(s, 0x20)
        }
        end = AbxMem.move(e, src, len);
        _free(end);
    }

    /// @dev One byte at `e` (the joining newlines).
    function _putByte(uint256 e, bytes1 c) private pure returns (uint256 end) {
        assembly ("memory-safe") {
            mstore8(e, shr(248, c))
            end := add(e, 1)
        }
        _free(end);
    }

    /// @dev An SSTORE2 pointer's content at `e`, read as `SSTORE2.read` reads it — `extcodesize - 1`
    ///      bytes from code offset 1, the size masked to 40 bits — so a pointer with no code asks for
    ///      ~1 TB and runs out of gas exactly where `SSTORE2.read` did.
    function _putCode(uint256 e, address pointer) private view returns (uint256 end) {
        assembly ("memory-safe") {
            let n := and(0xffffffffff, sub(extcodesize(pointer), 0x01))
            extcodecopy(pointer, e, 0x01, n)
            end := add(e, n)
        }
        _free(end);
    }

    /// @dev The resolver's reference document shape, byte-identical modulo resolution lane (the
    ///      resolver inflates registry gzip bytes server-side; on-chain they ride verbatim as inert
    ///      gzip tags + the bootstrap). Reads happen in the same order as they always have: tokenData,
    ///      abx.js, each dependency, the bootstrap, the script. Ends the call (`return`).
    function _templateDocument(address token, uint256 tokenId) internal view {
        // every "<" in the JSON payload becomes its unicode escape (backslash-u003c) —
        // parse-identical, and can no longer end a script element early (the resolver's
        // escapeInlineJson rule).
        string memory json = LibString.replace(tokenDataJson(token, tokenId), "<", "\\u003c");

        (uint256 b, uint256 e) = _open();
        e = _put(e, bytes(SHELL_HEAD));
        e = _put(e, bytes(json));
        e = _put(e, bytes(SHELL_ABXJS_OPEN));
        e = _putCode(e, abxJsPointer);
        e = _put(e, bytes(SHELL_ABXJS_CLOSE));

        // dependency tags in order; the gunzip bootstrap rides once, after the LAST gzip tag.
        // Guarded read + bounded walk (see {MAX_DEPENDENCIES}).
        uint256 depCount = _dependencyCount(token);
        if (depCount > MAX_DEPENDENCIES) depCount = MAX_DEPENDENCIES;
        uint256 lastGzipEnd;
        for (uint256 i; i < depCount; ++i) {
            e = _putByte(e, "\n");
            uint8 class;
            (e, class) = _appendDepTag(e, token, i);
            if (class == CLASS_GZIP) lastGzipEnd = e;
        }
        if (lastGzipEnd != 0) e = _insertBootstrap(lastGzipEnd, e);

        e = _put(e, bytes(SHELL_BODY));
        e = _appendScript(e, token);
        e = _put(e, bytes(SHELL_TAIL));
        _close(b, e);
    }

    /// @dev All script chunks joined with '\n' (the resolver's join), then `</script` → `<\/script`
    ///      (semantics-preserving inline-script escape) over the joined text. Each chunk is read with
    ///      the typed call's exact semantics — a revert bubbles, a malformed return reverts as the
    ///      ABI decoder would ({AbxMem.dynamicReturn}) — so a broken token still takes {document}
    ///      down and {render} still degrades to `abx:render-failed`, but the bytes land with one copy.
    function _appendScript(uint256 e, address token) private view returns (uint256) {
        uint256 n = IAbxOnChainScript(token).scriptChunkCount();
        if (n > MAX_SCRIPT_CHUNKS) n = MAX_SCRIPT_CHUNKS;
        uint256 start = e;
        for (uint256 i; i < n; ++i) {
            if (i != 0) e = _putByte(e, "\n");
            bool ok;
            assembly ("memory-safe") {
                mstore(e, shl(224, 0x6aaf7607)) // scriptChunk(uint256)
                mstore(add(e, 0x04), i)
                ok := staticcall(gas(), token, e, 0x24, 0x00, 0x00)
            }
            if (!ok) AbxMem.bubble();
            (uint256 off, uint256 len) = AbxMem.dynamicReturn(0x00, 0x20);
            assembly ("memory-safe") {
                returndatacopy(e, off, len)
                e := add(e, len)
            }
            _free(e);
        }
        return _escapeScriptClose(start, e);
    }

    /// @dev Insert a backslash before every `</script` in `[s, e)`, matching the tag name
    ///      **case-insensitively** — `<\/SCRIPT` is a semantics-preserving escape in JS, and a browser
    ///      ends a script element on `</script` in any case, so a case-sensitive match under-escaped
    ///      (it once made the same token render differently on chain and off it). In place; returns
    ///      the new end.
    ///
    ///      A hit is a `<` at `p` with `/` at `p + 1` and the six letters `script` (any case, as
    ///      `c | 0x20`) at `p + 2 … p + 7`, all inside the region — the same positions the old
    ///      `indexOf("</")` walk plus the six-byte comparison found. Hits cannot overlap: a hit spans
    ///      eight bytes and holds only one `<`, so there are at most `len / 8` of them.
    ///
    ///      Pass 1 finds them a word at a time: in each 32-byte window, a byte of
    ///      `(w ^ "<<<…") | (w' ^ "///…")` (`w'` the window one byte on) is zero exactly where `</`
    ///      starts, and a zero byte is detected without carries between bytes. Real scripts have a
    ///      handful, so the common case is one cheap pass and no move. Pass 2 shifts the text back to
    ///      front, one segment per hit, writing each backslash into the gap; positions come from a list
    ///      parked past the largest possible expansion, so no move touches it and pass 1 only ever
    ///      read the original bytes.
    function _escapeScriptClose(uint256 s, uint256 e) private view returns (uint256 end) {
        uint256 list = e + ((e - s) >> 3) + 0x40;
        uint256 hits;
        assembly ("memory-safe") {
            let ltw := 0x3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c
            let slw := 0x2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f
            let low := 0x7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f7f
            let high := 0x8080808080808080808080808080808080808080808080808080808080808080
            for { let a := s } lt(a, e) { a := add(a, 0x20) } {
                let x := or(xor(mload(a), ltw), xor(mload(add(a, 1)), slw))
                // bit 7 of each byte of `z` is set exactly where that byte of `x` is zero
                let z := and(not(or(add(and(x, low), low), x)), high)
                if z {
                    for { let k := 0 } lt(k, 0x20) { k := add(k, 1) } {
                        if byte(k, z) {
                            let p := add(a, k)
                            // `/` and the six letters inside the region, then `script` in any case
                            if iszero(gt(add(p, 8), e)) {
                                if eq(
                                    or(shr(208, mload(add(p, 2))), 0x202020202020), 0x736372697074
                                ) {
                                    mstore(add(list, shl(5, hits)), p)
                                    hits := add(hits, 1)
                                }
                            }
                        }
                    }
                }
            }
        }
        end = e + hits;
        if (hits != 0) {
            uint256 segEnd = e;
            for (uint256 j = hits; j != 0;) {
                --j;
                uint256 p;
                assembly ("memory-safe") {
                    p := mload(add(list, shl(5, j)))
                }
                // the text after this hit's `<` moves up by the hits at or before it
                AbxMem.move(p + 1 + (j + 1), p + 1, segEnd - (p + 1));
                assembly ("memory-safe") {
                    mstore8(add(p, add(j, 1)), 0x5c) // the backslash, right after the `<`
                }
                segEnd = p + 1;
            }
        }
        _free(end);
    }

    /// @dev One dependency → its tag at `at` + its class. Resolution per the Consumers row: registry
    ///      on-chain bytes (verbatim gzip tag) → preferredCDN → unresolved marker; OnChain refs read
    ///      their SSTORE2 data contract directly (never a registry). Registry reads are guarded — a
    ///      reverting/absent registry degrades to the marker. Same reads, same order, same bytes as
    ///      the materializing version it replaces.
    function _appendDepTag(uint256 at, address token, uint256 index)
        internal
        view
        returns (uint256 end, uint8 class)
    {
        (IAbxDependencies.Resolution resolution, bytes32 ref) =
            IAbxDependencies(token).dependencyByIndex(index);

        if (resolution == IAbxDependencies.Resolution.OnChain) {
            // an OnChain ref IS an address, left-aligned in bytes32 (IAbxDependencies)
            // forge-lint: disable-next-line(unsafe-typecast)
            address pointer = address(bytes20(ref));
            // SSTORE2 layout: 0x00 guard byte ‖ content — data exists iff code.length > 1.
            if (pointer.code.length > 1) {
                // Same case-insensitive escape the script body gets: an inline dependency's bytes
                // must not end the element early either, and the off-chain `deps.ts` uses the same
                // shared `/gi` helper. Escaping is a per-call-site property, not a per-file one.
                end = _put(at, bytes("<script>"));
                uint256 start = end;
                end = _escapeScriptClose(start, _putCode(start, pointer));
                return (_put(end, bytes("</script>")), CLASS_INLINE);
            }
            return (
                _put(
                    at,
                    bytes(
                        string.concat(
                            "<!-- abx:unresolved ", LibString.toHexString(pointer), " -->"
                        )
                    )
                ),
                CLASS_UNRESOLVED
            );
        }

        address registry = _activeRegistry(token);
        if (registry == address(0)) return (_putMarker(at, ref), CLASS_UNRESOLVED);
        try this.registryDetails(registry, ref) returns (
            string memory cdn, bool availableOnChain, uint256 scriptCount
        ) {
            if (availableOnChain && scriptCount != 0) {
                // A registry-declared count is a foreign number; bound it before it drives a walk.
                // Past the bound the dependency is unresolved rather than allowed to take the
                // whole document down with it.
                if (scriptCount > MAX_SCRIPT_CHUNKS) return (_putMarker(at, ref), CLASS_UNRESOLVED);
                return _appendGzipTag(at, registry, ref, scriptCount);
            }
            if (bytes(cdn).length != 0 && _attrSafe(cdn)) {
                return (
                    _put(at, bytes(string.concat("<script src=\"", cdn, "\"></script>"))),
                    CLASS_CDN
                );
            }
            return (_putMarker(at, ref), CLASS_UNRESOLVED);
        } catch {
            return (_putMarker(at, ref), CLASS_UNRESOLVED);
        }
    }

    /// @dev The inert gzip data-URI tag: chunks are stored pre-gzip'd + pre-base64'd and ride
    ///      VERBATIM — zero transcoding on-chain. Any chunk-read failure → the marker.
    ///
    ///      Each chunk is still read through its own frame, the self-call to {registryScriptChunk},
    ///      because that frame IS the failure isolation: a registry that reverts, runs out of gas, or
    ///      returns something the decoder refuses (or something too large to copy) fails there, and
    ///      the dependency degrades to its marker instead of taking the document down. What changed
    ///      is the copying around it: the getter copies the registry's return once and returns it
    ///      canonically, and here its body goes straight onto the end of the document with one
    ///      `returndatacopy` — no per-chunk decode, no chunk array, no separate tag buffer.
    ///
    ///      Chunks ride VERBATIM, unscanned. They are base64 in every honest case and land inside
    ///      `src="…"`, so a chunk carrying a quote could close the attribute and inject markup. Be
    ///      precise about WHOSE bytes these are: {_activeRegistry} falls back to
    ///      `defaultDependencyRegistry` whenever the collection's own pointer is zero, which is the
    ///      DEFAULT state, so on a typical project these bytes belong to whoever operates the chain's
    ///      default registry. Scanning does not change that: a registry operator serving a dependency
    ///      can put whatever JavaScript it likes INSIDE the gzip payload, which the document
    ///      decompresses and executes either way — the escape-the-attribute route adds no capability
    ///      they do not already have. The real assumption is the one every dependency registry
    ///      carries: using a shared registry means trusting its operator, exactly as with any CDN.
    ///      Disclosed, not defended against — `onChainStatus()` reports which dependencies resolve
    ///      through a registry, and a project that wants no such assumption stores its code on-chain
    ///      or points at a registry it controls.
    function _appendGzipTag(uint256 at, address registry, bytes32 ref, uint256 scriptCount)
        internal
        view
        returns (uint256 end, uint8 class)
    {
        end = _put(at, bytes(GZIP_TAG_OPEN));
        bool ok = true;
        assembly ("memory-safe") {
            for { let i := 0 } lt(i, scriptCount) { i := add(i, 1) } {
                // the calldata is staged past the end, where the chunk's body then lands
                mstore(end, shl(224, 0x9553847e)) // registryScriptChunk(address,bytes32,uint256)
                mstore(add(end, 0x04), registry)
                mstore(add(end, 0x24), ref)
                mstore(add(end, 0x44), i)
                if iszero(staticcall(gas(), address(), end, 0x64, 0x00, 0x00)) {
                    ok := 0
                    break
                }
                // our own canonical encoding: [0x20][length][body…]
                returndatacopy(0x00, 0x20, 0x20)
                let len := mload(0x00)
                returndatacopy(end, 0x40, len)
                end := add(end, len)
            }
        }
        _free(end);
        if (!ok) return (_putMarker(at, ref), CLASS_UNRESOLVED);
        return (_put(end, bytes(DATA_TAG_CLOSE)), CLASS_GZIP);
    }

    /// @dev Insert `"\n"` + the bootstrap tag at `at` (right after the last gzip tag), shifting the
    ///      tags after it up. The bootstrap rides AB's tag shape — a base64 data-URI script (never
    ///      inline, so its content can never end a <script> element early). ~9.4KB raw; the one
    ///      on-chain base64 in the document, built past where the shifted tail will land (raw bytes
    ///      parked `ceil(n / 3) + 64` past the encoding, then encoded in place by {AbxBase64}) and
    ///      moved into the gap.
    function _insertBootstrap(uint256 at, uint256 e) internal view returns (uint256) {
        address pointer = gunzipScriptPointer;
        uint256 n;
        assembly ("memory-safe") {
            n := and(0xffffffffff, sub(extcodesize(pointer), 0x01))
        }
        uint256 encoded = AbxBase64.encodedLength(n);
        uint256 len = 1 + bytes(B64_TAG_OPEN).length + encoded + bytes(DATA_TAG_CLOSE).length;

        uint256 t = e + len; // the piece is built here, clear of the tail's new place [at+len, e+len)
        _free(t);
        // two statements, not nested calls: the constant must be materialized AFTER the newline is
        // written, or a word-aligned `t` would put its length word where the newline goes
        uint256 d = _putByte(t, "\n");
        d = _put(d, bytes(B64_TAG_OPEN));
        if (n != 0) {
            uint256 raw = d + (n + 2) / 3 + 0x40;
            assembly ("memory-safe") {
                extcodecopy(pointer, raw, 0x01, n)
                mstore(add(raw, n), 0) // the zero word the encoder reads past the data
            }
            AbxBase64.encode(raw, n, d);
            _free(raw + n + 0x20);
        }
        _put(d + encoded, bytes(DATA_TAG_CLOSE));

        AbxMem.move(at + len, at, e - at); // the tags after the last gzip tag, up
        AbxMem.move(at, t, len); // the piece, into the gap
        _free(e + len);
        return e + len;
    }

    /// @dev The `<!-- abx:unresolved … -->` marker at `at`.
    function _putMarker(uint256 at, bytes32 ref) internal view returns (uint256) {
        return _put(at, bytes(_unresolvedMarker(ref)));
    }

    /// @dev The `<!-- abx:unresolved … -->` marker (ASCII `name` + `version` ref) — honest
    ///      degradation, never a revert.
    function _unresolvedMarker(bytes32 ref) internal pure returns (string memory) {
        return string.concat("<!-- abx:unresolved ", _commentSafe(TokenDataLib.keyToString(ref)), " -->");
    }

    /// @dev Neutralize `<` and `>` so a string cannot escape the HTML comment it is being placed in.
    ///      A dependency ref is registry-supplied, and `-->` inside one closed the comment and let the
    ///      remainder land as live markup in the work document. Only the two characters that can
    ///      open a tag or close a comment are touched, so a readable `name` plus `version` (dashes
    ///      and all) stays readable — the marker is a diagnostic, and a diagnostic nobody can read is
    ///      its own problem.
    function _commentSafe(string memory src) internal pure returns (string memory) {
        bytes memory b = bytes(src);
        for (uint256 i; i < b.length; ++i) {
            if (b[i] == "<" || b[i] == ">") b[i] = "_";
        }
        return string(b);
    }

    /// @dev Whether a registry-supplied URL can be placed inside a double-quoted HTML attribute.
    ///      A `"` closes the attribute and `<`/`>` open or close a tag, so any of the three turns
    ///      `<script src="…">` into attacker-chosen markup. A URL containing them is malformed
    ///      anyway, so this fails CLOSED — the dependency reports unresolved rather than being
    ///      silently escaped into something that looks fine and isn't.
    function _attrSafe(string memory src) internal pure returns (bool) {
        bytes memory b = bytes(src);
        for (uint256 i; i < b.length; ++i) {
            if (b[i] == '"' || b[i] == "<" || b[i] == ">") return false;
        }
        return true;
    }
    /// @dev Light classification for {onChainStatus} — same resolution order as {_depTag}
    ///      without materializing bytes. Fully guarded (fixed-size low-level reads + probes).
    function _classifyDep(address token, uint256 index)
        internal
        view
        returns (uint8 class, bytes32 ref)
    {
        (bool ok, bytes memory ret) =
            token.staticcall(abi.encodeCall(IAbxDependencies.dependencyByIndex, (index)));
        if (!ok || ret.length != 64) return (CLASS_UNRESOLVED, bytes32(0));
        (uint256 resolution, bytes32 r) = abi.decode(ret, (uint256, bytes32));
        ref = r;
        if (resolution == uint256(IAbxDependencies.Resolution.OnChain)) {
            // an OnChain ref IS an address, left-aligned in bytes32 (IAbxDependencies)
            // forge-lint: disable-next-line(unsafe-typecast)
            address pointer = address(bytes20(ref));
            return (pointer.code.length > 1 ? CLASS_INLINE : CLASS_UNRESOLVED, ref);
        }
        address registry = _activeRegistry(token);
        if (registry == address(0)) return (CLASS_UNRESOLVED, ref);
        try this.registryDetails(registry, ref) returns (
            string memory cdn, bool availableOnChain, uint256 scriptCount
        ) {
            // Both branches must apply the SAME fails-closed checks {_depTag} applies, or this
            // classifier reports a dependency as resolved that the document renders as unresolved —
            // and `onChainStatus`/`chainComplete`, which is what a buyer actually reads, would be
            // reporting a graph the token does not produce.
            if (availableOnChain && scriptCount != 0) return (CLASS_GZIP, ref);
            if (bytes(cdn).length != 0 && _attrSafe(cdn)) return (CLASS_CDN, ref);
            return (CLASS_UNRESOLVED, ref);
        } catch {
            return (CLASS_UNRESOLVED, ref);
        }
    }

    // ── tokenData params (on-chain enumeration) ─────────────────────────────--

    /// @dev Open the tokenData object in CANONICAL form: the reserved coordinates + `seed`
    ///      + every param the token enumerates at either scope (token scope wins; a key set
    ///      at both appears once), ALL keys sorted lexicographically (the serialization is
    ///      hashed — inputsHash — so byte parity with the SDK serializer's settled form is
    ///      load-bearing). Returns the object WITHOUT the closing brace
    ///      ({TokenDataLib.finish} closes; augment entries append before it, last-wins).
    ///      Defensive throughout: the enumeration read is guarded (no surface ⇒ no params),
    ///      a reserved key a hostile getter lists is skipped, duplicates keep the first.
    function _canonicalOpen(address token, uint256 tokenId) internal view returns (string memory) {
        bytes32[] memory contractKeys;
        bytes32[] memory tokenKeys;
        try this.paramKeysOf(token, tokenId) returns (bytes32[] memory ck, bytes32[] memory tk) {
            (contractKeys, tokenKeys) = (ck, tk);
        } catch {}

        uint256 listed = contractKeys.length + tokenKeys.length;
        string[] memory names = new string[](listed + 4);
        string[] memory fragments = new string[](listed + 4);
        uint256 count;

        names[count] = "chainId";
        fragments[count++] = string.concat('"chainId":', LibString.toString(block.chainid));
        names[count] = "contractAddress";
        fragments[count++] =
            string.concat('"contractAddress":"', LibString.toHexString(token), '"');
        names[count] = "tokenId";
        fragments[count++] = string.concat('"tokenId":"', LibString.toString(tokenId), '"');
        {
            (bytes32 seed,, bool seedSet) = IAbxParams(token).tokenParam(tokenId, K_SEED);
            if (seedSet) {
                names[count] = "seed";
                fragments[count++] =
                    string.concat('"seed":"', LibString.toHexString(uint256(seed), 32), '"');
            }
        }
        for (uint256 i; i < listed; ++i) {
            // the two scopes read as one list; both resolve token-first below, so a key in
            // both yields identical adjacent entries and the duplicate collapse keeps one
            bytes32 key =
                i < contractKeys.length ? contractKeys[i] : tokenKeys[i - contractKeys.length];
            // coordinates win — a reserved key a hostile getter lists is ignored (defensive)
            if (
                key == "chainId" || key == "contractAddress" || key == "tokenId" || key == K_SEED
            ) continue;
            (bool present, string memory fragment) = _paramFragment(token, tokenId, key);
            if (!present) continue;
            names[count] = TokenDataLib.keyToString(key);
            fragments[count++] = fragment;
        }

        // stable insertion sort by key name (N is small); adjacent duplicates then collapse
        for (uint256 i = 1; i < count; ++i) {
            string memory name = names[i];
            string memory fragment = fragments[i];
            uint256 j = i;
            while (j > 0 && LibString.cmp(names[j - 1], name) > 0) {
                names[j] = names[j - 1];
                fragments[j] = fragments[j - 1];
                --j;
            }
            names[j] = name;
            fragments[j] = fragment;
        }

        string memory out = "{";
        for (uint256 i; i < count; ++i) {
            if (i != 0 && LibString.eq(names[i], names[i - 1])) continue; // both-scope duplicate
            out = bytes(out).length == 1
                ? string.concat(out, fragments[i])
                : string.concat(out, ",", fragments[i]);
        }
        return out;
    }

    /// @dev One enumerated param → its `"key":"value"` fragment. Token scope wins over
    ///      contract scope (the SDK merge rule); unset in both → absent. The key name is
    ///      JSON-escaped defensively (a hostile key can't break the object).
    function _paramFragment(address token, uint256 tokenId, bytes32 key)
        internal
        view
        returns (bool present, string memory fragment)
    {
        (bytes32 value, bool valueIsHash, bool isSet) = IAbxParams(token).tokenParam(tokenId, key);
        bool tokenScope = isSet;
        if (!isSet) {
            (value, valueIsHash, isSet) = IAbxParams(token).contractParam(key);
        }
        if (!isSet) return (false, "");
        return (
            true,
            string.concat(
                '"',
                LibString.escapeJSON(TokenDataLib.keyToString(key)),
                '":"',
                _decodeParamValue(token, tokenId, key, value, valueIsHash, tokenScope),
                '"'
            )
        );
    }

    /// @dev The canonical decode, byte-consistent with the SDK serializer (`buildTokenData`):
    ///      a schema'd scalar decodes per its type ({TokenDataLib.decodeScalar}; `Select` →
    ///      the option string, out-of-range → the decimal index); a schema'd `String` blob is
    ///      UTF-8 (JSON-escaped here); `Bytes` + schema-less blobs base64; a schema-less
    ///      literal follows the SDK's loose-tag rule — printable-ASCII text, else the full
    ///      bytes32 hex. An unreadable/absent schema surface reads as schema-less.
    function _decodeParamValue(
        address token,
        uint256 tokenId,
        bytes32 key,
        bytes32 value,
        bool valueIsHash,
        bool tokenScope
    ) internal view returns (string memory) {
        bool exists;
        IAbxConfigurableParams.ParamType paramType;
        uint256 optionCount;
        try this.paramSchemaOf(token, key) returns (
            bool ex, IAbxConfigurableParams.ParamType pt, uint256 n
        ) {
            (exists, paramType, optionCount) = (ex, pt, n);
        } catch {}

        if (!valueIsHash) {
            if (!exists) return TokenDataLib.decodeTagLoose(value);
            if (paramType == IAbxConfigurableParams.ParamType.Select) {
                uint256 index = uint256(value);
                if (index < optionCount) {
                    try this.selectOptionOf(token, key, index) returns (string memory opt) {
                        return LibString.escapeJSON(opt);
                    } catch {}
                }
                return LibString.toString(index); // SDK fallback: the decimal index
            }
            return TokenDataLib.decodeScalar(paramType, value);
        }

        // data-backed: read the WINNING scope's blob (the merge already picked the scope)
        bytes memory data = tokenScope
            ? IAbxParams(token).tokenParamData(tokenId, key)
            : IAbxParams(token).contractParamData(key);
        if (data.length == 0) return LibString.toHexString(uint256(value), 32); // SDK floor: the hash
        if (exists && paramType == IAbxConfigurableParams.ParamType.String) {
            return LibString.escapeJSON(string(data));
        }
        return Base64.encode(data); // Bytes + schema-less blobs: base64 at read, never stored
    }

    // ── the directory branch ────────────────────────────────────────────────--

    /// @dev `{gateway}{root}/index.html?abx=<base64url(tokenData)>` — the durability
    ///      convention for URL-carried tokenData. Locator handling mirrors the resolver's
    ///      `codeLocatorUrl`: an absolute http(s) root rides verbatim (never re-prefixed);
    ///      `ipfs`/`arweave` roots ride the scheme's gateway (the collection's
    ///      `abx_gateway_ipfs` / `abx_gateway_arweave` field overrides the default — a dead
    ///      gateway is a repoint, not a rot); a root already naming
    ///      an `.html` entry is used as-is. Unserveable representation → empty string
    ///      ({render} degrades to a marker).
    function _directoryUrl(address token, uint256 tokenId) internal view returns (string memory) {
        (bytes32 representation, bytes memory value) =
            IAbxOnChainMetadata(token).contractField(F_CODE);
        if (value.length == 0) return "";
        string memory root = string(value);

        string memory base;
        if (LibString.startsWith(root, "https://") || LibString.startsWith(root, "http://")) {
            base = root; // already absolute — serve verbatim, never double-prefix
        } else if (representation == R_URL) {
            base = root;
        } else if (representation == R_IPFS) {
            if (LibString.startsWith(root, "ipfs://")) root = LibString.slice(root, 7);
            base = string.concat(_gateway(token, F_GATEWAY_IPFS, defaultIpfsGateway), root);
        } else if (representation == R_ARWEAVE) {
            if (LibString.startsWith(root, "ar://")) root = LibString.slice(root, 5);
            base = string.concat(_gateway(token, F_GATEWAY_ARWEAVE, defaultArweaveGateway), root);
        } else {
            return ""; // `code` is locators-only by the registry; anything else is unserveable
        }

        string memory entry;
        if (LibString.endsWith(base, ".html")) {
            entry = base;
        } else {
            if (LibString.endsWith(base, "/")) {
                base = LibString.slice(base, 0, bytes(base).length - 1);
            }
            entry = string.concat(base, "/index.html");
        }

        bytes memory json = bytes(tokenDataJson(token, tokenId));
        bytes memory buffer = DynamicBuffer.allocate(
            bytes(entry).length + 5 /* "?abx=" */ + 4 * ((json.length + 2) / 3)
        );
        DynamicBuffer.appendSafe(buffer, bytes(entry));
        DynamicBuffer.appendSafe(buffer, bytes("?abx="));
        // base64url: fileSafe + noPadding — what abx.js's query-param decoder expects.
        DynamicBuffer.appendSafeBase64(buffer, json, true, true);
        return string(buffer);
    }

    /// @dev The collection's preferred gateway prefix for a scheme, else this generator's
    ///      constructor default. Read from the reserved COLLECTION-scope metadata fields
    ///      `abx_gateway_ipfs` / `abx_gateway_arweave` — the SAME two the metadata renderer and the
    ///      off-chain resolver read, so a project has one gateway answer and not one per surface.
    ///
    ///      This superseded the `display.gateway` contract param, which could only name one prefix
    ///      for both schemes and existed only on code tokens — leaving image 1/1s and series, which
    ///      are exactly the `--onchain-uri --backend ipfs|arweave` headline, with no way to state a
    ///      preference at all. There is deliberately no compatibility read of the old param: two
    ///      places to set one value is how the two lanes end up disagreeing.
    function _gateway(address token, bytes32 field, string memory defaultGateway)
        internal
        view
        returns (string memory)
    {
        (bytes32 rep, bytes memory value) = IAbxOnChainMetadata(token).contractField(field);
        if (value.length != 0 && rep == R_INLINE) return string(value);
        return defaultGateway;
    }
}
