// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";
import {
    RendererParityBase,
    ParityFieldRenderer,
    ParityReader,
    ParityRegistry
} from "./RendererParityBase.sol";
import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxMetadataRenderer} from "../src/uri/IAbxMetadataRenderer.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";
import {IAbxOnChainMetadata} from "../src/extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {AbxSalts} from "../script/AbxSalts.sol";

// Checks ported from the independent audit of this renderer generation.

/// @notice "The same reads in the same order": every call (target + calldata) and storage read, in
///         order, for both generations over the full surface. The new generation's identity-precompile
///         copies are dropped and the renderer addresses normalized; the sequences must match exactly.
///         Catches, among others, the stored image's reader being read before `abx_image_type`.
contract RendererReadOrderTest is RendererParityBase {
    ParityReader internal reader;
    ParityRegistry internal registry;

    function setUp() public {
        reader = new ParityReader();
        registry = new ParityRegistry();
        _setUpWorld(address(registry));
    }

    function _norm(address a) internal view returns (address) {
        if (a == newRenderer) return legacyRenderer;
        if (a == newGen) return legacyGen;
        return a;
    }

    function _trace(address target, bytes memory data) internal returns (bytes32[] memory out, uint256 n) {
        vm.startStateDiffRecording();
        (bool ok,) = target.staticcall(data);
        VmSafe.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();
        ok;
        out = new bytes32[](20_000);
        for (uint256 i; i < acc.length; ++i) {
            if (acc[i].account == address(4)) continue; // identity precompile (new generation's memmove)
            if (acc[i].kind == VmSafe.AccountAccessKind.Extcodesize || acc[i].kind == VmSafe.AccountAccessKind.Extcodecopy
                || acc[i].kind == VmSafe.AccountAccessKind.Balance || acc[i].kind == VmSafe.AccountAccessKind.Extcodehash) {
                out[n++] = keccak256(abi.encode("code", acc[i].kind, _norm(acc[i].account)));
                continue;
            }
            out[n++] = keccak256(abi.encode("call", _norm(acc[i].account), acc[i].data));
            for (uint256 j; j < acc[i].storageAccesses.length; ++j) {
                VmSafe.StorageAccess memory s = acc[i].storageAccesses[j];
                out[n++] = keccak256(abi.encode("sload", _norm(s.account), s.slot, s.isWrite));
            }
        }
    }

    function _cmp(address oldT, address newT, bytes memory data, string memory label) internal {
        (bytes32[] memory a, uint256 na) = _trace(oldT, data);
        bytes memory dataN = data;
        (bytes32[] memory b, uint256 nb) = _trace(newT, dataN);
        uint256 m = na < nb ? na : nb;
        for (uint256 i; i < m; ++i) {
            if (a[i] != b[i]) {
                console2.log(label, "first divergence at access", i);
                break;
            }
        }
        console2.log(label, na, nb);
        assertEq(na, nb, string.concat(label, ": access count"));
        for (uint256 i; i < m; ++i) assertEq(a[i], b[i], string.concat(label, ": access order"));
    }

    function test_ReadOrder_FullSurface() public {
        SeriesCode nft = _token(_noFields());
        ParityFieldRenderer fr = new ParityFieldRenderer();
        fr.set("image", "image/svg+xml", bytes("<svg/>"));
        fr.set("youtube_url", "text/plain", bytes("y"));
        vm.startPrank(owner);
        nft.setTokenField(0, "image", "reader", abi.encode(address(reader), SSTORE2.write(bytes("<svg>r</svg>"))));
        nft.setContractField("abx_image_type", "inline", bytes("image/png"));
        nft.setContractField("description", "renderer", abi.encode(address(fr)));
        nft.setContractField("external_url", "ipfs", bytes("ipfs://cid/{id}"));
        nft.setContractField("abx_gateway_ipfs", "inline", bytes("https://gw/"));
        nft.setContractField("youtube_url", "renderer", abi.encode(address(fr)));
        nft.setContractField("attributes", "inline", bytes("[1]"));
        nft.setContractField("creator", "reader", abi.encode(address(reader), SSTORE2.write(bytes("me"))));
        nft.setContractField("license", "url", bytes("https://l"));
        nft.setScriptChunk(0, bytes("draw(); // </SCRIPT>"));
        nft.setScriptChunk(1, bytes("more();"));
        nft.setDependency(0, IAbxDependencies.Resolution.Registry, "a@1");
        nft.setDependency(1, IAbxDependencies.Resolution.Registry, "cdn@1");
        nft.setDependency(2, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(SSTORE2.write(bytes("x</script>")))));
        nft.setDependency(3, IAbxDependencies.Resolution.Registry, "none@1");
        nft.setContractParam("k1", "v1");
        nft.setTokenParam(0, "k2", "v2");
        vm.stopPrank();
        string[] memory ch = new string[](2);
        ch[0] = "H4sI";
        ch[1] = "AAAA";
        registry.setOnChain("a@1", ch);
        registry.setCdn("cdn@1", "https://c/x.js");
        address t = address(nft);
        // generator surfaces
        _pointAnimation(nft, legacyGen);
        _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (t, 0, "animation_url")), "render");
        _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (t, 0)), "document");
        _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.onChainStatus, (t)), "onChainStatus");
        for (uint256 i; i < 4; ++i) _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.dependencyTag, (t, i)), "dependencyTag");
        _cmp(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(registry), "a@1", 1)), "registryScriptChunk");
        // metadata renderer surfaces (each over its own generation's generator)
        bytes memory uri = abi.encodeCall(IAbxMetadataRenderer.tokenURI, (t, 0));
        (bytes32[] memory a, uint256 na) = _trace(legacyRenderer, uri);
        _pointAnimation(nft, newGen);
        (bytes32[] memory b, uint256 nb) = _trace(newRenderer, uri);
        console2.log("tokenURI accesses", na, nb);
        assertEq(na, nb, "tokenURI access count");
        for (uint256 i; i < na; ++i) assertEq(a[i], b[i], "tokenURI access order");
        _cmp(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (t)), "contractURI");
    }
}

/// @notice Parity checks for gaps a mutation run exposed: a `</scrip` ending an inline dependency at
///         every alignment (the escape scan's end bound), and the `registryScriptChunk` getter's
///         padding at indexes past 0.
contract RendererMutantKillersTest is RendererParityBase {
    ParityRegistry internal registry;

    function setUp() public {
        registry = new ParityRegistry();
        _setUpWorld(address(registry));
    }

    /// `</scrip` at the very end of an inline dependency, over every alignment, so the byte just past
    /// the region is whatever stale memory sits there (the `<script>` literal, among others).
    function test_InlineDepEndingInPartialCloseTag_EveryAlignment() public {
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        vm.prank(owner);
        nft.setScriptChunk(0, bytes("draw();"));
        for (uint256 k; k < 96; ++k) {
            bytes memory code = new bytes(k + 7);
            for (uint256 i; i < k; ++i) code[i] = "a";
            bytes memory tail = bytes("</scrip");
            for (uint256 i; i < 7; ++i) code[k + i] = tail[i];
            address ptr = SSTORE2.write(code);
            vm.prank(owner);
            nft.setDependency(0, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(ptr)));
            _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.dependencyTag, (address(nft), 0)), "inline tail tag");
            _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (address(nft), 0)), "inline tail doc");
        }
    }

    /// The `registryScriptChunk` getter at indexes past 0 with short chunks (padding next to the
    /// staged calldata).
    function test_RegistryScriptChunk_ShortChunksAtLaterIndexes() public {
        string[] memory ch = new string[](6);
        ch[0] = ""; ch[1] = "a"; ch[2] = "ab"; ch[3] = "abc"; ch[4] = "abcd"; ch[5] = "abcde";
        registry.setOnChain("r@1", ch);
        for (uint256 i; i < 6; ++i) {
            _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(registry), "r@1", i)), "chunk getter");
        }
    }
}

/// @notice The legacy fixtures ARE the deployed initcode, proven without RPC: the keyless-proxy CREATE2
///         address of the fixture (with each chain's recorded constructor arguments) is the address the
///         previous manifest records. A match is a preimage proof of the exact initcode.
contract RendererFixtureProvenanceTest is Test {
    address constant PROXY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    address constant REG_MAINNET = 0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF;
    address constant REG_SEPOLIA = 0x5Fcc415BCFb164C5F826B5305274749BeB684e9b;

    function _legacy(string memory f) internal view returns (bytes memory) {
        return vm.parseBytes(string.concat("0x", vm.trim(vm.readFile(string.concat("test/legacy/", f)))));
    }

    function _c2(bytes32 salt, bytes memory init) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), PROXY, salt, keccak256(init))))));
    }

    function _gen(address reg, address js, address gz) internal view returns (address) {
        return _c2(
            AbxSalts.GENERATOR,
            abi.encodePacked(_legacy("AbxGenerator.v1.initcode.hex"),
                abi.encode(reg, js, gz, "https://ipfs.io/ipfs/", "https://arweave.net/"))
        );
    }

    function test_RendererFixtureIsDeployedInitcode() public view {
        assertEq(_c2(AbxSalts.RENDERER, _legacy("AbxMetadataRenderer.v12.initcode.hex")),
            0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27);
    }

    function test_GeneratorFixtureIsDeployedInitcode_AllEightChains() public view {
        // sepolia
        assertEq(_gen(REG_SEPOLIA, 0x16998723deD1AedB8987745db52E782d2AF62f7e, 0xEAEc86c34E02684c23236f53f9C95FEBE68DD6B0),
            0x7fcf8118D400FF004fF0772a37c24196D9aA7b17, "sepolia");
        // base sepolia
        assertEq(_gen(address(0), 0x8E13Dc62B2668253337366806449a23a021Bd1A6, 0x5DF349Dc68561a5E61e04f55BF4669a930dE8b92),
            0x05823faC69865F8A6c15c69D1Cb8F10Db87014e2, "base-sepolia");
        // arbitrum + arbitrum sepolia
        assertEq(_gen(address(0), 0x3B5DE3BC8952a4ee2c6c8a593f5185e134942696, 0xfD621D47b26c6674d446d63B883539090e316918),
            0x53818B5d272E24BE03358350fbe67FBEe59cE239, "arbitrum(+sepolia)");
        // base, robinhood, robinhood testnet
        assertEq(_gen(address(0), 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D, 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52),
            0x4F74De4835B51414a4DA83527589aEDc41A26FaE, "base/robinhood");
        // ethereum
        assertEq(_gen(REG_MAINNET, 0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D, 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52),
            0xE55e694e2Ef7d15D2e59d1778b911F27AAAB99f9, "ethereum");
    }
}

/// @notice Old vs new `render` at every gas budget (1-gas steps) around the point where the deployed
///         generator starts answering, on the directory branch, where the two builds cost almost the same.
contract RendererDirectorySweepTest is RendererParityBase {
    function setUp() public {
        _setUpWorld(address(0));
    }

    function _dirToken(bytes32 rep, bytes memory root) internal returns (SeriesCode nft) {
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
        f[0] = IAbxOnChainMetadata.FieldInput("code", rep, root);
        nft = _token(f);
        _pointAnimation(nft, newGen);
    }

    function _call(address t, bytes memory d, uint256 g) internal view returns (bool ok, bytes32 h) {
        assembly {
            ok := staticcall(g, t, add(d, 0x20), mload(d), 0, 0)
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    function _sweep(SeriesCode nft, string memory label) internal view returns (uint256 bad) {
        bytes memory call_ = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        (, bytes32 full) = _call(legacyGen, call_, gasleft() - 100_000);
        (, bytes32 fullN) = _call(newGen, call_, gasleft() - 100_000); // warm the new generator too
        require(fullN == full, "full answers differ");
        bytes32 failed = keccak256(abi.encode("text/html", bytes("<!-- abx:render-failed -->")));
        // lowest budget at which the deployed generator returns its answer (bisection)
        uint256 lo = 0;
        uint256 hi = 30_000_000;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            (bool ok, bytes32 h) = _call(legacyGen, call_, mid);
            if (ok && h == full) hi = mid; else lo = mid;
        }
        uint256 firstBad;
        for (uint256 g = hi; g < hi + 4_000; ++g) {
            (bool okL, bytes32 hL) = _call(legacyGen, call_, g);
            (bool okN, bytes32 hN) = _call(newGen, call_, g);
            if (okL && hL == full && !(okN && hN == full)) {
                if (bad == 0) firstBad = g;
                ++bad;
                if (bad == 1) {
                    console2.log(label);
                    console2.log("  budget", g);
                    console2.log("  old ok/full", okL, hL == full);
                    console2.log("  new ok, full, render-failed marker", okN, hN == full, hN == failed);
                }
            }
        }
        console2.log(string.concat(label, ": deployed generator answers from budget"), hi);
        console2.log(string.concat(label, ": budgets where old answered and new did not"), bad);
    }

    function test_DirectoryUrl_OldAnswersNewDoesNot() public {
        uint256 bad = _sweep(_dirToken("ipfs", bytes("bafyroot")), "directory url");
        assertEq(bad, 0, "new generator degrades where the deployed one returned the URL");
    }

    function test_DirectoryUnserveable_OldAnswersNewDoesNot() public {
        uint256 bad = _sweep(_dirToken("inline", bytes("bafyroot")), "directory unserveable (unresolved-code marker)");
        assertEq(bad, 0, "new generator degrades where the deployed one returned abx:unresolved code");
    }
}
