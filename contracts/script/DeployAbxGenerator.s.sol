// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {AbxLink} from "./AbxLink.sol";
import {AbxSalts} from "./AbxSalts.sol";

/// @notice Deploys the canonical {AbxGenerator} — the per-chain on-chain generator singleton
///         (the `animation` field renderer serving both code-custody modes). The runtime
///         rides with it: `abx.js` and `gunzipScripts-0.0.1.js` are SSTORE2-written from
///         `assets/` in the same run (their pointers are constructor-baked immutables), and
///         the generator itself lands at a deterministic-salt CREATE2 address (via the
///         canonical CREATE2 deployer forge broadcasts through).
///
///         Registry wiring per chain:
///         mainnet + Sepolia = Art Blocks' DependencyRegistryV0; anywhere else, set
///         `ABX_DEPENDENCY_REGISTRY` (or accept zero = no default registry — collections can
///         still point at their own).
///
///         Gateways are overridable per run: `ABX_IPFS_GATEWAY` / `ABX_ARWEAVE_GATEWAY`
///         (full URL prefixes — the code root is appended verbatim). Collections override
///         at read time with the collection's `abx_gateway_ipfs` / `abx_gateway_arweave` field.
///
///         **Shipped chains reuse their recorded asset pointers.** {recordedAssets} holds the abx.js
///         and gunzip SSTORE2 pointers every shipped chain's generator was built with (the same
///         values `packages/sdk/src/deployments.ts` records, read back from each deployed generator).
///         On those chains the script needs no env at all: it CREATE2s this build's generator over the
///         SAME asset bytes — which is what keeps its documents byte-identical to the generator it
///         supersedes, since abx.js is inlined into every document — at an address that is a pure
///         function of the build, so a re-run is a no-op and `predict()` / `predictAll()` print the
///         addresses before anything is sent:
///
///             forge script script/DeployAbxGenerator.s.sol --sig 'predictAll()'
///             forge script script/DeployAbxGenerator.s.sol --rpc-url <rpc> --sig 'predict()'
///
///         On those chains every knob that would change a constructor argument (`ABX_DEPENDENCY_REGISTRY`,
///         `ABX_IPFS_GATEWAY`, `ABX_ARWEAVE_GATEWAY`, `ABX_ABX_JS_POINTER`, `ABX_GUNZIP_POINTER`) is
///         refused unless `ABX_ALLOW_OVERRIDES=true`, and the deployed address must equal
///         {predictFor}. On any other chain the knobs apply, and unpinned runs write fresh pointers as
///         before (see the warning in {run}).
contract DeployAbxGenerator is Script {
    /// @dev The deterministic-salt convention: one well-known salt per canonical singleton
    ///      (registry: {AbxSalts}). NOTE: the generator alone is NOT cross-chain-identical — its
    ///      constructor bakes chain-specific immutables (asset pointers + dependency registry), so
    ///      the salt fixes intent, not the resulting address, which differs per chain.
    bytes32 internal constant SALT = AbxSalts.GENERATOR;

    address internal constant AB_DEPENDENCY_REGISTRY_MAINNET =
        0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF;
    address internal constant AB_DEPENDENCY_REGISTRY_SEPOLIA =
        0x5Fcc415BCFb164C5F826B5305274749BeB684e9b;

    string internal constant DEFAULT_IPFS_GATEWAY = "https://ipfs.io/ipfs/";
    string internal constant DEFAULT_ARWEAVE_GATEWAY = "https://arweave.net/";

    /// @notice The SSTORE2 asset pointers each shipped chain's generator was constructed with.
    ///         `(0, 0)` for a chain that has none recorded.
    function recordedAssets(uint256 chainId) public pure returns (address abxJs, address gunzip) {
        if (chainId == 11155111) {
            return (0x16998723deD1AedB8987745db52E782d2AF62f7e, 0xEAEc86c34E02684c23236f53f9C95FEBE68DD6B0);
        }
        if (chainId == 84532) {
            return (0x8E13Dc62B2668253337366806449a23a021Bd1A6, 0x5DF349Dc68561a5E61e04f55BF4669a930dE8b92);
        }
        if (chainId == 421614 || chainId == 42161 || chainId == 42431 || chainId == 4217 || chainId == 143) {
            return (0x3B5DE3BC8952a4ee2c6c8a593f5185e134942696, 0xfD621D47b26c6674d446d63B883539090e316918);
        }
        if (chainId == 46630 || chainId == 8453 || chainId == 4663 || chainId == 1 || chainId == 10143) {
            return (0xbeD5a9dec0c94fF39F7874df979eBdC3Adab568D, 0x686CE62bdE8FE4Fc3de70c8fC65b574A05a23D52);
        }
        return (address(0), address(0));
    }

    /// @notice This build's generator address on `chainId`, from the recorded constructor arguments
    ///         (the recorded asset pointers, the chain's default registry, the default gateways).
    function predictFor(uint256 chainId) public pure returns (address) {
        (address abxJs, address gunzip) = recordedAssets(chainId);
        require(abxJs != address(0), "no recorded asset pointers for this chain");
        return _predictGenerator(
            _registryFor(chainId), abxJs, gunzip, DEFAULT_IPFS_GATEWAY, DEFAULT_ARWEAVE_GATEWAY
        );
    }

    /// @notice Print the address `run()` would deploy to on the connected chain (no tx).
    function predict() external view {
        console2.log("AbxGenerator (this build) on chain", block.chainid, predictFor(block.chainid));
    }

    /// @notice Print this build's generator address on every shipped chain (no RPC needed).
    function predictAll() external pure {
        uint256[12] memory chains =
            [uint256(11155111), 84532, 46630, 421614, 8453, 4663, 1, 42161, 42431, 4217, 10143, 143];
        for (uint256 i; i < chains.length; ++i) {
            console2.log(chains[i], predictFor(chains[i]));
        }
    }

    /// @dev The env knobs that change the generator's constructor arguments.
    function _overrideKnobs() internal pure returns (string[5] memory) {
        return [
            "ABX_DEPENDENCY_REGISTRY",
            "ABX_IPFS_GATEWAY",
            "ABX_ARWEAVE_GATEWAY",
            "ABX_ABX_JS_POINTER",
            "ABX_GUNZIP_POINTER"
        ];
    }

    function run() external returns (AbxGenerator generator) {
        string memory abxJs = vm.readFile("assets/abx.js");
        string memory gunzipScript = vm.readFile("assets/gunzipScripts-0.0.1.js");
        // On a shipped chain the constructor arguments are RECORDED, and the canonical address is a
        // function of them. An env knob that changes one would deploy a non-canonical generator at a
        // different address and succeed quietly, so it is refused unless the operator says, in so many
        // words, that a non-canonical generator is the point (`ABX_ALLOW_OVERRIDES=true`).
        bool shipped = _isShipped(block.chainid);
        bool allowOverrides = vm.envOr("ABX_ALLOW_OVERRIDES", false);
        if (shipped && !allowOverrides) {
            string[5] memory knobs = _overrideKnobs();
            for (uint256 i; i < knobs.length; ++i) {
                require(
                    !vm.envExists(knobs[i]),
                    string.concat(
                        knobs[i],
                        " is set, but this chain's generator arguments are recorded: unset it, or set ABX_ALLOW_OVERRIDES=true to deploy a non-canonical generator"
                    )
                );
            }
        }
        address registry = _registryForChain();
        string memory ipfsGateway = vm.envOr("ABX_IPFS_GATEWAY", DEFAULT_IPFS_GATEWAY);
        string memory arweaveGateway = vm.envOr("ABX_ARWEAVE_GATEWAY", DEFAULT_ARWEAVE_GATEWAY);

        // Reuse pinned asset pointers when given. THIS SCRIPT CANNOT BE IDEMPOTENT BY ADDRESS
        // ALONE, and that is worth understanding before re-running it: `SSTORE2.write` is a plain
        // `CREATE`, so fresh pointers land at nonce-dependent addresses; the pointers are
        // constructor args; the args are part of the initcode; so the CREATE2 address moves. A
        // re-run without pinned pointers therefore deploys a SECOND generator at a new address and
        // succeeds quietly — the one failure mode worse than aborting, since the manifest keeps
        // naming the first one while the operator watches a green run.
        //
        // Pass ABX_ABX_JS_POINTER + ABX_GUNZIP_POINTER (both printed below) to reproduce an existing
        // generator exactly, at which point the existence check makes the re-run a no-op.
        (address recordedJs, address recordedGunzip) = recordedAssets(block.chainid);
        address abxJsPointer = vm.envOr("ABX_ABX_JS_POINTER", recordedJs);
        address gunzipPointer = vm.envOr("ABX_GUNZIP_POINTER", recordedGunzip);
        bool pinned = abxJsPointer != address(0) && gunzipPointer != address(0);
        if (pinned) {
            // a recorded or pinned pointer must hold exactly the asset this build inlines
            require(
                keccak256(SSTORE2.read(abxJsPointer)) == keccak256(bytes(abxJs)),
                "abx.js pointer does not hold assets/abx.js"
            );
            require(
                keccak256(SSTORE2.read(gunzipPointer)) == keccak256(bytes(gunzipScript)),
                "gunzip pointer does not hold assets/gunzipScripts-0.0.1.js"
            );
        }

        if (pinned) {
            address predicted = _predictGenerator(
                registry, abxJsPointer, gunzipPointer, ipfsGateway, arweaveGateway
            );
            if (predicted.code.length != 0) {
                if (shipped && !allowOverrides) {
                    require(predicted == predictFor(block.chainid), "existing generator is not at predictFor(chainid)");
                }
                console2.log("already deployed AbxGenerator", predicted);
                return AbxGenerator(predicted);
            }
        } else {
            console2.log("!! no pinned asset pointers - writing NEW ones, so this deploys a NEW");
            console2.log("!! generator even if one already exists. Pin with ABX_ABX_JS_POINTER +");
            console2.log("!! ABX_GUNZIP_POINTER (printed below) to make a re-run a no-op.");
        }

        vm.startBroadcast();
        if (!pinned) {
            abxJsPointer = SSTORE2.write(bytes(abxJs));
            gunzipPointer = SSTORE2.write(bytes(gunzipScript));
        }
        generator = new AbxGenerator{salt: SALT}(
            registry, abxJsPointer, gunzipPointer, ipfsGateway, arweaveGateway
        );
        vm.stopBroadcast();
        // The canonical deploy lands exactly where `predictFor` says (and the SDK manifest records).
        if (shipped && !allowOverrides) {
            require(
                address(generator) == predictFor(block.chainid),
                "deployed generator is not at predictFor(chainid) - stop: the manifest would not match"
            );
        }

        console2.log("AbxGenerator:              ", address(generator));
        console2.log("defaultDependencyRegistry: ", registry);
        console2.log("abxJsPointer:              ", abxJsPointer);
        console2.log("gunzipScriptPointer:       ", gunzipPointer);
        console2.log("defaultIpfsGateway:        ", ipfsGateway);
        console2.log("defaultArweaveGateway:     ", arweaveGateway);
    }

    /// @dev The address `new AbxGenerator{salt: SALT}(...)` will produce for these constructor
    ///      args — the args are appended to the creation bytecode, so they are part of what CREATE2
    ///      hashes. Mirrors forge's own derivation for a salted `new`.
    function _predictGenerator(
        address registry,
        address abxJsPointer,
        address gunzipPointer,
        string memory ipfsGateway,
        string memory arweaveGateway
    ) internal pure returns (address) {
        // (the args are appended to the creation code, so they are part of what CREATE2 hashes)
        bytes memory initCode = abi.encodePacked(
            type(AbxGenerator).creationCode,
            abi.encode(registry, abxJsPointer, gunzipPointer, ipfsGateway, arweaveGateway)
        );
        return address(
            uint160(
                uint256(
                    keccak256(
                        abi.encodePacked(
                            bytes1(0xff), AbxLink.CREATE2_PROXY, SALT, keccak256(initCode)
                        )
                    )
                )
            )
        );
    }

    /// @dev AB's registry on the chains it exists on; elsewhere the env override (zero = no
    ///      default — honest, not a guess: an unresolvable ref degrades to a comment marker).
    function _registryForChain() internal view returns (address) {
        // a shipped chain uses its recorded registry (an override was refused in `run` unless allowed)
        if (_isShipped(block.chainid) && !vm.envOr("ABX_ALLOW_OVERRIDES", false)) {
            return _registryFor(block.chainid);
        }
        return vm.envOr("ABX_DEPENDENCY_REGISTRY", _registryFor(block.chainid));
    }

    /// @dev Whether `chainId` is a shipped chain with recorded generator arguments.
    function _isShipped(uint256 chainId) internal pure returns (bool) {
        (address abxJs,) = recordedAssets(chainId);
        return abxJs != address(0);
    }

    /// @dev The recorded default registry per chain (zero where none exists).
    function _registryFor(uint256 chainId) internal pure returns (address) {
        if (chainId == 1) return AB_DEPENDENCY_REGISTRY_MAINNET;
        if (chainId == 11155111) return AB_DEPENDENCY_REGISTRY_SEPOLIA;
        return address(0);
    }
}
