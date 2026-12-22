// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {LibString} from "solady/utils/LibString.sol";

import {DeployAbxGenerator} from "../script/DeployAbxGenerator.s.sol";
import {AbxLink} from "../script/AbxLink.sol";
import {AbxSalts} from "../script/AbxSalts.sol";

/// @notice The SDK manifest (`packages/sdk/src/deployments.ts`) records exactly the addresses this
///         build deploys to: the renderer's keyless-proxy CREATE2 address, and on every shipped chain the
///         generator's address from its recorded constructor arguments (`DeployAbxGenerator.predictFor`).
///         Any source change that moves an address — a comment counts, it changes the metadata hash —
///         fails here until the manifest is updated. And the SDK's prior-canonical recognition list is
///         pinned to the CREATE2 addresses of the legacy fixtures, so "the previous canonical
///         generation" provably means the deployed bytecode the parity suite compares against.
///
///         The manifest lives in the monorepo, outside `contracts/`. A Soldeer consumer running the
///         published package's tests has no such file, so these tests skip there. In this repository
///         the file exists and they run, and in this repository's CI a missing file fails instead of
///         skipping.
contract DeployPredictionsTest is Test {
    string internal constant MANIFEST = "../packages/sdk/src/deployments.ts";

    uint256[8] internal CHAINS = [uint256(11155111), 84532, 46630, 421614, 8453, 4663, 1, 42161];
    /// @dev Shipped chains that started at the current generator generation, so they have no prior one.
    uint256[4] internal CURRENT_GENERATION_CHAINS = [uint256(42431), 4217, 10143, 143];

    string internal manifest;
    bool internal haveManifest;
    DeployAbxGenerator internal script;

    function setUp() public {
        // A missing file makes the permission check itself revert, so a revert means "absent" too.
        try vm.exists(MANIFEST) returns (bool present) {
            haveManifest = present;
        } catch {}
        if (haveManifest) {
            manifest = vm.readFile(MANIFEST);
        } else {
            // Skipping is for package consumers only: in this repository's own CI the pin must run.
            require(
                keccak256(bytes(vm.envOr("GITHUB_REPOSITORY", string("")))) != keccak256("ArtBlocks/abx"),
                "the SDK manifest is missing in this repository's CI - the address pin cannot be skipped here"
            );
        }
        script = new DeployAbxGenerator();
    }

    /// @dev The address literal right after `marker` (searching from `from`).
    function _addressAfter(string memory marker, uint256 from) internal view returns (address) {
        uint256 at = LibString.indexOf(manifest, marker, from);
        require(at != LibString.NOT_FOUND, string.concat("not in the manifest: ", marker));
        uint256 start = at + bytes(marker).length;
        return vm.parseAddress(LibString.slice(manifest, start, start + 42));
    }

    function test_GeneratorPredictionsMatchTheManifest() public {
        if (!haveManifest) return vm.skip(true);
        for (uint256 i; i < CHAINS.length; ++i) {
            _assertGeneratorPrediction(CHAINS[i]);
        }
        for (uint256 i; i < CURRENT_GENERATION_CHAINS.length; ++i) {
            _assertGeneratorPrediction(CURRENT_GENERATION_CHAINS[i]);
        }
    }

    function _assertGeneratorPrediction(uint256 chainId) internal view {
        string memory marker = string.concat("\n  ", vm.toString(chainId), ": {\n    ...CANONICAL,\n    generator: '");
        assertEq(
            script.predictFor(chainId),
            _addressAfter(marker, 0),
            string.concat("manifest generator for chain ", vm.toString(chainId))
        );
    }

    function test_RendererPredictionMatchesTheManifest() public {
        if (!haveManifest) return vm.skip(true);
        assertEq(
            AbxLink.predict(AbxSalts.RENDERER, AbxLink.initCode("AbxMetadataRenderer")),
            _addressAfter("\n  renderer: '", 0),
            "manifest renderer"
        );
    }

    function _legacy(string memory f) internal view returns (bytes memory) {
        return vm.parseBytes(string.concat("0x", vm.trim(vm.readFile(string.concat("test/legacy/", f)))));
    }

    function test_PriorCanonicalListIsTheLegacyFixtures() public {
        if (!haveManifest) return vm.skip(true);
        assertEq(
            AbxLink.predict(AbxSalts.RENDERER, _legacy("AbxMetadataRenderer.v12.initcode.hex")),
            _addressAfter("export const PRIOR_CANONICAL_RENDERER: Address = '", 0),
            "prior renderer"
        );
        uint256 block_ = LibString.indexOf(manifest, "export const PRIOR_CANONICAL_GENERATORS");
        require(block_ != LibString.NOT_FOUND, "no PRIOR_CANONICAL_GENERATORS in the manifest");
        bytes memory legacyGen = _legacy("AbxGenerator.v1.initcode.hex");
        for (uint256 i; i < CHAINS.length; ++i) {
            (address js, address gz) = script.recordedAssets(CHAINS[i]);
            address registry = CHAINS[i] == 1
                ? 0x37861f95882ACDba2cCD84F5bFc4598e2ECDDdAF
                : CHAINS[i] == 11155111 ? 0x5Fcc415BCFb164C5F826B5305274749BeB684e9b : address(0);
            address predicted = AbxLink.predict(
                AbxSalts.GENERATOR,
                abi.encodePacked(legacyGen, abi.encode(registry, js, gz, "https://ipfs.io/ipfs/", "https://arweave.net/"))
            );
            assertEq(
                predicted,
                _addressAfter(string.concat("\n  ", vm.toString(CHAINS[i]), ": '"), block_),
                string.concat("prior generator for chain ", vm.toString(CHAINS[i]))
            );
        }
    }
}
