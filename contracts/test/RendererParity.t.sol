// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {SSTORE2} from "solady/utils/SSTORE2.sol";
import {LibString} from "solady/utils/LibString.sol";

import {RendererParityBase, RawMock} from "./RendererParityBase.sol";
import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxFieldRenderer} from "../src/uri/IAbxFieldRenderer.sol";
import {IAbxMetadataRenderer} from "../src/uri/IAbxMetadataRenderer.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";
import {IAbxOnChainScript} from "../src/extensions/onchain-script/IAbxOnChainScript.sol";
import {IAbxOnChainMetadata} from "../src/extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {IAbxOnChainReader} from "../src/extensions/onchain-metadata/IAbxOnChainReader.sol";
import {IAbxParams} from "../src/extensions/params/IAbxParams.sol";
import {IAbxAugmentHook} from "../src/extensions/configurable-params/IAbxParamHooks.sol";
import {IAbxConfigurableParams} from
    "../src/extensions/configurable-params/IAbxConfigurableParams.sol";
import {IDependencyRegistryV0} from "../src/interfaces/IDependencyRegistryV0.sol";

/// @dev A storage-backed registry: CDN entries, on-chain chunk lists, and a kill switch.
contract ParityRegistry {
    struct Entry {
        bool exists;
        bool availableOnChain;
        string preferredCDN;
        string[] chunks;
        uint24 countOverride;
        bool overrideCount;
    }

    mapping(bytes32 => Entry) internal entries;
    bool public dead;

    function setDead(bool v) external {
        dead = v;
    }

    function setCdn(bytes32 ref, string calldata url) external {
        entries[ref].exists = true;
        entries[ref].preferredCDN = url;
    }

    function setOnChain(bytes32 ref, string[] calldata chunks) external {
        Entry storage e = entries[ref];
        e.exists = true;
        e.availableOnChain = true;
        delete e.chunks;
        for (uint256 i; i < chunks.length; ++i) {
            e.chunks.push(chunks[i]);
        }
    }

    function setCount(bytes32 ref, uint24 n) external {
        entries[ref].overrideCount = true;
        entries[ref].countOverride = n;
    }

    function getDependencyDetails(bytes32 ref)
        external
        view
        returns (string memory, string memory, string memory, uint24, string memory, uint24, string memory, bool, uint24)
    {
        require(!dead, "registry dead");
        Entry storage e = entries[ref];
        uint24 n = e.overrideCount ? e.countOverride : uint24(e.chunks.length);
        return (e.exists ? "x" : "", "", e.preferredCDN, 0, "", 0, "", e.availableOnChain, n);
    }

    function getDependencyScript(bytes32 ref, uint256 index) external view returns (string memory) {
        require(!dead, "registry dead");
        return entries[ref].chunks[index];
    }
}

/// @dev An augment hook returning a fixed list (reserved keys and JSON metacharacters included).
contract ParityAugmentHook is IAbxAugmentHook {
    bytes32[] internal keys;
    string[] internal values;

    function push(bytes32 key, string calldata value) external {
        keys.push(key);
        values.push(value);
    }

    function augmentTokenParams(address, uint256) external view returns (AugmentedParam[] memory out) {
        out = new AugmentedParam[](keys.length);
        for (uint256 i; i < keys.length; ++i) {
            out[i] = AugmentedParam({key: keys[i], value: values[i]});
        }
    }
}

/// @dev A field renderer with a fixed answer per field.
contract ParityFieldRenderer is IAbxFieldRenderer {
    mapping(bytes32 => string) internal types;
    mapping(bytes32 => bytes) internal datas;

    function set(bytes32 field, string calldata contentType, bytes calldata data) external {
        types[field] = contentType;
        datas[field] = data;
    }

    function render(address, uint256, bytes32 field) external view returns (string memory, bytes memory) {
        return (types[field], datas[field]);
    }
}

/// @dev An `IAbxOnChainReader` over SSTORE2.
contract ParityReader is IAbxOnChainReader {
    function read(address pointer) external view returns (bytes memory) {
        return SSTORE2.read(pointer);
    }
}

/// @notice Differential tests: the currently deployed renderer generation (from its exact creation
///         bytecode) against this build's, side by side over every branch — the RAW return data of
///         every call compared byte for byte, including ABI padding and revert data.
contract RendererParityTest is RendererParityBase {
    bytes32 internal constant DEP_A = "alpha@1.0.0";
    bytes32 internal constant DEP_B = "beta@2.0.0";
    bytes32 internal constant DEP_CDN = "cdnlib@3.0.0";
    bytes32 internal constant DEP_NONE = "missing@0.0.1";

    ParityRegistry internal registry;
    ParityRegistry internal collectionRegistry;
    ParityReader internal reader;

    function setUp() public {
        registry = new ParityRegistry();
        collectionRegistry = new ParityRegistry();
        reader = new ParityReader();
        _setUpWorld(address(registry));
    }

    // ── comparison helpers ──────────────────────────────────────────────────--

    /// @dev Every generator read, both generations.
    function _genParity(address token, uint256 tokenId, string memory label) internal view {
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (token, tokenId, "animation_url")), string.concat(label, " render"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (token, tokenId, "animation")), string.concat(label, " render(animation)"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.render, (token, tokenId, "image")), string.concat(label, " render(image)"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.document, (token, tokenId)), string.concat(label, " document"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.tokenDataJson, (token, tokenId)), string.concat(label, " tokenDataJson"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.augmentedEntries, (token, tokenId)), string.concat(label, " augmentedEntries"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.onChainStatus, (token)), string.concat(label, " onChainStatus"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.codeLocator, (token)), string.concat(label, " codeLocator"));
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.paramKeysOf, (token, tokenId)), string.concat(label, " paramKeysOf"));
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeCall(IAbxDependencies.dependencyCount, ()));
        uint256 n = ok && ret.length == 32 ? abi.decode(ret, (uint256)) : 0;
        if (n > 6) n = 6;
        for (uint256 i; i <= n; ++i) {
            _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.dependencyTag, (token, i)), string.concat(label, " dependencyTag ", vm.toString(i)));
        }
    }

    /// @dev The reads that build a document, under one fixed gas budget each — for callees that burn
    ///      every unit of gas they are given, where the budget is part of the input.
    function _genParityBounded(address token, uint256 tokenId, string memory label) internal view {
        bytes[3] memory calls = [
            abi.encodeCall(AbxGenerator.render, (token, tokenId, "animation_url")),
            abi.encodeCall(AbxGenerator.document, (token, tokenId)),
            abi.encodeCall(AbxGenerator.dependencyTag, (token, 0))
        ];
        for (uint256 i; i < calls.length; ++i) {
            (bool okL, bytes memory retL) = legacyGen.staticcall{gas: 30_000_000}(calls[i]);
            (bool okN, bytes memory retN) = newGen.staticcall{gas: 30_000_000}(calls[i]);
            assertEq(okN, okL, string.concat(label, ": success differs"));
            assertEq(keccak256(retN), keccak256(retL), string.concat(label, ": bytes differ"));
        }
    }

    /// @dev tokenURI + contractURI, both renderer generations. With `gen`, the collection's
    ///      `animation_url` is re-pointed at each generator generation in turn and all four pairings
    ///      must agree — the new renderer over the old generator, the old renderer over the new.
    function _mrParity(SeriesCode nft, uint256 tokenId, bool gen, string memory label) internal {
        bytes memory call_ = abi.encodeCall(IAbxMetadataRenderer.tokenURI, (address(nft), tokenId));
        if (!gen) {
            _same(legacyRenderer, newRenderer, call_, string.concat(label, " tokenURI"));
        } else {
            _pointAnimation(nft, legacyGen);
            (bool okLL, bytes memory retLL) = legacyRenderer.staticcall(call_);
            (bool okNL, bytes memory retNL) = newRenderer.staticcall(call_);
            _pointAnimation(nft, newGen);
            (bool okLN, bytes memory retLN) = legacyRenderer.staticcall(call_);
            (bool okNN, bytes memory retNN) = newRenderer.staticcall(call_);
            assertTrue(okLL == okNN && okLL == okNL && okLL == okLN, string.concat(label, " tokenURI success"));
            assertEq(keccak256(retNN), keccak256(retLL), string.concat(label, " tokenURI new/new vs old/old"));
            assertEq(keccak256(retNL), keccak256(retLL), string.concat(label, " tokenURI new renderer/old generator"));
            assertEq(keccak256(retLN), keccak256(retLL), string.concat(label, " tokenURI old renderer/new generator"));
        }
        _same(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft))), string.concat(label, " contractURI"));
    }

    function _bothGenerators(SeriesCode nft, uint256 tokenId, string memory label) internal {
        _genParity(address(nft), tokenId, label);
        _mrParity(nft, tokenId, true, label);
    }

    function _code(SeriesCode nft, bytes memory chunk0, bytes memory chunk1) internal {
        vm.startPrank(owner);
        nft.setScriptChunk(0, chunk0);
        if (chunk1.length != 0) nft.setScriptChunk(1, chunk1);
        vm.stopPrank();
    }

    function _templateToken() internal returns (SeriesCode nft) {
        nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        _code(nft, bytes("let s=abx.tokenData.seed;"), bytes("draw(s);"));
    }

    function _chunks(string memory a, string memory b) internal pure returns (string[] memory c) {
        c = new string[](2);
        c[0] = a;
        c[1] = b;
    }

    function _dep(SeriesCode nft, uint256 i, IAbxDependencies.Resolution r, bytes32 ref) internal {
        vm.prank(owner);
        nft.setDependency(i, r, ref);
    }

    // ── generator: branches ─────────────────────────────────────────────────--

    function test_Parity_NoCode() public {
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        _bothGenerators(nft, 0, "no code");
    }

    function test_Parity_TemplateNoDeps() public {
        SeriesCode nft = _templateToken();
        _bothGenerators(nft, 0, "template, no deps");
        _bothGenerators(nft, 7, "template, unminted id");
    }

    function test_Parity_TemplateSingleAndEmptyChunks() public {
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        _code(nft, bytes("x"), "");
        _bothGenerators(nft, 0, "one-byte script");
        vm.startPrank(owner);
        nft.setScriptChunk(1, bytes("\n\n"));
        nft.setScriptChunk(2, bytes("y"));
        vm.stopPrank();
        _bothGenerators(nft, 0, "newline chunks");
    }

    function test_Parity_ScriptCloseTagEscapes() public {
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        string[9] memory scripts = [
            "a</script>b",
            "</script",
            "</SCRIPT>x</ScRiPt>y</scripT",
            "</scrip",
            "x</",
            "<</script></script></script>",
            "</ script></script\n</scripts",
            "</sCript></Script></scrIpt></SCRIPt>",
            "no tags at all, just < and / and </b>"
        ];
        for (uint256 i; i < scripts.length; ++i) {
            vm.prank(owner);
            nft.setScriptChunk(0, bytes(scripts[i]));
            _genParity(address(nft), 0, scripts[i]);
        }
        // a hit straddling the chunk join, and a window boundary
        vm.startPrank(owner);
        nft.setScriptChunk(0, bytes(string.concat(_repeat("a", 29), "</scr")));
        nft.setScriptChunk(1, bytes("ipt>"));
        vm.stopPrank();
        _bothGenerators(nft, 0, "split tag");
        vm.prank(owner);
        nft.setScriptChunk(0, bytes(string.concat(_repeat("b", 31), "</script>", _repeat("c", 23), "</script")));
        _bothGenerators(nft, 0, "window edges");
    }

    function test_Parity_GzipDepsAndBootstrapPlacement() public {
        SeriesCode nft = _templateToken();
        collectionRegistry.setOnChain(DEP_A, _chunks("H4sIAAAA", "AAAAAA=="));
        collectionRegistry.setOnChain(DEP_B, _chunks("Zm9vYmFy", ""));
        collectionRegistry.setCdn(DEP_CDN, "https://cdn.example/lib.js");
        vm.prank(owner);
        nft.setDependencyRegistry(address(collectionRegistry));

        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _bothGenerators(nft, 0, "one gzip dep");

        _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_CDN);
        _dep(nft, 2, IAbxDependencies.Resolution.Registry, DEP_NONE);
        _bothGenerators(nft, 0, "gzip then cdn then unresolved (bootstrap shifts the tail)");

        _dep(nft, 3, IAbxDependencies.Resolution.Registry, DEP_B);
        _bothGenerators(nft, 0, "two gzip deps, bootstrap after the last");

        address inlinePtr = SSTORE2.write(bytes("window.inlined=1;</script><b>"));
        _dep(nft, 4, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(inlinePtr)));
        _bothGenerators(nft, 0, "inline after the last gzip");
    }

    function test_Parity_DefaultRegistry() public {
        SeriesCode nft = _templateToken();
        registry.setOnChain(DEP_A, _chunks("QUJD", "REVG"));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _bothGenerators(nft, 0, "default registry");
        registry.setDead(true);
        _bothGenerators(nft, 0, "default registry dead");
    }

    function test_Parity_CdnAndUnresolvedMarkers() public {
        SeriesCode nft = _templateToken();
        vm.prank(owner);
        nft.setDependencyRegistry(address(collectionRegistry));
        collectionRegistry.setCdn(DEP_CDN, "https://cdn.example/lib.js?a=1&b=2");
        collectionRegistry.setCdn(DEP_A, "https://evil.example/x.js\"><script>alert(1)</script>");
        collectionRegistry.setCdn(DEP_B, "");
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_CDN);
        _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_A);
        _dep(nft, 2, IAbxDependencies.Resolution.Registry, DEP_B);
        _dep(nft, 3, IAbxDependencies.Resolution.Registry, "a-->b<c>@1");
        _bothGenerators(nft, 0, "cdn + unsafe cdn + empty cdn + hostile ref");
    }

    function test_Parity_InlineDeps() public {
        SeriesCode nft = _templateToken();
        address a = SSTORE2.write(bytes("const A=1;"));
        address b = SSTORE2.write(bytes("x</SCRIPT>y</script"));
        address empty = SSTORE2.write("");
        _dep(nft, 0, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(a)));
        _dep(nft, 1, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(b)));
        _dep(nft, 2, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(empty)));
        _dep(nft, 3, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(makeAddr("eoa"))));
        _bothGenerators(nft, 0, "inline deps (+ empty pointer + no-code pointer)");
    }

    function test_Parity_RegistryCountBoundsAndChunkFailures() public {
        SeriesCode nft = _templateToken();
        vm.prank(owner);
        nft.setDependencyRegistry(address(collectionRegistry));
        collectionRegistry.setOnChain(DEP_A, _chunks("QQ==", "Qg=="));
        collectionRegistry.setCount(DEP_A, 3); // one chunk past the list → the read reverts
        collectionRegistry.setOnChain(DEP_B, _chunks("QQ==", "Qg=="));
        collectionRegistry.setCount(DEP_B, 5000); // past MAX_SCRIPT_CHUNKS
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_B);
        _bothGenerators(nft, 0, "chunk read fails midway + count past the bound");
    }

    function test_Parity_DirectoryBranch() public {
        bytes32[4] memory reps = [bytes32("ipfs"), bytes32("arweave"), bytes32("url"), bytes32("inline")];
        string[6] memory roots = [
            "bafyroot",
            "ipfs://bafyroot/",
            "ar://txid",
            "https://host.example/dir/",
            "https://host.example/entry.html",
            "rel/path"
        ];
        for (uint256 r; r < reps.length; ++r) {
            for (uint256 i; i < roots.length; ++i) {
                IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
                f[0] = IAbxOnChainMetadata.FieldInput("code", reps[r], bytes(roots[i]));
                SeriesCode nft = _token(f);
                _pointAnimation(nft, newGen);
                _bothGenerators(nft, 0, string.concat("directory ", roots[i]));
            }
        }
    }

    function test_Parity_DirectoryGatewaysAndBudget() public {
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](3);
        f[0] = IAbxOnChainMetadata.FieldInput("code", "ipfs", bytes("bafyroot"));
        f[1] = IAbxOnChainMetadata.FieldInput("abx_gateway_ipfs", "inline", bytes("https://gw.example/ipfs/"));
        f[2] = IAbxOnChainMetadata.FieldInput("abx_gateway_arweave", "url", bytes("https://ignored/"));
        SeriesCode nft = _token(f);
        _pointAnimation(nft, newGen);
        _bothGenerators(nft, 0, "directory gateway override");
        // a param surface big enough to push the URL past the 8KB budget
        vm.startPrank(owner);
        for (uint256 i; i < 40; ++i) {
            nft.setContractParamData(bytes32(bytes(string.concat("k", vm.toString(i)))), bytes(_repeat("v", 200)));
        }
        vm.stopPrank();
        _bothGenerators(nft, 0, "directory over budget");
    }

    function test_Parity_TemplateWinsOverDirectory() public {
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
        f[0] = IAbxOnChainMetadata.FieldInput("code", "ipfs", bytes("bafyroot"));
        SeriesCode nft = _token(f);
        _pointAnimation(nft, newGen);
        _code(nft, bytes("draw();"), "");
        _bothGenerators(nft, 0, "template wins");
    }

    // ── generator: tokenData ────────────────────────────────────────────────--

    function test_Parity_ParamsEverySchema() public {
        SeriesCode nft = _templateToken();
        string[] memory opts = new string[](3);
        opts[0] = "circle";
        opts[1] = "sq\"uare";
        opts[2] = "tri<angle>";
        vm.startPrank(owner);
        _schema(nft, "b", IAbxConfigurableParams.ParamType.Bool, new string[](0));
        _schema(nft, "hex", IAbxConfigurableParams.ParamType.HexColor, new string[](0));
        _schema(nft, "int", IAbxConfigurableParams.ParamType.Int256Range, new string[](0));
        _schema(nft, "dec", IAbxConfigurableParams.ParamType.DecimalRange, new string[](0));
        _schema(nft, "sel", IAbxConfigurableParams.ParamType.Select, opts);
        _schema(nft, "sel2", IAbxConfigurableParams.ParamType.Select, opts);
        _schema(nft, "str", IAbxConfigurableParams.ParamType.String, new string[](0));
        _schema(nft, "byt", IAbxConfigurableParams.ParamType.Bytes, new string[](0));
        _schema(nft, "ts", IAbxConfigurableParams.ParamType.Timestamp, new string[](0));
        nft.configureTokenParam(0, "b", bytes32(uint256(1)));
        nft.configureTokenParam(0, "hex", bytes32(uint256(0xabcdef)));
        nft.configureTokenParam(0, "int", bytes32(uint256(1000)));
        nft.configureTokenParam(0, "dec", bytes32(uint256(15e9)));
        nft.configureTokenParam(0, "sel", bytes32(uint256(2)));
        nft.configureTokenParam(0, "sel2", bytes32(uint256(1)));
        nft.configureTokenParamData(0, "str", bytes("He said \"hi\" </script> \\ ok"));
        nft.configureTokenParamData(0, "byt", hex"00ff10203040");
        nft.configureTokenParam(0, "ts", bytes32(uint256(1_700_000_000)));
        nft.setContractParam("zz-free", bytes32("plain text"));
        nft.setContractParam("aa-bin", bytes32(uint256(0x01)));
        nft.setContractParamData("blob", bytes("raw blob"));
        vm.stopPrank();
        _bothGenerators(nft, 0, "every schema + schema-less");
    }

    function test_Parity_AugmentHook() public {
        SeriesCode nft = _templateToken();
        ParityAugmentHook hook = new ParityAugmentHook();
        hook.push("aug", "v\"1</script>");
        hook.push("seed", "forged");
        hook.push("tokenId\x00junk", "forged");
        hook.push("zeta", "last");
        vm.prank(owner);
        nft.setParamHooks(address(0), address(hook), address(0));
        vm.prank(owner);
        nft.setContractParam("mid", bytes32("m"));
        _bothGenerators(nft, 0, "augment hook");
    }

    function test_Parity_RevertingAugmentHook() public {
        SeriesCode nft = _templateToken();
        RawMock hook = new RawMock(address(0));
        hook.answerOtherwise(1, bytes("nope"));
        vm.prank(owner);
        nft.setParamHooks(address(0), address(hook), address(0));
        _bothGenerators(nft, 0, "reverting augment hook");
        hook.answerOtherwise(0, hex"0000000000000000000000000000000000000000000000000000000000000020");
        _bothGenerators(nft, 0, "malformed augment hook");
    }

    // ── generator: hostile tokens and registries (raw answers) ──────────────--

    /// @dev A template token whose individual reads can be replaced with raw answers.
    function _overrideToken() internal returns (SeriesCode nft, RawMock t) {
        nft = _templateToken();
        t = new RawMock(address(nft));
    }

    function test_Parity_HostileScriptReads() public {
        (, RawMock t) = _overrideToken();
        bytes memory sc0 = abi.encodeCall(IAbxOnChainScript.scriptChunk, (0));
        bytes[] memory answers = _malformedDynamic(bytes("draw()"));
        for (uint256 i; i < answers.length; ++i) {
            t.answer(sc0, 0, answers[i]);
            _genParity(address(t), 0, string.concat("scriptChunk shape ", vm.toString(i)));
        }
        t.answer(sc0, 1, bytes("custom revert"));
        _genParity(address(t), 0, "scriptChunk reverts");
        t.answer(sc0, 2, "");
        _genParityBounded(address(t), 0, "scriptChunk burns gas");
        t.clear(sc0);
        t.answer(abi.encodeCall(IAbxOnChainScript.scriptChunkCount, ()), 0, abi.encode(uint256(1) << 200));
        _genParity(address(t), 0, "absurd chunk count");
        t.answer(abi.encodeCall(IAbxOnChainScript.scriptChunkCount, ()), 0, abi.encodePacked(uint256(2), uint256(0)));
        _genParity(address(t), 0, "count with trailing word");
    }

    function test_Parity_HostileDependencyReads() public {
        (SeriesCode nft, RawMock t) = _overrideToken();
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        registry.setOnChain(DEP_A, _chunks("QQ==", "Qg=="));
        bytes memory byIndex = abi.encodeCall(IAbxDependencies.dependencyByIndex, (0));
        t.answer(byIndex, 0, abi.encode(uint256(2), DEP_A)); // not a Resolution
        _genParity(address(t), 0, "invalid enum");
        t.answer(byIndex, 0, abi.encode(uint256(1), bytes32(0)));
        _genParity(address(t), 0, "OnChain zero pointer");
        t.answer(byIndex, 1, "");
        _genParity(address(t), 0, "dependencyByIndex reverts");
        t.clear(byIndex);
        t.answer(abi.encodeCall(IAbxDependencies.dependencyCount, ()), 0, abi.encode(type(uint256).max));
        _genParity(address(t), 0, "absurd dependency count");
        t.answer(abi.encodeCall(IAbxDependencies.dependencyCount, ()), 0, abi.encode(uint256(1)));
        t.answer(abi.encodeCall(IAbxDependencies.dependencyRegistry, ()), 0, abi.encode(uint256(1) << 170));
        _genParity(address(t), 0, "dirty registry pointer");
    }

    function test_Parity_HostileRegistry() public {
        SeriesCode nft = _templateToken();
        RawMock reg = new RawMock(address(0));
        vm.prank(owner);
        nft.setDependencyRegistry(address(reg));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_CDN);
        reg.answer(
            abi.encodeCall(IDependencyRegistryV0.getDependencyDetails, (DEP_A)),
            0,
            abi.encode("x", "", "", uint24(0), "", uint24(0), "", true, uint24(2))
        );
        reg.answer(
            abi.encodeCall(IDependencyRegistryV0.getDependencyDetails, (DEP_CDN)),
            0,
            abi.encode("x", "", "https://cdn/x.js", uint24(0), "", uint24(0), "", false, uint24(0))
        );
        reg.answer(abi.encodeCall(IDependencyRegistryV0.getDependencyScript, (DEP_A, 1)), 0, abi.encode("Qg=="));
        bytes memory chunk0 = abi.encodeCall(IDependencyRegistryV0.getDependencyScript, (DEP_A, 0));
        bytes[] memory answers = _malformedDynamic(bytes("QUJD"));
        for (uint256 i; i < answers.length; ++i) {
            reg.answer(chunk0, 0, answers[i]);
            _genParity(address(nft), 0, string.concat("chunk shape ", vm.toString(i)));
            _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(reg), DEP_A, 0)), string.concat("registryScriptChunk shape ", vm.toString(i)));
        }
        reg.answer(chunk0, 1, bytes("registry says no"));
        _genParity(address(nft), 0, "chunk reverts");
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(reg), DEP_A, 0)), "registryScriptChunk revert bubbles");
        reg.answer(chunk0, 2, "");
        _genParityBounded(address(nft), 0, "chunk burns gas");
        // details that the decoder refuses: a dirty uint24, a non-bool
        reg.answer(
            abi.encodeCall(IDependencyRegistryV0.getDependencyDetails, (DEP_A)),
            0,
            abi.encode("x", "", "", uint24(0), "", uint24(0), "", true, uint256(1) << 30)
        );
        _genParity(address(nft), 0, "dirty scriptCount");
        reg.answer(
            abi.encodeCall(IDependencyRegistryV0.getDependencyDetails, (DEP_A)),
            0,
            abi.encode("x", "", "", uint24(0), "", uint24(0), "", uint256(2), uint24(2))
        );
        _genParity(address(nft), 0, "non-bool availableOnChain");
    }

    function test_Parity_RegistryWithNoCode() public {
        SeriesCode nft = _templateToken();
        vm.prank(owner);
        nft.setDependencyRegistry(makeAddr("no code"));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _bothGenerators(nft, 0, "registry without code");
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (makeAddr("no code"), DEP_A, 0)), "registryScriptChunk on an EOA");
    }

    function test_Parity_NonAbxTargets() public {
        _genParity(address(0), 0, "zero address");
        _genParity(makeAddr("eoa"), 0, "eoa");
        _genParity(address(reader), 0, "unrelated contract");
        RawMock junk = new RawMock(address(0));
        junk.answerOtherwise(0, abi.encode(uint256(1)));
        _genParity(address(junk), 0, "answers 1 to everything");
        junk.answerOtherwise(1, "");
        _genParity(address(junk), 0, "reverts on everything");
    }

    // ── metadata renderer: fields ───────────────────────────────────────────--

    function _field(SeriesCode nft, bool tokenScope, bytes32 field, bytes32 rep, bytes memory value) internal {
        vm.prank(owner);
        if (tokenScope) nft.setTokenField(0, field, rep, value);
        else nft.setContractField(field, rep, value);
    }

    function _metadataToken() internal returns (SeriesCode nft) {
        nft = _token(_noFields());
    }

    function test_Parity_NameAndImageFallbacks() public {
        SeriesCode nft = _metadataToken();
        _mrParity(nft, 0, false, "all fallbacks");
        _mrParity(nft, 123456789, false, "fallback, other id");
    }

    function test_Parity_ImageRepresentations() public {
        address svg = SSTORE2.write(bytes("<svg xmlns='http://www.w3.org/2000/svg'><circle r='5'/></svg>"));
        ParityFieldRenderer fr = new ParityFieldRenderer();
        fr.set("image", "image/svg+xml", bytes("<svg/>"));
        bytes32[11] memory reps = [
            bytes32("inline"), "reader", "url", "url-template", "ipfs", "arweave", "renderer", "keccak256", "inline-gzip", "", bytes32(hex"ff00ee")
        ];
        bytes[11] memory vals = [
            bytes("<svg>\"inline\"</svg>"),
            abi.encode(address(reader), svg),
            bytes("https://img.example/x.png?a=\"q\""),
            bytes("https://img.example/{id}/{id}.png"),
            bytes("ipfs://bafy/{id}.png"),
            bytes("ar://tx/{id}"),
            abi.encode(address(fr)),
            bytes("deadbeef"),
            bytes("gz"),
            bytes("v"),
            bytes("v")
        ];
        for (uint256 scope; scope < 2; ++scope) {
            for (uint256 i; i < reps.length; ++i) {
                SeriesCode nft = _metadataToken();
                _field(nft, scope == 0, "image", reps[i], vals[i]);
                _mrParity(nft, 0, false, string.concat("image rep ", vm.toString(i)));
            }
        }
    }

    function test_Parity_ImageTypes() public {
        string[10] memory types = [
            "image/png", "image/jpeg", "image/svg+xml", "image/webp", "image/x-icon.v1",
            "image/", "image/PNG", "text/html", "image/png,<x>", "image/png;base64"
        ];
        for (uint256 i; i < types.length; ++i) {
            SeriesCode nft = _metadataToken();
            _field(nft, false, "image", "inline", hex"89504e470d0a1a0a00");
            _field(nft, i % 2 == 0, "abx_image_type", "inline", bytes(types[i]));
            _mrParity(nft, 0, false, types[i]);
        }
        SeriesCode t2 = _metadataToken();
        _field(t2, false, "image", "inline", hex"ffd8ff");
        _field(t2, false, "abx_image_type", "url", bytes("image/jpeg"));
        _mrParity(t2, 0, false, "image type not inline");
    }

    function test_Parity_GatewayProjection() public {
        SeriesCode nft = _metadataToken();
        _field(nft, false, "image", "ipfs", bytes("bafy/{id}.png"));
        _field(nft, false, "animation_url", "arweave", bytes("ar://tx"));
        _field(nft, false, "external_url", "ipfs", bytes("ipfs://"));
        _field(nft, false, "banner_image", "ipfs", bytes("https://already.example/b.png"));
        _field(nft, false, "featured_image", "arweave", bytes("ftx"));
        _mrParity(nft, 3, false, "floors");
        _field(nft, false, "abx_gateway_ipfs", "inline", bytes("https://gw.example/ipfs/"));
        _field(nft, false, "abx_gateway_arweave", "inline", bytes("https://ar.example/"));
        _mrParity(nft, 3, false, "collection gateways");
    }

    function test_Parity_TextFieldsEveryRepresentation() public {
        address stored = SSTORE2.write(bytes("stored \"text\"\n\t\\ with \x01 control"));
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes32[5] memory fields = [bytes32("description"), "external_url", "animation_url", "background_color", "youtube_url"];
        for (uint256 i; i < fields.length; ++i) {
            fr.set(fields[i], i % 2 == 0 ? "text/plain" : "text/uri-list", bytes(string.concat("computed ", vm.toString(i), " \"q\"")));
        }
        bytes32[9] memory reps = [bytes32("inline"), "reader", "url", "url-template", "ipfs", "arweave", "renderer", "sha256", bytes32("\"},{\"x")];
        for (uint256 r; r < reps.length; ++r) {
            SeriesCode nft = _metadataToken();
            for (uint256 i; i < fields.length; ++i) {
                bytes memory v;
                if (reps[r] == "reader") v = abi.encode(address(reader), stored);
                else if (reps[r] == "renderer") v = abi.encode(address(fr));
                else v = bytes(string.concat("v", vm.toString(i), "/{id}\"<>\\\x7f\xc3\xa9"));
                _field(nft, (r + i) % 2 == 0, fields[i], reps[r], v);
                _field(nft, false, bytes32(bytes(string.concat("x", vm.toString(i)))), "inline", bytes("ignored"));
            }
            _mrParity(nft, 42, false, string.concat("text rep ", vm.toString(r)));
        }
    }

    function test_Parity_AttributesAndName() public {
        ParityFieldRenderer fr = new ParityFieldRenderer();
        fr.set("attributes", "application/json", bytes("[{\"trait_type\":\"a\",\"value\":1}]"));
        fr.set("name", "text/plain", bytes("Computed \"Name\""));
        SeriesCode nft = _metadataToken();
        _field(nft, false, "attributes", "inline", bytes("[{\"trait_type\":\"x\",\"value\":\"y\"}]"));
        _field(nft, true, "name", "inline", bytes("Token \"Zero\""));
        _mrParity(nft, 0, false, "inline attributes + inline name");
        _field(nft, true, "attributes", "renderer", abi.encode(address(fr)));
        _field(nft, true, "name", "renderer", abi.encode(address(fr)));
        _mrParity(nft, 0, false, "computed attributes + computed name");
        fr.set("attributes", "application/json", "");
        _mrParity(nft, 0, false, "empty computed attributes");
        _field(nft, true, "attributes", "url", bytes("https://x"));
        _field(nft, true, "name", "url", bytes("https://n"));
        _mrParity(nft, 0, false, "unrenderable attributes + name");
        address stored = SSTORE2.write(bytes("Reader Name"));
        _field(nft, true, "name", "reader", abi.encode(address(reader), stored));
        _mrParity(nft, 0, false, "reader name");
    }

    function test_Parity_ContractUriPaths() public {
        address stored = SSTORE2.write(bytes("stored \"collection\" text"));
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes32[8] memory fields = [bytes32("description"), "external_link", "creator", "display_notes", "creator_links", "license", "banner_image", "featured_image"];
        for (uint256 i; i < fields.length; ++i) {
            fr.set(fields[i], "text/plain", bytes(string.concat("c\"", vm.toString(i))));
        }
        bytes32[8] memory reps = [bytes32("inline"), "reader", "url", "url-template", "ipfs", "arweave", "renderer", "keccak256"];
        for (uint256 r; r < reps.length; ++r) {
            SeriesCode nft = _metadataToken();
            for (uint256 i; i < fields.length; ++i) {
                bytes memory v;
                if (reps[r] == "reader") v = abi.encode(address(reader), stored);
                else if (reps[r] == "renderer") v = abi.encode(address(fr));
                else v = bytes(string.concat("cv", vm.toString(i), "\"\n"));
                _field(nft, false, fields[i], reps[r], v);
            }
            if (r % 2 == 0) _field(nft, false, "name", r == 0 ? bytes32("inline") : bytes32("reader"), r == 0 ? bytes("Coll \"N\"") : abi.encode(address(reader), stored));
            _mrParity(nft, 0, false, string.concat("contract rep ", vm.toString(r)));
        }
    }

    function test_Parity_InlineAnimationDocument() public {
        SeriesCode nft = _metadataToken();
        _field(nft, false, "animation_url", "inline", bytes("<html><body>\"hi\"</body></html>"));
        _mrParity(nft, 0, false, "inline html");
        address stored = SSTORE2.write(bytes(LibString.repeat("<p>", 3000)));
        _field(nft, true, "animation_url", "reader", abi.encode(address(reader), stored));
        _mrParity(nft, 0, false, "reader html");
    }

    // ── metadata renderer: the generator end to end ─────────────────────────--

    function test_Parity_TokenUriOverGenerator_Template() public {
        SeriesCode nft = _templateToken();
        registry.setOnChain(DEP_A, _chunks(_repeat("A", 5000), _repeat("B", 3001)));
        registry.setCdn(DEP_CDN, "https://cdn.example/l.js");
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_CDN);
        _field(nft, false, "description", "inline", bytes("A \"code\" project"));
        _field(nft, false, "attributes", "inline", bytes("[]"));
        _field(nft, true, "image", "url", bytes("https://img/0.png"));
        _field(nft, false, "background_color", "inline", bytes("000000"));
        _bothGenerators(nft, 0, "template over generator");
    }

    function test_Parity_TokenUriOverGenerator_Directory() public {
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
        f[0] = IAbxOnChainMetadata.FieldInput("code", "ipfs", bytes("bafyroot"));
        SeriesCode nft = _token(f);
        _pointAnimation(nft, newGen);
        _bothGenerators(nft, 0, "directory over generator (text/uri-list)");
        // the generator on a non-animation field: (text/plain, "")
        _field(nft, false, "description", "renderer", abi.encode(newGen));
        _mrParity(nft, 0, true, "generator on description");
    }

    function test_Parity_TokenUriOverGenerator_Degraded() public {
        IAbxOnChainMetadata.FieldInput[] memory f = new IAbxOnChainMetadata.FieldInput[](1);
        f[0] = IAbxOnChainMetadata.FieldInput("code", "keccak256", bytes("zz"));
        SeriesCode nft = _token(f);
        _pointAnimation(nft, newGen);
        _bothGenerators(nft, 0, "unserveable code representation");
        SeriesCode none = _token(_noFields());
        _pointAnimation(none, newGen);
        _bothGenerators(none, 0, "no code marker");
    }

    /// @dev The streamed `animation_url` with every carry length (the JSON before the payload's end
    ///      ≡ 0, 1, 2 mod 3), an empty payload, a one-byte payload, and a payload ending a word.
    function test_Parity_StreamedCarries() public {
        ParityFieldRenderer fr = new ParityFieldRenderer();
        uint256[6] memory docLens = [uint256(0), 1, 2, 3, 31, 33];
        for (uint256 d; d < docLens.length; ++d) {
            fr.set("animation_url", "text/html", bytes(LibString.repeat("x", docLens[d])));
            for (uint256 h; h < 3; ++h) {
                SeriesCode nft = _metadataToken();
                _field(nft, false, "animation_url", "renderer", abi.encode(address(fr)));
                _field(nft, false, "description", "inline", bytes(LibString.repeat("d", 10 + h)));
                _mrParity(nft, 0, false, string.concat("carry doc ", vm.toString(docLens[d]), " head +", vm.toString(h)));
                _field(nft, false, "attributes", "inline", bytes("[{\"value\":1}]"));
                _mrParity(nft, 0, false, "carry with attributes after");
            }
        }
    }

    // ── metadata renderer: hostile field renderers, readers, values ─────────--

    function test_Parity_HostileFieldRenderer() public {
        RawMock fr = new RawMock(address(0));
        bytes32[3] memory fields = [bytes32("image"), "animation_url", "description"];
        for (uint256 f; f < fields.length; ++f) {
            SeriesCode nft = _metadataToken();
            _field(nft, false, fields[f], "renderer", abi.encode(address(fr)));
            bytes[] memory answers = _malformedPair("text/html", bytes("<p>doc</p>"));
            for (uint256 i; i < answers.length; ++i) {
                fr.answerOtherwise(0, answers[i]);
                _mrParity(nft, 0, false, string.concat("render shape ", vm.toString(f), "/", vm.toString(i)));
            }
            fr.answerOtherwise(1, abi.encodeWithSignature("Error(string)", "renderer refuses"));
            _mrParity(nft, 0, false, "render reverts (bubbled)");
            fr.answerOtherwise(1, "");
            _mrParity(nft, 0, false, "render reverts empty");
        }
    }

    function test_Parity_HostileReaderAndValues() public {
        RawMock rd = new RawMock(address(0));
        SeriesCode nft = _metadataToken();
        _field(nft, false, "description", "reader", abi.encode(address(rd), address(1)));
        bytes[] memory answers = _malformedDynamic(bytes("read text"));
        for (uint256 i; i < answers.length; ++i) {
            rd.answerOtherwise(0, answers[i]);
            _mrParity(nft, 0, false, string.concat("reader shape ", vm.toString(i)));
        }
        rd.answerOtherwise(1, bytes("reader refuses"));
        _mrParity(nft, 0, false, "reader reverts");
        // values `abi.decode` refuses: too short, dirty address bits
        _field(nft, false, "description", "reader", hex"0102");
        _mrParity(nft, 0, false, "short reader value");
        _field(nft, false, "description", "renderer", abi.encode(uint256(1) << 160));
        _mrParity(nft, 0, false, "dirty renderer address");
        _field(nft, false, "description", "renderer", abi.encode(makeAddr("eoa renderer")));
        _mrParity(nft, 0, false, "renderer without code");
    }

    function test_Parity_HostileTokenSurface() public {
        SeriesCode nft = _metadataToken();
        _field(nft, false, "description", "inline", bytes("d"));
        RawMock t = new RawMock(address(nft));
        t.answer(abi.encodeWithSignature("name()"), 1, bytes("no name"));
        _mrParity(SeriesCode(address(t)), 0, false, "name() reverts");
        t.answer(abi.encodeWithSignature("name()"), 0, hex"0000000000000000000000000000000000000000000000000000000000000020");
        _mrParity(SeriesCode(address(t)), 0, false, "name() malformed");
        t.clear(abi.encodeWithSignature("name()"));
        t.answer(abi.encodeCall(IAbxOnChainMetadata.tokenField, (0, "image")), 0, abi.encode(bytes32("inline"), bytes("x"), uint256(7)));
        _mrParity(SeriesCode(address(t)), 0, false, "tokenField with trailing word");
        t.answer(abi.encodeCall(IAbxOnChainMetadata.tokenField, (0, "image")), 1, bytes("field refuses"));
        _mrParity(SeriesCode(address(t)), 0, false, "tokenField reverts");
        _same(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.tokenURI, (makeAddr("eoa"), 0)), "tokenURI on an EOA");
        _same(legacyRenderer, newRenderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (makeAddr("eoa"))), "contractURI on an EOA");
    }

    /// @dev `render` never reverts by contract, but gas is an input too: under a budget too small to
    ///      finish, a frame runs out and a marker (or, below the floor, a revert) comes back. Across a
    ///      sweep of budgets the new generation must be at least as robust as the old — never revert
    ///      where the old answered — and wherever the old produced the full document, produce the same
    ///      bytes. It needs less gas at every step, so it finishes at budgets the old cannot.
    function test_Parity_RenderUnderGasPressure() public {
        SeriesCode nft = _templateToken();
        registry.setOnChain(DEP_A, _chunks(_repeat("A", 4000), _repeat("B", 4000)));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        bytes memory call_ = abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"));
        (, bytes memory full) = newGen.staticcall(call_);
        uint256 newFinishes = type(uint256).max;
        uint256 oldFinishes = type(uint256).max;
        for (uint256 budget = 20_000; budget <= 3_000_000; budget += 20_000) {
            (bool okL, bytes memory retL) = legacyGen.staticcall{gas: budget}(call_);
            (bool okN, bytes memory retN) = newGen.staticcall{gas: budget}(call_);
            if (okL) assertTrue(okN, string.concat("new reverts where old answered at ", vm.toString(budget)));
            if (okL && keccak256(retL) == keccak256(full)) assertEq(keccak256(retN), keccak256(full));
            if (okN && keccak256(retN) == keccak256(full) && newFinishes == type(uint256).max) newFinishes = budget;
            if (okL && keccak256(retL) == keccak256(full) && oldFinishes == type(uint256).max) oldFinishes = budget;
        }
        assertLt(newFinishes, oldFinishes, "the new generation finishes the document at a smaller budget");
        emit log_named_uint("full document, new generation, from budget", newFinishes);
        emit log_named_uint("full document, old generation, from budget", oldFinishes);
    }

    // ── the fixtures are the deployed generation ────────────────────────────--

    /// @dev The legacy bytecode is the code at the canonical addresses, not a lookalike: the renderer's
    ///      runtime hashes to what Ethereum (and every chain — it is CREATE2-identical) holds at
    ///      0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27, and the generator built with Ethereum's
    ///      constructor arguments hashes to what 0xE55e694e2Ef7d15D2e59d1778b911F27AAAB99f9 holds
    ///      (immutables included; the two gateway strings live in storage). Read from chain on
    ///      2026-11-30; `RendererFork.t.sol` re-reads them when an RPC is configured.
    function test_LegacyFixturesAreTheDeployedGeneration() public {
        assertEq(IAbxMetadataRenderer(legacyRenderer).specVersion(), 12);
        assertEq(IAbxMetadataRenderer(newRenderer).specVersion(), 13);
        assertEq(legacyRenderer.codehash, 0x6e0519f5e314891026d3b69707b5fd7d70a39bcb628d31e7f8b0f19bde9bfd85);
        address g = _deployLegacyGenerator(
            0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF,
            0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D,
            0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52,
            IPFS_GATEWAY,
            ARWEAVE_GATEWAY
        );
        assertEq(g.codehash, 0x422d2b7229931c4ea18b329bfcfb1c7360051c53e8b1047da10c9dca4bf90fd3);
        assertTrue(legacyGen.codehash != newGen.codehash, "two different generations");
    }

    // ── fuzz ────────────────────────────────────────────────────────────────--

    /// @dev The streamed path: a computed `animation_url` document of any length, after a head of any
    ///      length (so the carry is 0, 1 or 2 bytes) and before a tail of any length.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_StreamedAnimation(
        uint16 headLen,
        uint16 docLen,
        uint16 tailLen,
        bytes32 seed,
        uint8 shape
    ) public {
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes memory doc = _bytesOf(seed, uint256(docLen) % 6000);
        fr.set("animation_url", shape % 5 == 0 ? "text/uri-list" : "text/html", doc);
        fr.set("image", "image/svg+xml", _bytesOf(~seed, uint256(headLen) % 700));
        SeriesCode nft = _metadataToken();
        _field(nft, false, "animation_url", "renderer", abi.encode(address(fr)));
        _field(nft, false, "description", "inline", _bytesOf(seed ^ bytes32(uint256(1)), 1 + uint256(headLen) % 97));
        if (shape & 2 != 0) _field(nft, true, "image", "renderer", abi.encode(address(fr)));
        if (shape & 4 != 0) _field(nft, false, "image", "inline", bytes(LibString.repeat("<g/>", uint256(headLen) % 50 + 1)));
        if (tailLen % 3 != 0) _field(nft, false, "background_color", "inline", _bytesOf(seed, uint256(tailLen) % 61 + 1));
        if (tailLen % 5 != 0) {
            _field(nft, false, "attributes", "inline", bytes(string.concat("[", LibString.repeat("1,", uint256(tailLen) % 900), "0]")));
        }
        if (shape & 8 != 0) _field(nft, false, "youtube_url", "renderer", abi.encode(address(fr)));
        _mrParity(nft, uint256(seed) % 10_000, false, "fuzz streamed animation");
    }


    /// @dev Any field value, any of the representations, either scope.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_FieldValues(bytes calldata value, uint8 repSel, uint8 fieldSel, bool tokenScope)
        public
    {
        vm.assume(value.length != 0);
        bytes32[10] memory reps = [bytes32("inline"), "reader", "url", "url-template", "ipfs", "arweave", "renderer", "keccak256", "", bytes32(uint256(uint8(repSel)) << 248)];
        bytes32[11] memory fields = [bytes32("name"), "image", "description", "external_url", "animation_url", "background_color", "youtube_url", "attributes", "abx_image_type", "external_link", "license"];
        bytes32 rep = reps[repSel % reps.length];
        bytes32 field = fields[fieldSel % fields.length];
        bytes memory v = value;
        if (rep == "reader") v = abi.encode(address(reader), SSTORE2.write(value));
        if (rep == "renderer") {
            ParityFieldRenderer fr = new ParityFieldRenderer();
            string memory ct = string(value);
            if (repSel % 3 == 0) ct = "text/uri-list";
            fr.set(field, ct, value);
            v = abi.encode(address(fr));
        }
        if (field == "attributes" && rep == "inline") v = bytes(string.concat("[", string(value), "]"));
        SeriesCode nft = _metadataToken();
        _field(nft, tokenScope, field, rep, v);
        if (fieldSel % 4 == 0) _field(nft, false, "image", "inline", value);
        _mrParity(nft, uint256(keccak256(value)) % 1000, false, "fuzz field");
    }

    /// @dev Any script bytes, with `</script` variants spliced in at fuzzed positions.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_ScriptEscape(bytes calldata body, uint16 at1, uint16 at2, uint8 variant) public {
        string[4] memory tags = ["</script", "</SCRIPT>", "</sCrIpT", "</scrip"];
        bytes memory s = body;
        if (s.length > 2000) s = bytes(LibString.slice(string(s), 0, 2000));
        s = _splice(s, at1, bytes(tags[variant % 4]));
        s = _splice(s, at2, bytes(tags[(variant / 4) % 4]));
        if (s.length == 0) s = "x";
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        vm.prank(owner);
        nft.setScriptChunk(0, s);
        address inlinePtr = SSTORE2.write(s);
        _dep(nft, 0, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(inlinePtr)));
        _genParity(address(nft), 0, "fuzz script");
    }

    /// @dev Any `(string, bytes)` return shape from a field renderer.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_RenderReturnShape(uint256 o1, uint256 o2, uint256 l1, uint256 l2, bytes calldata tail, uint8 fieldSel)
        public
    {
        o1 = _edge(o1);
        o2 = _edge(o2);
        l1 = _edge(l1);
        l2 = _edge(l2);
        vm.assume(!_grayLength(l1) && !_grayLength(l2));
        RawMock fr = new RawMock(address(0));
        fr.answerOtherwise(0, abi.encodePacked(o1, o2, l1, tail.length > 512 ? tail[:512] : tail, l2, tail));
        bytes32[3] memory fields = [bytes32("image"), "animation_url", "description"];
        SeriesCode nft = _metadataToken();
        _field(nft, false, fields[fieldSel % 3], "renderer", abi.encode(address(fr)));
        _mrParity(nft, 0, false, "fuzz render shape");
    }

    /// @dev Any return shape for a registry chunk — the gzip tag, and the getter.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_ChunkReturnShape(uint256 off, uint256 len, bytes calldata body) public {
        off = _edge(off);
        len = _edge(len);
        vm.assume(!_grayLength(len));
        SeriesCode nft = _templateToken();
        RawMock reg = new RawMock(address(0));
        vm.prank(owner);
        nft.setDependencyRegistry(address(reg));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        reg.answer(
            abi.encodeCall(IDependencyRegistryV0.getDependencyDetails, (DEP_A)),
            0,
            abi.encode("x", "", "", uint24(0), "", uint24(0), "", true, uint24(1))
        );
        reg.answer(abi.encodeCall(IDependencyRegistryV0.getDependencyScript, (DEP_A, 0)), 0, abi.encodePacked(off, len, body));
        _genParity(address(nft), 0, "fuzz chunk shape");
        _same(legacyGen, newGen, abi.encodeCall(AbxGenerator.registryScriptChunk, (address(reg), DEP_A, 0)), "fuzz registryScriptChunk");
    }

    /// @dev Params with fuzzed raw values and keys at both scopes.
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_Parity_ParamValues(uint64 s1, bytes32 v1, uint64 s2, bytes calldata blob, uint8 typeSel) public {
        bytes32 k1 = _key(s1);
        bytes32 k2 = _key(s2 ^ 0x5a5a);
        vm.assume(k1 != k2);
        SeriesCode nft = _templateToken();
        vm.startPrank(owner);
        if (typeSel % 3 == 0) {
            _schema(nft, k1, IAbxConfigurableParams.ParamType(typeSel % 9), new string[](0));
        }
        (bool ok,) = address(nft).call(abi.encodeCall(nft.setContractParam, (k1, v1)));
        ok;
        if (blob.length != 0) {
            (ok,) = address(nft).call(abi.encodeCall(nft.setContractParamData, (k2, blob)));
        }
        vm.stopPrank();
        _genParity(address(nft), 0, "fuzz params");
    }

    // ── more differential fuzzing (from the adversarial review) ─────────────--

    bytes internal constant ALPHA = "</sScCrRiIpPtT\nx<<//";

    function _dense(bytes32 seed, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            if (i % 32 == 0) seed = keccak256(abi.encode(seed, i));
            out[i] = ALPHA[uint8(seed[i % 32]) % ALPHA.length];
        }
    }

    /// @dev Scripts and inline dependencies drawn from an escape-dense alphabet (`</`, every case of
    ///      `script`, newlines), split across chunks.
    /// forge-config: default.fuzz.runs = 600
    function testFuzz_Parity_DenseEscape(bytes32 seed, uint16 l0, uint16 l1, uint16 l2) public {
        bytes memory c0 = _dense(seed, 1 + uint256(l0) % 400);
        bytes memory c1 = _dense(~seed, uint256(l1) % 400);
        bytes memory c2 = _dense(seed ^ bytes32(uint256(7)), uint256(l2) % 400);
        SeriesCode nft = _token(_noFields());
        _pointAnimation(nft, newGen);
        vm.startPrank(owner);
        nft.setScriptChunk(0, c0);
        if (c1.length != 0) nft.setScriptChunk(1, c1);
        if (c1.length != 0 && c2.length != 0) nft.setScriptChunk(2, c2);
        vm.stopPrank();
        address p1 = SSTORE2.write(bytes.concat(c0, c1));
        address p2 = SSTORE2.write(c2);
        _dep(nft, 0, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(p1)));
        _dep(nft, 1, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(p2)));
        _genParity(address(nft), 0, "dense escape");
    }

    function _b64ish(bytes32 seed, uint256 n) internal pure returns (string memory) {
        bytes memory a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=\"<>";
        bytes memory out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            if (i % 32 == 0) seed = keccak256(abi.encode(seed, i, "b"));
            out[i] = a[uint8(seed[i % 32]) % a.length];
        }
        return string(out);
    }

    /// @dev Random sequences of up to eight dependencies of every kind (gzip, a gzip whose chunk read
    ///      fails, CDN, unsafe CDN, unresolved, inline, empty inline, no-code pointer), every generator
    ///      read and all four renderer × generator pairings.
    /// forge-config: default.fuzz.runs = 400
    function testFuzz_Parity_DependencySequences(bytes32 seed, uint8 count) public {
        SeriesCode nft = _templateToken();
        vm.prank(owner);
        nft.setDependencyRegistry(address(collectionRegistry));
        uint256 n = 1 + uint256(count) % 8;
        for (uint256 i; i < n; ++i) {
            bytes32 s = keccak256(abi.encode(seed, i));
            uint256 kind = uint256(s) % 8;
            bytes32 ref = bytes32(bytes(string.concat("dep", vm.toString(i), "@1")));
            if (kind <= 2) {
                uint256 k = 1 + (uint256(s) >> 8) % 3;
                string[] memory ch = new string[](k);
                for (uint256 j; j < k; ++j) {
                    ch[j] = _b64ish(keccak256(abi.encode(s, j)), (uint256(s) >> (16 + 12 * j)) % 3000);
                }
                collectionRegistry.setOnChain(ref, ch);
                if (kind == 2 && (uint256(s) >> 200) % 3 == 0) collectionRegistry.setCount(ref, uint24(k + 1));
                _dep(nft, i, IAbxDependencies.Resolution.Registry, ref);
            } else if (kind == 3) {
                collectionRegistry.setCdn(ref, (uint256(s) >> 9) % 2 == 0 ? "https://cdn/x.js" : "https://cdn/\"x");
                _dep(nft, i, IAbxDependencies.Resolution.Registry, ref);
            } else if (kind == 4) {
                _dep(nft, i, IAbxDependencies.Resolution.Registry, ref); // unresolved
            } else if (kind == 5) {
                address p = SSTORE2.write(_dense(s, 1 + (uint256(s) >> 8) % 2000));
                _dep(nft, i, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(p)));
            } else if (kind == 6) {
                address p = SSTORE2.write("");
                _dep(nft, i, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(p)));
            } else {
                _dep(nft, i, IAbxDependencies.Resolution.OnChain, bytes32(bytes20(makeAddr(vm.toString(i)))));
            }
        }
        _genParity(address(nft), 0, "dep sequence");
        _mrParity(nft, 0, true, "dep sequence mr");
    }

    /// @dev The streamed path with documents up to 120 KB, an escapable content type, a reader image
    ///      ahead of it and large fields after it.
    /// forge-config: default.fuzz.runs = 200
    function testFuzz_Parity_StreamedLargeDocument(uint32 docLen, uint16 imgLen, uint16 tailLen, bytes32 seed, uint8 shape)
        public
    {
        ParityFieldRenderer fr = new ParityFieldRenderer();
        bytes memory doc = _bytesOf(seed, uint256(docLen) % 120_000);
        fr.set("animation_url", "text/\"html\x01", doc);
        SeriesCode nft = _metadataToken();
        _field(nft, false, "animation_url", "renderer", abi.encode(address(fr)));
        address img = SSTORE2.write(_bytesOf(~seed, 1 + uint256(imgLen) % 24_000));
        _field(nft, true, "image", "reader", abi.encode(address(reader), img));
        if (shape & 1 != 0) _field(nft, false, "description", "inline", _bytesOf(seed, 1 + uint256(tailLen) % 333));
        if (shape & 2 != 0) _field(nft, false, "external_url", "renderer", abi.encode(address(fr)));
        fr.set("external_url", "text/uri-list", _bytesOf(seed ^ bytes32(uint256(3)), uint256(tailLen) % 77));
        if (shape & 4 != 0) {
            _field(nft, false, "attributes", "inline", bytes(string.concat("[", LibString.repeat("\"ab\",", uint256(tailLen) % 3000), "0]")));
        }
        if (shape & 8 != 0) _field(nft, false, "background_color", "reader", abi.encode(address(reader), img));
        if (shape & 16 != 0) {
            fr.set("youtube_url", "x", _bytesOf(seed, uint256(tailLen) % 5000));
            _field(nft, false, "youtube_url", "renderer", abi.encode(address(fr)));
        }
        _mrParity(nft, uint256(seed) % 100, false, "stream big");
    }

    /// @dev Sweep the document end `e` (hence the bootstrap staging address t = e + len) over every
    ///      residue mod 32, with tags after the last gzip tag of every length.
    function test_Parity_BootstrapEveryAlignment() public {
        SeriesCode nft = _templateToken();
        vm.prank(owner);
        nft.setDependencyRegistry(address(collectionRegistry));
        collectionRegistry.setOnChain(DEP_A, _chunks("H4sI", "AAAA"));
        _dep(nft, 0, IAbxDependencies.Resolution.Registry, DEP_A);
        for (uint256 k; k < 40; ++k) {
            collectionRegistry.setCdn(DEP_CDN, string.concat("https://c/", _repeat("x", k)));
            _dep(nft, 1, IAbxDependencies.Resolution.Registry, DEP_CDN);
            _genParity(address(nft), 0, string.concat("align ", vm.toString(k)));
        }
        // and with nothing after the last gzip tag, sweeping its own length
        SeriesCode n2 = _templateToken();
        vm.prank(owner);
        n2.setDependencyRegistry(address(collectionRegistry));
        for (uint256 k; k < 40; ++k) {
            collectionRegistry.setOnChain(DEP_B, _chunks(_repeat("Q", k + 1), ""));
            _dep(n2, 0, IAbxDependencies.Resolution.Registry, DEP_B);
            _genParity(address(n2), 0, string.concat("align2 ", vm.toString(k)));
        }
    }
    // ── helpers ─────────────────────────────────────────────────────────────--

    function _schema(SeriesCode nft, bytes32 key, IAbxConfigurableParams.ParamType t, string[] memory opts) internal {
        nft.setParamSchema(
            key,
            t,
            IAbxConfigurableParams.AuthOption.Creator,
            address(0),
            0,
            bytes32(0),
            opts.length != 0
                ? bytes32(opts.length - 1)
                : t == IAbxConfigurableParams.ParamType.Int256Range ? bytes32(uint256(type(int256).max)) : bytes32(0),
            opts
        );
    }

    /// @dev A spread of well-formed, non-canonical and malformed encodings of one dynamic `bytes` /
    ///      `string` return value — every check the ABI decoder runs, on both sides of its edge.
    function _malformedDynamic(bytes memory body) internal pure returns (bytes[] memory a) {
        a = new bytes[](16);
        a[0] = abi.encode(body); // canonical
        a[1] = abi.encodePacked(uint256(0x40), uint256(0), uint256(body.length), body, bytes32(0)); // offset 0x40
        a[2] = abi.encodePacked(uint256(0x20), uint256(body.length), body); // unpadded
        a[3] = abi.encodePacked(uint256(0x20), uint256(body.length), body, bytes32(uint256(0xdead))); // dirty tail
        a[4] = abi.encodePacked(uint256(0x20), uint256(body.length + 1), body); // one past the end
        a[5] = abi.encodePacked(uint256(0x20)); // no length word
        a[6] = hex"20"; // short head
        a[7] = ""; // empty
        a[8] = abi.encodePacked(uint256(1) << 64, uint256(body.length), body); // offset past 2^64-1
        a[9] = abi.encodePacked(uint256(0x20), type(uint256).max, body); // length → Panic(0x41)
        a[10] = abi.encodePacked(uint256(0x20), uint256(type(uint64).max), body); // allocation → Panic(0x41)
        a[11] = abi.encodePacked(uint256(0x20), uint256(0), body); // empty body
        a[12] = abi.encodePacked(uint256(0), uint256(0x20)); // offset 0 → length read from the head
        a[13] = abi.encodePacked(uint256(0x21), uint8(0), uint256(body.length), body, bytes31(0)); // odd offset
        a[14] = abi.encodePacked(uint256(0x20), uint256(body.length), body, new bytes(1000)); // trailing junk
        a[15] = abi.encodePacked(uint256(type(uint64).max), uint256(0)); // offset 2^64-1
    }

    /// @dev The same for a `(string, bytes)` pair: canonical, shared/overlapping members, reversed
    ///      order, and each decoder refusal.
    function _malformedPair(string memory ct, bytes memory data) internal pure returns (bytes[] memory a) {
        a = new bytes[](14);
        a[0] = abi.encode(ct, data);
        a[1] = abi.encodePacked(uint256(0x40), uint256(0x40), uint256(bytes(ct).length), bytes(ct), new bytes(32 - bytes(ct).length)); // shared member
        a[2] = abi.encodePacked(uint256(0x80), uint256(0x40), uint256(data.length), data, new bytes(32 - data.length % 32 == 32 ? 0 : 32 - data.length % 32)); // data before type (offset 0x80 lands in data)
        a[3] = abi.encodePacked(uint256(0x40)); // short head
        a[4] = abi.encodePacked(uint256(0x40), uint256(1) << 64, uint256(bytes(ct).length), bytes(ct));
        a[5] = abi.encodePacked(uint256(0x40), uint256(0x40), type(uint256).max);
        a[6] = abi.encodePacked(uint256(0x40), uint256(0x60), uint256(bytes(ct).length), bytes(ct)); // data length word missing
        a[7] = abi.encodePacked(uint256(0x40), uint256(0x60), uint256(0), uint256(1000)); // data past the end
        a[8] = abi.encode("", data); // empty type
        a[9] = abi.encode("text/uri-list", data);
        a[10] = abi.encode("text/html\",\"x", bytes("")); // escapable type, empty data
        a[11] = abi.encodePacked(abi.encode(ct, data), new bytes(64)); // trailing junk
        a[12] = abi.encodePacked(uint256(0x40), uint256(0x60), uint256(0), uint256(type(uint64).max)); // data allocation panic
        a[13] = "";
    }

    function _edge(uint256 x) internal pure returns (uint256) {
        uint256 k = x % 8;
        if (k == 0) return x % 0x200;
        if (k == 1) return (x % 4) * 0x20;
        if (k == 2) return type(uint64).max - (x % 4);
        if (k == 3) return (uint256(1) << 64) + (x % 4);
        if (k == 4) return type(uint256).max - (x % 4);
        if (k == 5) return 0x40;
        if (k == 6) return x % 40;
        return x;
    }

    /// @dev Lengths whose Panic-vs-empty-revert depends on where the decoding contract's memory stands
    ///      (see {AbxMem.dynamicReturn}); excluded from byte comparison, never from the outcome.
    function _grayLength(uint256 len) internal pure returns (bool) {
        return len > type(uint64).max - (1 << 24) && len < type(uint64).max - 0x40;
    }

    /// @dev A printable-ASCII key of 1–8 characters from `seed` (`!`…`~`, JSON metacharacters
    ///      included — a key is escaped on the way into tokenData).
    function _key(uint64 seed) internal pure returns (bytes32 k) {
        uint256 n = 1 + seed % 8;
        for (uint256 i; i < n; ++i) {
            k |= bytes32(uint256(0x21 + (seed >> (i * 7)) % 94) << (248 - 8 * i));
        }
    }

    function _splice(bytes memory s, uint256 at, bytes memory ins) internal pure returns (bytes memory) {
        at = s.length == 0 ? 0 : at % (s.length + 1);
        return bytes.concat(_slice(s, 0, at), ins, _slice(s, at, s.length));
    }

    function _slice(bytes memory s, uint256 a, uint256 b) internal pure returns (bytes memory out) {
        out = new bytes(b - a);
        for (uint256 i; i < out.length; ++i) {
            out[i] = s[a + i];
        }
    }

    /// @dev `n` bytes of any value, from `seed`.
    function _bytesOf(bytes32 seed, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            for (uint256 j; j < 32 && i + j < n; ++j) {
                out[i + j] = w[j];
            }
        }
    }

    function _repeat(bytes1 ch, uint256 n) internal pure returns (string memory) {
        bytes memory out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            out[i] = ch;
        }
        return string(out);
    }
}
