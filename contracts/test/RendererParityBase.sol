// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SSTORE2} from "solady/utils/SSTORE2.sol";

import {SeriesCode} from "../src/tokens/SeriesCode.sol";
import {SeriesCodeFactory} from "../src/factories/SeriesCodeFactory.sol";
import {AbxMetadataRenderer} from "../src/renderers/AbxMetadataRenderer.sol";
import {AbxGenerator} from "../src/renderers/AbxGenerator.sol";
import {AbxBase64} from "../src/libraries/AbxBase64.sol";
import {IAbxSeedSource} from "../src/interfaces/IAbxSeedSource.sol";
import {IAbxOnChainMetadata} from "../src/extensions/onchain-metadata/IAbxOnChainMetadata.sol";
import {IAbxAugmentHook} from "../src/extensions/configurable-params/IAbxParamHooks.sol";
import {IAbxOnChainReader} from "../src/extensions/onchain-metadata/IAbxOnChainReader.sol";
import {IAbxFieldRenderer} from "../src/uri/IAbxFieldRenderer.sol";

/// @dev Answers any call with raw bytes the test chooses — per exact calldata, else per selector,
///      else a default — or forwards it to a backing contract (`target`) when nothing is configured.
///      Raw answers are how the parity suite feeds both renderer generations the SAME malformed,
///      non-canonical or hostile return data, and checks they accept and refuse identically.
contract RawMock {
    uint8 internal constant RETURN = 0;
    uint8 internal constant REVERT = 1;
    uint8 internal constant BURN = 2; // spin until out of gas

    struct Answer {
        bool set;
        uint8 mode;
        bytes data;
    }

    mapping(bytes32 => Answer) internal byCalldata;
    mapping(bytes4 => Answer) internal bySelector;
    Answer internal otherwise;
    address public target;

    constructor(address target_) {
        target = target_;
    }

    function answer(bytes calldata cd, uint8 mode, bytes calldata data) external {
        byCalldata[keccak256(cd)] = Answer(true, mode, data);
    }

    function answerSelector(bytes4 sel, uint8 mode, bytes calldata data) external {
        bySelector[sel] = Answer(true, mode, data);
    }

    function answerOtherwise(uint8 mode, bytes calldata data) external {
        otherwise = Answer(true, mode, data);
    }

    function clear(bytes calldata cd) external {
        delete byCalldata[keccak256(cd)];
    }

    fallback() external {
        Answer storage a = byCalldata[keccak256(msg.data)];
        if (!a.set) a = bySelector[msg.sig];
        if (!a.set && target != address(0)) {
            (bool ok, bytes memory ret) = target.staticcall(msg.data);
            assembly {
                switch ok
                case 0 { revert(add(ret, 0x20), mload(ret)) }
                default { return(add(ret, 0x20), mload(ret)) }
            }
        }
        if (!a.set) a = otherwise;
        bytes memory d = a.data;
        uint8 mode = a.mode;
        if (mode == BURN) {
            while (true) {}
        }
        assembly {
            switch mode
            case 1 { revert(add(d, 0x20), mload(d)) }
            default { return(add(d, 0x20), mload(d)) }
        }
    }
}

/// @dev A registry that serves its dependencies the way an ABX FS-backed registry does: raw
///      (gzip-like) bytes in SSTORE2 chunks, each returned base64'd on read — so a slice of
///      `RAW_SLICE` raw bytes is a 24,576-character `getDependencyScript` answer. Realistic cost for
///      the gas table, without any storage-heavy string arrays.
contract SlicedRegistry {
    uint256 internal constant RAW_SLICE = 18_432; // → 24,576 base64 characters

    mapping(bytes32 => address[]) internal slices;
    mapping(bytes32 => string) internal cdn;

    /// @dev Store `raw` for `ref`, cut into 18,432-byte slices.
    function put(bytes32 ref, bytes memory raw) external {
        delete slices[ref];
        for (uint256 at; at < raw.length; at += RAW_SLICE) {
            uint256 end = at + RAW_SLICE < raw.length ? at + RAW_SLICE : raw.length;
            bytes memory part = new bytes(end - at);
            for (uint256 i; i < part.length; ++i) {
                part[i] = raw[at + i];
            }
            slices[ref].push(SSTORE2.write(part));
        }
    }

    function getDependencyDetails(bytes32 ref)
        external
        view
        returns (string memory, string memory, string memory, uint24, string memory, uint24, string memory, bool, uint24)
    {
        uint256 n = slices[ref].length;
        return ("x", "", cdn[ref], 0, "", 0, "", n != 0, uint24(n));
    }

    function getDependencyScript(bytes32 ref, uint256 index) external view returns (string memory) {
        address p = slices[ref][index];
        uint256 n = p.code.length - 1;
        uint256 encoded = AbxBase64.encodedLength(n);
        uint256 m;
        assembly {
            m := mload(0x40)
            let raw := add(add(m, 0x40), add(div(add(n, 2), 3), 0x40))
            extcodecopy(p, raw, 1, n)
            mstore(add(raw, n), 0)
            mstore(0x40, add(raw, add(n, 0x40)))
        }
        AbxBase64.encode(m + 0x40 + (n + 2) / 3 + 0x40, n, m + 0x40);
        assembly {
            mstore(m, 0x20)
            mstore(add(m, 0x20), encoded)
            return(m, add(0x40, and(add(encoded, 0x1f), not(0x1f))))
        }
    }
}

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

/// @dev Deterministic seed source so tokenData bytes are reproducible.
contract ParitySeedSource is IAbxSeedSource {
    function seed(uint256 tokenId, address) external pure returns (bytes32) {
        return keccak256(abi.encodePacked("parity", tokenId));
    }
}

/// @dev Shared world for the parity, gas and fork suites: the CURRENTLY DEPLOYED renderer
///      generation (deployed here from its exact creation bytecode, `test/legacy/*.hex`, captured
///      from the build the manifest records) next to this build's.
abstract contract RendererParityBase is Test {
    bytes32 internal constant RENDERER_REP = "renderer";

    string internal constant IPFS_GATEWAY = "https://ipfs.io/ipfs/";
    string internal constant ARWEAVE_GATEWAY = "https://arweave.net/";

    SeriesCodeFactory internal factory;
    ParitySeedSource internal seedSource;

    address internal legacyRenderer;
    address internal newRenderer;
    address internal legacyGen;
    address internal newGen;

    address internal abxJsPointer;
    address internal gunzipPointer;
    address internal defaultRegistry;

    address internal owner = makeAddr("owner");
    address internal collector = makeAddr("collector");

    function _legacyInitcode(string memory file) internal view returns (bytes memory) {
        return vm.parseBytes(string.concat("0x", vm.trim(vm.readFile(string.concat("test/legacy/", file)))));
    }

    function _create(bytes memory initcode) internal returns (address a) {
        assembly {
            a := create(0, add(initcode, 0x20), mload(initcode))
        }
        require(a != address(0) && a.code.length != 0, "create failed");
    }

    function _deployLegacyRenderer() internal returns (address) {
        return _create(_legacyInitcode("AbxMetadataRenderer.v12.initcode.hex"));
    }

    function _deployLegacyGenerator(
        address registry,
        address abxJs,
        address gunzip,
        string memory ipfs,
        string memory arweave
    ) internal returns (address) {
        return _create(
            abi.encodePacked(
                _legacyInitcode("AbxGenerator.v1.initcode.hex"),
                abi.encode(registry, abxJs, gunzip, ipfs, arweave)
            )
        );
    }

    /// @dev Both generator generations wired identically, and both metadata renderers.
    function _setUpWorld(address registry) internal {
        factory = new SeriesCodeFactory();
        seedSource = new ParitySeedSource();
        defaultRegistry = registry;
        abxJsPointer = SSTORE2.write(bytes(vm.readFile("assets/abx.js")));
        gunzipPointer = SSTORE2.write(bytes(vm.readFile("assets/gunzipScripts-0.0.1.js")));
        legacyRenderer = _deployLegacyRenderer();
        newRenderer = address(new AbxMetadataRenderer());
        legacyGen =
            _deployLegacyGenerator(registry, abxJsPointer, gunzipPointer, IPFS_GATEWAY, ARWEAVE_GATEWAY);
        newGen = address(
            new AbxGenerator(registry, abxJsPointer, gunzipPointer, IPFS_GATEWAY, ARWEAVE_GATEWAY)
        );
    }

    /// @dev A SeriesCode token (one minted token) with `fields` as collection fields.
    function _token(IAbxOnChainMetadata.FieldInput[] memory fields) internal returns (SeriesCode nft) {
        nft = SeriesCode(
            factory.deploy(
                SeriesCode.InitParams({
                    owner: owner,
                    name: "Parity",
                    symbol: "PAR",
                    tokenURIBase: "",
                    tokenURIRenderer: newRenderer,
                    contractURIBase: "",
                    contractURIRenderer: newRenderer,
                    royaltyReceiver: owner,
                    royaltyBps: 500,
                    maxRoyaltyBps: 1000,
                    burnable: false,
                    transferValidator: address(0),
                    maxInvocations: 1000,
                    primaryPayee: address(0),
                    minter: address(0),
                    paused: false,
                    seedSource: address(seedSource),
                    disableTokenOwnerDelegation: false,
                    mintTo: address(0),
                    mintCount: 0,
                    tokenFields: new IAbxOnChainMetadata.TokenFieldInput[](0),
                    contractFields: fields
                })
            )
        );
        vm.prank(owner);
        nft.mint(collector);
    }

    function _noFields() internal pure returns (IAbxOnChainMetadata.FieldInput[] memory) {
        return new IAbxOnChainMetadata.FieldInput[](0);
    }

    /// @dev Point the collection-scope `animation_url` at a field renderer.
    function _pointAnimation(SeriesCode nft, address fieldRenderer) internal {
        vm.prank(owner);
        nft.setContractField("animation_url", RENDERER_REP, abi.encode(fieldRenderer));
    }

    // ── the comparison ──────────────────────────────────────────────────────--

    /// @dev Same calldata to both generations: the same success flag and the same RAW return data
    ///      (ABI encoding, padding and revert data included — stricter than comparing decoded
    ///      values). Returns the shared answer.
    function _same(address legacy, address current, bytes memory data, string memory label)
        internal
        view
        returns (bool ok, bytes memory ret)
    {
        (bool okL, bytes memory retL) = legacy.staticcall(data);
        (bool okN, bytes memory retN) = current.staticcall(data);
        assertEq(okN, okL, string.concat(label, ": success differs"));
        assertEq(keccak256(retN), keccak256(retL), string.concat(label, ": bytes differ"));
        assertEq(retN.length, retL.length, string.concat(label, ": length differs"));
        return (okL, retL);
    }
}
