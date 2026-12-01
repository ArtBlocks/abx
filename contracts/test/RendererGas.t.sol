// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {LibString} from "solady/utils/LibString.sol";

import {RendererParityBase, SlicedRegistry} from "./RendererParityBase.sol";
import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxMetadataRenderer} from "../src/uri/IAbxMetadataRenderer.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";

/// @notice Before/after gas for the renderer generations, and byte parity on the large payloads.
///
///         Each scenario builds the same token twice over in separate tests — one per generation —
///         so both are measured from the same cold state. Every number is a `staticcall` with no
///         return copy into the test, so it is the callee's cost alone:
///
///         - `render`   — `AbxGenerator.render(token, 0, "animation_url")`;
///         - `renderer` — `AbxMetadataRenderer.tokenURI(token, 0)` (includes the generator);
///         - `tokenURI` — the token's own `tokenURI(0)`, what a marketplace calls (includes both).
///
///         The large scenarios serve one dependency from {SlicedRegistry}, which stores raw bytes and
///         answers `getDependencyScript(ref, i)` with 24,576-character base64 slices, as an ABX
///         FS-backed registry does. Raw sizes: 75 KB, 225 KB, 675 KB and 900 KB → about 100 KB,
///         300 KB, 900 KB and 1.2 MB of base64 in the document. Run with `-vv` for the log lines.
///         The deployed generation's two largest rows cost more than forge's default per-test gas;
///         `foundry.toml` raises `gas_limit` so they complete.
contract RendererGasTest is RendererParityBase {
    bytes32 internal constant DEP = "biglib@1.0.0";

    SlicedRegistry internal sliced;

    function setUp() public {
        sliced = new SlicedRegistry();
        _setUpWorld(address(sliced));
    }

    // ── scenario builders ───────────────────────────────────────────────────--

    /// @dev A code token over a `rawBytes`-byte dependency (0 = none), animation_url at `gen`, the
    ///      token's tokenURI renderer at `renderer`.
    function _codeToken(uint256 rawBytes, address gen, address renderer) internal returns (SeriesCode nft) {
        nft = _token(_noFields());
        _pointAnimation(nft, gen);
        vm.startPrank(owner);
        nft.setTokenURIRenderer(renderer);
        nft.setScriptChunk(0, bytes(LibString.repeat("function draw(){/* sketch */}\n", 200)));
        nft.setContractField("description", "inline", bytes("An on-chain generative work."));
        if (rawBytes != 0) nft.setDependency(0, IAbxDependencies.Resolution.Registry, DEP);
        vm.stopPrank();
        if (rawBytes != 0) sliced.put(DEP, _pseudoRandom(rawBytes));
    }

    /// @dev A static on-chain SVG image token (no generator).
    function _svgToken(uint256 svgBytes, address renderer) internal returns (SeriesCode nft) {
        nft = _token(_noFields());
        vm.startPrank(owner);
        nft.setTokenURIRenderer(renderer);
        nft.setTokenField(
            0,
            "image",
            "inline",
            bytes(string.concat("<svg xmlns=\"http://www.w3.org/2000/svg\">", LibString.repeat("<rect/>", svgBytes / 7), "</svg>"))
        );
        nft.setContractField("description", "inline", bytes("An on-chain image."));
        vm.stopPrank();
    }

    function _pseudoRandom(uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; i += 32) {
            bytes32 w = keccak256(abi.encode("gzip-like", i));
            assembly {
                mstore(add(add(out, 0x20), i), w)
            }
        }
        assembly {
            mstore(add(add(out, 0x20), n), 0)
        }
    }

    // ── measurement ─────────────────────────────────────────────────────────--

    function _gas(address target, bytes memory data) internal view returns (uint256 used, uint256 size, bool ok) {
        uint256 g = gasleft();
        assembly {
            ok := staticcall(gas(), target, add(data, 0x20), mload(data), 0, 0)
            size := returndatasize()
        }
        used = g - gasleft();
    }

    function _measure(string memory label, SeriesCode nft, address gen, address renderer, bool withRender) internal view {
        if (withRender) {
            (uint256 r, uint256 rs, bool rok) = _gas(gen, abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url")));
            assertTrue(rok, "render");
            console2.log(string.concat(label, " | render   | gas ", vm.toString(r), " | return bytes ", vm.toString(rs)));
        }
        (uint256 m, uint256 ms, bool mok) = _gas(renderer, abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), 0)));
        if (!mok && renderer == legacyRenderer) {
            // Only reachable under a smaller gas limit than `foundry.toml` sets: the deployed
            // generation needs more than forge's default per-test gas (~1.07B) at the largest sizes.
            console2.log(string.concat(label, " | renderer | did not finish within this run's gas limit"));
            return;
        }
        assertTrue(mok, "renderer.tokenURI");
        console2.log(string.concat(label, " | renderer | gas ", vm.toString(m), " | return bytes ", vm.toString(ms)));
        (uint256 t, uint256 ts, bool tok) = _gas(address(nft), abi.encodeWithSignature("tokenURI(uint256)", 0));
        assertTrue(tok, "token.tokenURI");
        console2.log(string.concat(label, " | tokenURI | gas ", vm.toString(t), " | return bytes ", vm.toString(ts)));
    }

    // ── the table: one test per (scenario, generation) ──────────────────────--

    function test_Gas_Svg2KB_legacy() public {
        _measure("svg 2KB      legacy", _svgToken(2_000, legacyRenderer), address(0), legacyRenderer, false);
    }

    function test_Gas_Svg2KB_new() public {
        _measure("svg 2KB      new   ", _svgToken(2_000, newRenderer), address(0), newRenderer, false);
    }

    function test_Gas_Svg40KB_legacy() public {
        _measure("svg 40KB     legacy", _svgToken(40_000, legacyRenderer), address(0), legacyRenderer, false);
    }

    function test_Gas_Svg40KB_new() public {
        _measure("svg 40KB     new   ", _svgToken(40_000, newRenderer), address(0), newRenderer, false);
    }

    function test_Gas_CodeNoDeps_legacy() public {
        _measure("code, no dep legacy", _codeToken(0, legacyGen, legacyRenderer), legacyGen, legacyRenderer, true);
    }

    function test_Gas_CodeNoDeps_new() public {
        _measure("code, no dep new   ", _codeToken(0, newGen, newRenderer), newGen, newRenderer, true);
    }

    function test_Gas_Dep100KB_legacy() public {
        _measure("dep 100KB    legacy", _codeToken(75_000, legacyGen, legacyRenderer), legacyGen, legacyRenderer, true);
    }

    function test_Gas_Dep100KB_new() public {
        _measure("dep 100KB    new   ", _codeToken(75_000, newGen, newRenderer), newGen, newRenderer, true);
    }

    function test_Gas_Dep300KB_legacy() public {
        _measure("dep 300KB    legacy", _codeToken(225_000, legacyGen, legacyRenderer), legacyGen, legacyRenderer, true);
    }

    function test_Gas_Dep300KB_new() public {
        _measure("dep 300KB    new   ", _codeToken(225_000, newGen, newRenderer), newGen, newRenderer, true);
    }

    function test_Gas_Dep900KB_legacy() public {
        _measure("dep 900KB    legacy", _codeToken(675_000, legacyGen, legacyRenderer), legacyGen, legacyRenderer, true);
    }

    function test_Gas_Dep900KB_new() public {
        _measure("dep 900KB    new   ", _codeToken(675_000, newGen, newRenderer), newGen, newRenderer, true);
    }

    function test_Gas_Dep1200KB_legacy() public {
        _measure("dep 1.2MB    legacy", _codeToken(900_000, legacyGen, legacyRenderer), legacyGen, legacyRenderer, true);
    }

    function test_Gas_Dep1200KB_new() public {
        _measure("dep 1.2MB    new   ", _codeToken(900_000, newGen, newRenderer), newGen, newRenderer, true);
    }

    // ── never revert at the copy-back boundary ──────────────────────────────--

    /// @dev `render` runs the build in its own frame, and that frame can succeed on nearly all of its
    ///      63/64 share — leaving `render` too little to copy the document back. Without a check that
    ///      reverts, which is the one outcome `render` exists to rule out. Sweep the budgets around the
    ///      boundary (the build's minimum × 64/63): the new generation must never revert there, must
    ///      never revert where the old one answered, and must return the same bytes wherever the old
    ///      one returned the document.
    function test_RenderNeverRevertsAtTheCopyBackBoundary() public {
        SeriesCode nft = _codeToken(100_000, newGen, newRenderer);
        bytes memory docCall = abi.encodeCall(AbxGenerator.document, (address(nft), 0));
        bytes memory renderCall = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        bytes32 full = _hashOf(newGen, renderCall);
        uint256 need = _minimumGas(newGen, docCall);
        uint256 from = need * 64 / 63 - 200_000;
        uint256 markers;
        for (uint256 g = from; g < from + 1_000_000; g += 10_000) {
            (bool okN, bytes memory retN) = newGen.staticcall{gas: g}(renderCall);
            (bool okL, bytes memory retL) = legacyGen.staticcall{gas: g}(renderCall);
            assertTrue(okN, string.concat("render reverted at ", vm.toString(g)));
            if (okL) assertTrue(okN);
            if (okL && keccak256(retL) == full) assertEq(keccak256(retN), full);
            if (keccak256(retN) != full) ++markers;
        }
        assertGt(markers, 0, "the sweep reaches budgets where the document cannot be returned");
        emit log_named_uint("document() minimum gas (new generation)", need);
    }

    /// @dev The smallest gas `target` needs to answer `data` successfully (binary search).
    function _minimumGas(address target, bytes memory data) internal view returns (uint256 lo) {
        uint256 hi = 60_000_000;
        lo = 21_000;
        while (hi - lo > 1_000) {
            uint256 mid = (lo + hi) / 2;
            (bool ok,) = target.staticcall{gas: mid}(data);
            if (ok) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    // ── parity on the large payloads ────────────────────────────────────────--

    /// @dev The multi-slice documents, byte for byte, across all four renderer × generator pairings.
    function _largeParity(uint256 rawBytes) internal {
        SeriesCode nft = _codeToken(rawBytes, newGen, newRenderer);
        bytes memory renderCall = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        bytes32 h = _hashOf(legacyGen, renderCall);
        assertEq(_hashOf(newGen, renderCall), h, "render");
        bytes memory uriCall = abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), 0));
        bytes32 nn = _hashOf(newRenderer, uriCall);
        assertEq(_hashOf(legacyRenderer, uriCall), nn, "old renderer over the new generator");
        _pointAnimation(nft, legacyGen);
        assertEq(_hashOf(legacyRenderer, uriCall), nn, "old renderer over the old generator");
        assertEq(_hashOf(newRenderer, uriCall), nn, "new renderer over the old generator");
    }

    /// @dev keccak256 of the raw return data, hashed in place (no copy into the test's memory beyond
    ///      one buffer).
    function _hashOf(address target, bytes memory data) internal view returns (bytes32 h) {
        assembly {
            let ok := staticcall(gas(), target, add(data, 0x20), mload(data), 0, 0)
            if iszero(ok) { revert(0, 0) }
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    function test_Parity_Large100KB() public {
        _largeParity(75_000);
    }

    function test_Parity_Large300KB() public {
        _largeParity(225_000);
    }
}
