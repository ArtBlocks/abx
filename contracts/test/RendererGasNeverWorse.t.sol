// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";
import {RendererParityBase, ParityFieldRenderer, ParityReader, ParityRegistry} from "./RendererParityBase.sol";
import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxMetadataRenderer} from "../src/uri/IAbxMetadataRenderer.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";
import {IAbxOnChainMetadata} from "../src/extensions/onchain-metadata/IAbxOnChainMetadata.sol";

/// @notice Does the new generation ever cost MORE gas than the deployed one (same warm state)? Fuzzed
///         over field sets, representations and sizes, plus the minimal surfaces. Ported from the
///         independent audit of this generation.
contract RendererGasNeverWorseTest is RendererParityBase {
    ParityReader internal reader;
    ParityRegistry internal registry;

    function setUp() public {
        reader = new ParityReader();
        registry = new ParityRegistry();
        _setUpWorld(address(registry));
    }

    function _gas(address t, bytes memory d) internal view returns (uint256 used, bool ok, bytes32 h) {
        uint256 g = gasleft();
        assembly {
            ok := staticcall(gas(), t, add(d, 0x20), mload(d), 0, 0)
        }
        used = g - gasleft();
        assembly {
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    /// warm both, then measure both twice and keep the second (warm) reading
    function _cmp(address oldT, address newT, bytes memory d, string memory label) internal view returns (int256 diff) {
        _gas(oldT, d); _gas(newT, d);
        (uint256 gO, bool okO, bytes32 hO) = _gas(oldT, d);
        (uint256 gN, bool okN, bytes32 hN) = _gas(newT, d);
        assertEq(okO, okN, string.concat(label, " ok"));
        assertEq(hO, hN, string.concat(label, " bytes"));
        diff = int256(gN) - int256(gO);
        if (diff > 0) {
            console2.log(label);
            console2.log("   old gas", gO, "new gas", gN);
        }
    }

    function _f(SeriesCode nft, bool tokenScope, bytes32 field, bytes32 rep, bytes memory v) internal {
        vm.prank(owner);
        if (tokenScope) nft.setTokenField(0, field, rep, v);
        else nft.setContractField(field, rep, v);
    }

    function _bytes(bytes32 seed, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; ++i) out[i] = bytes1(uint8(0x20 + uint8(uint256(keccak256(abi.encode(seed, i))) % 90)));
    }

    /// forge-config: default.fuzz.runs = 400
    function testFuzz_GasNeverWorse_Metadata(uint256 mask, bytes32 seed, uint8 sz) public {
        SeriesCode nft = _token(_noFields());
        uint256 n = uint256(sz) % 64;
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes32[11] memory fields = [bytes32("name"), "image", "description", "external_url", "animation_url", "background_color", "youtube_url", "attributes", "external_link", "creator", "license"];
        bytes32[6] memory reps = [bytes32("inline"), "reader", "url", "url-template", "ipfs", "renderer"];
        for (uint256 i; i < fields.length; ++i) {
            uint256 sel = (mask >> (i * 4)) & 0xf;
            if (sel >= 12) continue; // unset
            bytes32 rep = reps[sel % 6];
            bytes memory v = _bytes(seed ^ bytes32(i), n + 1);
            if (fields[i] == "attributes") v = bytes("[1]");
            if (rep == "reader") v = abi.encode(address(reader), SSTORE2.write(v));
            if (rep == "renderer") {
                fr.set(fields[i], sel % 2 == 0 ? "text/html" : "text/uri-list", _bytes(seed, n));
                v = abi.encode(address(fr));
            }
            _f(nft, sel >= 6, fields[i], rep, v);
        }
        int256 a = _cmp(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), 0)), "tokenURI");
        int256 b = _cmp(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft))), "contractURI");
        assertLe(a, 0, "tokenURI costs more on the new renderer");
        assertLe(b, 0, "contractURI costs more on the new renderer");
    }

    function test_GasNeverWorse_MinimalSurfaces() public {
        SeriesCode nft = _token(_noFields());
        assertLe(_cmp(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), 0)), "tokenURI minimal"), 0);
        assertLe(_cmp(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft))), "contractURI minimal"), 0);
        // the generator getters on a template token with each dependency kind
        vm.startPrank(owner);
        nft.setScriptChunk(0, bytes("draw();"));
        nft.setDependency(0, IAbxDependencies.Resolution.Registry, "a@1");
        nft.setDependency(1, IAbxDependencies.Resolution.Registry, "cdn@1");
        nft.setDependency(2, IAbxDependencies.Resolution.Registry, "none@1");
        nft.setDependency(3, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(SSTORE2.write(bytes("x</script>y")))));
        vm.stopPrank();
        string[] memory ch = new string[](1);
        ch[0] = "H4sI";
        registry.setOnChain("a@1", ch);
        registry.setCdn("cdn@1", "https://c/x.js");
        address t = address(nft);
        int256 worst;
        int256 d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (t, 0, "animation_url")), "render"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (t, 0, "image")), "render(image)"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (t, 0)), "document"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.onChainStatus, (t)), "onChainStatus"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.tokenDataJson, (t, 0)), "tokenDataJson"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(registry), "a@1", 0)), "registryScriptChunk"); if (d > worst) worst = d;
        for (uint256 i; i < 4; ++i) {
            d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.dependencyTag, (t, i)), string.concat("dependencyTag ", vm.toString(i))); if (d > worst) worst = d;
        }
        // no-code token, directory token
        SeriesCode none = _token(_noFields());
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (address(none), 0, "animation_url")), "render no-code"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (address(none), 0)), "document no-code"); if (d > worst) worst = d;
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
        f[0] = IAbxOnChainMetadata.FieldInput("code", "ipfs", bytes("bafyroot"));
        SeriesCode dir = _token(f);
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (address(dir), 0, "animation_url")), "render directory"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (address(dir), 0)), "document directory"); if (d > worst) worst = d;
        d = _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.onChainStatus, (address(dir))), "onChainStatus directory"); if (d > worst) worst = d;
        console2.log("worst (new - old) gas across generator getters:");
        console2.logInt(worst);
        assertLe(worst, 0, "a generator getter costs more on the new generator");
    }

    function _measureCfg(uint256 mask, bytes32 seed, uint256 n) internal returns (int256 a, int256 b) {
        SeriesCode nft = _build(mask, seed, n);
        a = _cmpQuiet(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), 0)));
        b = _cmpQuiet(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft))));
    }

    function _build(uint256 mask, bytes32 seed, uint256 n) internal returns (SeriesCode nft) {
        nft = _token(_noFields());
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes32[11] memory fields = [bytes32("name"), "image", "description", "external_url", "animation_url", "background_color", "youtube_url", "attributes", "external_link", "creator", "license"];
        bytes32[6] memory reps = [bytes32("inline"), "reader", "url", "url-template", "ipfs", "renderer"];
        for (uint256 i; i < fields.length; ++i) {
            uint256 sel = (mask >> (i * 4)) & 0xf;
            if (sel >= 12) continue;
            bytes32 rep = reps[sel % 6];
            bytes memory v = _bytes(seed ^ bytes32(i), n + 1);
            if (fields[i] == "attributes") v = bytes("[1]");
            if (rep == "reader") v = abi.encode(address(reader), SSTORE2.write(v));
            if (rep == "renderer") {
                fr.set(fields[i], sel % 2 == 0 ? "text/html" : "text/uri-list", _bytes(seed, n));
                v = abi.encode(address(fr));
            }
            _f(nft, sel >= 6, fields[i], rep, v);
        }
    }

    function _cmpQuiet(address oldT, address newT, bytes memory d) internal view returns (int256) {
        _gas(oldT, d); _gas(newT, d);
        (uint256 gO,,) = _gas(oldT, d);
        (uint256 gN,,) = _gas(newT, d);
        return int256(gN) - int256(gO);
    }

    function test_GasWorstCase_Survey() public {
        int256 worstT = type(int256).min; int256 worstC = type(int256).min;
        uint256 posT; uint256 posC; uint256 total;
        uint256[4] memory sizes = [uint256(0), 1, 8, 63];
        for (uint256 k; k < 60; ++k) {
            for (uint256 s; s < 4; ++s) {
                (int256 a, int256 b) = _measureCfg(uint256(keccak256(abi.encode(k))), bytes32(k), sizes[s]);
                ++total;
                if (a > 0) ++posT;
                if (b > 0) ++posC;
                if (a > worstT) worstT = a;
                if (b > worstC) worstC = b;
            }
        }
        // the single-field contractURI cases
        for (uint256 s; s < 4; ++s) {
            SeriesCode nft = _token(_noFields());
            _f(nft, false, "name", "inline", _bytes(bytes32(s), sizes[s] + 1));
            int256 b = _cmpQuiet(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft))));
            console2.log("contractURI, only an inline name of length", sizes[s] + 1);
            console2.logInt(b);
            // the audit's counterexample: v13 once cost 265 gas more here (39,602 vs 39,337)
            assertLe(b, 0, "contractURI with only a short inline name costs more on the new renderer");
        }
        console2.log("configs", total);
        console2.log("tokenURI configs where new costs more", posT);
        console2.logInt(worstT);
        console2.log("contractURI configs where new costs more", posC);
        console2.logInt(worstC);
        assertEq(posT, 0, "a tokenURI configuration costs more on the new renderer");
        assertEq(posC, 0, "a contractURI configuration costs more on the new renderer");
    }
}
