// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {LibString} from "solady/utils/LibString.sol";
import {RendererParityBase, SlicedRegistry} from "./RendererParityBase.sol";
import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";

/// @notice `AbxGenerator.render` never reverts at the copy-back boundary: 1-gas sweeps down from the
///         smallest budget that returns the whole document, at document sizes up to ~6.4 MB.
/// @dev `render` builds in its own frame (`document`) and then copies the result back. When `document`
///      succeeds on nearly all of its 63/64 share, `_canForward` must see that the copy cannot finish and
///      return `<!-- abx:render-failed -->` instead. It once priced the copy from a free memory pointer
///      two allocations short of the one the copy used; the quadratic memory term outgrew its margin on
///      documents past ~3 MB, and a narrow band of budgets reverted (82 one-gas budgets at 3.2 MB, 1,646
///      at 6.4 MB) where the deployed generator returned the marker. Ported from the independent audit
///      of this generation (its `CopyBack` sweep and `PoC_CopyBackRevert`).
///
///      The multi-megabyte cases need more gas than forge's default per-test limit; `foundry.toml` raises
///      `gas_limit` so `forge test` (and CI) runs them.
contract RendererCopyBackTest is RendererParityBase {
    bytes32 internal constant DEP = "biglib@1.0.0";
    SlicedRegistry internal sliced;

    function setUp() public {
        sliced = new SlicedRegistry();
        _setUpWorld(address(sliced));
    }

    function _codeToken(uint256 rawBytes) internal returns (SeriesCode nft) {
        nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        vm.startPrank(owner);
        nft.setScriptChunk(0, bytes(LibString.repeat("function draw(){/* sketch */}\n", 200)));
        if (rawBytes != 0) nft.setDependency(0, IAbxDependencies.Resolution.Registry, DEP);
        vm.stopPrank();
        if (rawBytes != 0) sliced.put(DEP, _pseudo(rawBytes));
    }

    function _pseudo(uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; i += 32) {
            bytes32 w = keccak256(abi.encode("gzip-like", i));
            assembly { mstore(add(add(out, 0x20), i), w) }
        }
        assembly { mstore(add(add(out, 0x20), n), 0) }
    }

    /// outcome at budget g: 0 = revert, 1 = full (hash == full), 2 = something else (marker)
    function _outcome(address target, bytes memory data, uint256 g, bytes32 full) internal view returns (uint256 o, bytes32 h) {
        bool ok;
        assembly {
            ok := staticcall(g, target, add(data, 0x20), mload(data), 0, 0)
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
        if (!ok) return (0, h);
        return (h == full ? 1 : 2, h);
    }

    function _hash(address target, bytes memory data) internal view returns (bytes32 h) {
        assembly {
            let ok := staticcall(gas(), target, add(data, 0x20), mload(data), 0, 0)
            if iszero(ok) { revert(0, 0) }
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    /// Lowest budget at which `target` returns the full document (bisection), then walk down 1 gas at a
    /// time and count budgets that revert before the first marker appears.
    function _sweep(address target, bytes memory call_, bytes32 full, uint256 hi) internal view returns (uint256 gFull, uint256 reverts) {
        uint256 lo = 50_000;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            (uint256 o,) = _outcome(target, call_, mid, full);
            if (o == 1) hi = mid; else lo = mid;
        }
        gFull = hi;
        for (uint256 g = gFull - 1; g > gFull - 20_000; --g) {
            (uint256 o,) = _outcome(target, call_, g, full);
            if (o == 2) break;
            if (o == 0) ++reverts;
            if (o == 1) continue;
        }
    }

    function _run(uint256 rawBytes) internal {
        SeriesCode nft = _codeToken(rawBytes);
        bytes memory call_ = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        bytes32 full = _hash(newGen, call_);
        (uint256 gFull, uint256 reverts) = _sweep(newGen, call_, full, 3_000_000_000);
        console2.log("raw dep bytes", rawBytes);
        console2.log("  new: min budget for full doc", gFull);
        console2.log("  new: reverting budgets just below it", reverts);
        assertEq(reverts, 0, "render reverted at the copy-back boundary");
    }

    function test_CopyBack_NoDep() public { _run(0); }
    function test_CopyBack_100KB() public { _run(75_000); }
    function test_CopyBack_1200KB() public { _run(900_000); }
    function test_CopyBack_3MB() public { _run(2_400_000); }
    function test_CopyBack_6MB() public { _run(4_800_000); }

    function _call(address t, bytes memory d, uint256 g) internal view returns (bool ok, bytes32 h, uint256 size) {
        assembly {
            ok := staticcall(g, t, add(d, 0x20), mload(d), 0, 0)
            size := returndatasize()
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    function test_CopyBack_JustBelowTheDocument_3MB() public {
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        vm.startPrank(owner);
        nft.setScriptChunk(0, bytes(LibString.repeat("function draw(){/* sketch */}\n", 200)));
        nft.setDependency(0, IAbxDependencies.Resolution.Registry, DEP);
        vm.stopPrank();
        sliced.put(DEP, _pseudo(2_400_000)); // ~3.2 MB of base64 in the document

        bytes memory call_ = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        (bool okFull, bytes32 full, uint256 size) = _call(newGen, call_, gasleft() - 1_000_000); // also warms
        require(okFull, "full render failed");
        bytes32 failed = keccak256(abi.encode("text/html", bytes("<!-- abx:render-failed -->")));

        uint256 lo = 1_000_000;
        uint256 hi = 400_000_000;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            (bool ok, bytes32 h,) = _call(newGen, call_, mid);
            if (ok && h == full) hi = mid; else lo = mid;
        }
        uint256 g = hi - 1; // one gas below the smallest budget that returns the document
        (bool okN, bytes32 hN,) = _call(newGen, call_, g);
        (bool okL, bytes32 hL,) = _call(legacyGen, call_, g);
        console2.log("render return bytes", size);
        console2.log("smallest budget returning the document", hi);
        console2.log("budget tested", g);
        console2.log("deployed generator: ok / render-failed marker", okL, hL == failed);
        console2.log("new generator:      ok", okN);
        if (okN) console2.log("new generator: render-failed marker", hN == failed);
        assertTrue(okL, "the deployed generator answers at this budget");
        assertTrue(okN, "render() reverted where the deployed generator returned a marker");
    }
}
