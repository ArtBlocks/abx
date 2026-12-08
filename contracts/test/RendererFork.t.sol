// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {LibString} from "solady/utils/LibString.sol";

import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {SeriesCodeFactory} from "../src/factories/SeriesCodeFactory.sol";
import {AbxMetadataRenderer} from "../src/renderers/AbxMetadataRenderer.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {IAbxMetadataRenderer} from "../src/uri/IAbxMetadataRenderer.sol";
import {IAbxDependencies} from "../src/extensions/dependencies/IAbxDependencies.sol";
import {IAbxOnChainMetadata} from "../src/extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {AbxSalts} from "../script/AbxSalts.sol";

/// @notice The migration, rehearsed on an Ethereum fork: a collection deployed through the canonical
///         factory, wired to the DEPLOYED renderer and generator, served from Art Blocks' real
///         dependency registry (p5, three, tone and cannon-es ride on chain there today) — then the two owner calls that opt in, and the bytes compared.
///
///         Skipped unless `ABX_FORK_RPC_1` names an Ethereum RPC (read-only; nothing is sent):
///
///             ABX_FORK_RPC_1=<url> forge test --match-path test/RendererFork.t.sol -vv
///
///         It runs under Ethereum's current rules (the inline `evm_version` below, for this contract only), not
///         foundry.toml's `paris`. Since its December 2026 upgrade, Art Blocks' registry reads dependency files
///         through ABX FS's FileDataReader, whose code uses PUSH0 and MCOPY, which `paris` rejects as invalid opcodes:
///         every registry read burned all its gas and reverted. Inline config changes only how the tests execute. The
///         build stays `paris`, so the new generation's CREATE2 addresses are the canonical ones.
/// forge-config: default.evm_version = "osaka"
contract RendererForkTest is Test {
    address internal constant FACTORY = 0xEAB8a19fEada0DDba2FDE324715eBbB6234B5616; // SeriesCodeFactory
    address internal constant DEPLOYED_RENDERER = 0xBfa4181cd005b2CA64f8F124456c9fb6111a3A27; // spec v12
    address internal constant DEPLOYED_GENERATOR = 0xE55e694e2Ef7d15D2e59d1778b911F27AAAB99f9;
    address internal constant CREATE2_PROXY = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    address internal owner = makeAddr("fork owner");
    bool internal forked;

    function setUp() public {
        string memory rpc = vm.envOr("ABX_FORK_RPC_1", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        forked = true;
    }

    /// @dev The legacy fixtures in `test/legacy/` are byte-for-byte the code at the canonical addresses.
    function test_Fork_LegacyFixturesMatchDeployedCode() public {
        if (!forked) return vm.skip(true);
        bytes memory rendererInit = _legacy("AbxMetadataRenderer.v12.initcode.hex");
        address r = _create(rendererInit);
        assertEq(r.codehash, DEPLOYED_RENDERER.codehash, "renderer fixture == deployed v12");
        AbxGenerator d = AbxGenerator(DEPLOYED_GENERATOR);
        address g = _create(
            abi.encodePacked(
                _legacy("AbxGenerator.v1.initcode.hex"),
                abi.encode(
                    d.defaultDependencyRegistry(),
                    d.abxJsPointer(),
                    d.gunzipScriptPointer(),
                    d.defaultIpfsGateway(),
                    d.defaultArweaveGateway()
                )
            )
        );
        assertEq(g.codehash, DEPLOYED_GENERATOR.codehash, "generator fixture == deployed");
    }

    /// @dev Deploy both new contracts the way the scripts do (keyless CREATE2 proxy, canonical salts,
    ///      the generator reusing Ethereum's SSTORE2 asset pointers), opt a real collection in with the
    ///      two setter calls, and compare every byte.
    function test_Fork_MigrationIsByteIdenticalOnRealRegistry() public {
        if (!forked) return vm.skip(true);
        (address renderer, address generator) = _deployNewGeneration();
        assertEq(IAbxMetadataRenderer(renderer).specVersion(), 13);

        SeriesCode nft = _collection();
        vm.startPrank(owner);
        nft.setDependency(0, IAbxDependencies.Resolution.Registry, "p5@1.0.0");
        nft.setDependency(1, IAbxDependencies.Resolution.Registry, "three@0.124.0");
        nft.setDependency(2, IAbxDependencies.Resolution.Registry, "tone@14.8.15");
        nft.setDependency(3, IAbxDependencies.Resolution.Registry, "cannon-es@0.20.0");
        nft.setDependency(4, IAbxDependencies.Resolution.Registry, "babylon@6.36.0"); // CDN-only today
        vm.stopPrank();

        // before: the deployed pair
        (bytes32 before, uint256 gasBefore, uint256 size) = _tokenUri(nft);
        bytes32 docBefore = _hash(DEPLOYED_GENERATOR, abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url")));
        bytes32 statusBefore = _hash(DEPLOYED_GENERATOR, abi.encodeCall(AbxGenerator.onChainStatus, (address(nft))));

        // the opt-in: two owner calls
        vm.startPrank(owner);
        nft.setTokenURIRenderer(renderer);
        nft.setContractField("animation_url", "renderer", abi.encode(generator));
        vm.stopPrank();

        (bytes32 afterHash, uint256 gasAfter, uint256 sizeAfter) = _tokenUri(nft);
        assertEq(afterHash, before, "tokenURI is byte-identical after the switch");
        assertEq(sizeAfter, size);
        assertEq(_hash(generator, abi.encodeCall(AbxGenerator.render, (address(nft), 0, "animation_url"))), docBefore, "render");
        assertEq(_hash(generator, abi.encodeCall(AbxGenerator.onChainStatus, (address(nft)))), statusBefore, "onChainStatus");
        assertEq(
            _hash(renderer, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft)))),
            _hash(DEPLOYED_RENDERER, abi.encodeCall(IAbxMetadataRenderer.contractURI, (address(nft)))),
            "contractURI"
        );
        console2.log("Ethereum fork: p5 + three + tone + cannon-es on chain, tokenURI bytes:", size);
        console2.log("  deployed renderer + generator, gas:", gasBefore);
        console2.log("  new renderer + generator, gas:     ", gasAfter);
    }

    function _deployNewGeneration() internal returns (address renderer, address generator) {
        renderer = _create2(AbxSalts.RENDERER, type(AbxMetadataRenderer).creationCode);
        AbxGenerator d = AbxGenerator(DEPLOYED_GENERATOR);
        generator = _create2(
            AbxSalts.GENERATOR,
            abi.encodePacked(
                type(AbxGenerator).creationCode,
                abi.encode(
                    d.defaultDependencyRegistry(),
                    d.abxJsPointer(),
                    d.gunzipScriptPointer(),
                    d.defaultIpfsGateway(),
                    d.defaultArweaveGateway()
                )
            )
        );
        console2.log("new AbxMetadataRenderer (CREATE2):", renderer);
        console2.log("new AbxGenerator on Ethereum (CREATE2):", generator);
    }

    function _collection() internal returns (SeriesCode nft) {
        IAbxOnChainMetadata.FieldInput[] memory fields = new IAbxOnChainMetadata.FieldInput[](2);
        fields[0] = IAbxOnChainMetadata.FieldInput("animation_url", "renderer", abi.encode(DEPLOYED_GENERATOR));
        fields[1] = IAbxOnChainMetadata.FieldInput("description", "inline", bytes("Fork rehearsal"));
        nft = SeriesCode(
            SeriesCodeFactory(FACTORY).deploy(
                SeriesCode.InitParams({
                    owner: owner,
                    name: "Fork",
                    symbol: "FRK",
                    tokenURIBase: "",
                    tokenURIRenderer: DEPLOYED_RENDERER,
                    contractURIBase: "",
                    contractURIRenderer: DEPLOYED_RENDERER,
                    royaltyReceiver: owner,
                    royaltyBps: 500,
                    maxRoyaltyBps: 1000,
                    burnable: false,
                    transferValidator: address(0),
                    maxInvocations: 10,
                    primaryPayee: address(0),
                    minter: address(0),
                    paused: false,
                    seedSource: address(0),
                    disableTokenOwnerDelegation: false,
                    mintTo: address(0),
                    mintCount: 0,
                    tokenFields: new IAbxOnChainMetadata.TokenFieldInput[](0),
                    contractFields: fields
                })
            )
        );
        vm.startPrank(owner);
        nft.setScriptChunk(0, bytes(LibString.repeat("function setup(){createCanvas(400,400)}\n", 50)));
        nft.mint(owner);
        vm.stopPrank();
    }

    function _tokenUri(SeriesCode nft) internal view returns (bytes32 h, uint256 used, uint256 size) {
        bytes memory data = abi.encodeWithSignature("tokenURI(uint256)", 0);
        uint256 g = gasleft();
        bool ok;
        assembly {
            ok := staticcall(gas(), nft, add(data, 0x20), mload(data), 0, 0)
            size := returndatasize()
        }
        used = g - gasleft();
        require(ok, "tokenURI reverted");
        h = _lastReturnHash();
    }

    function _hash(address target, bytes memory data) internal view returns (bytes32) {
        bool ok;
        assembly {
            ok := staticcall(gas(), target, add(data, 0x20), mload(data), 0, 0)
        }
        require(ok, "call reverted");
        return _lastReturnHash();
    }

    function _lastReturnHash() internal pure returns (bytes32 h) {
        assembly {
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            h := keccak256(m, returndatasize())
        }
    }

    function _legacy(string memory file) internal view returns (bytes memory) {
        return vm.parseBytes(string.concat("0x", vm.trim(vm.readFile(string.concat("test/legacy/", file)))));
    }

    function _create(bytes memory initcode) internal returns (address a) {
        assembly {
            a := create(0, add(initcode, 0x20), mload(initcode))
        }
        require(a != address(0), "create failed");
    }

    function _create2(bytes32 salt, bytes memory initcode) internal returns (address a) {
        a = address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), CREATE2_PROXY, salt, keccak256(initcode))))));
        if (a.code.length != 0) return a;
        (bool ok,) = CREATE2_PROXY.call(abi.encodePacked(salt, initcode));
        require(ok && a.code.length != 0, "CREATE2 failed");
    }
}
