// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Base64} from "solady/utils/Base64.sol";
import {AbxBase64} from "../src/libraries/AbxBase64.sol";

/// @dev Runs {AbxBase64.encode} in the two layouts the renderers use, with everything around the
///      encoding pre-filled with junk (all ones) so that a read of any byte but the data (and the one
///      zero byte after it), or a write outside the encoding's words, shows:
///
///      - in place: the data `ceil(n / 3) + 64` bytes into the space its encoding fills (how the
///        bootstrap tag and the outer `data:application/json` base64 are built);
///      - out of place: the data elsewhere, followed by junk except the single zero byte the encoder
///        needs (how a `data:` payload is encoded into its place in the JSON).
///
///      Ported from ABX FS's `FileDataReaderBase64.t.sol` (github.com/ArtBlocks/abxfs, commit 74cf3b2,
///      MIT), which tests the same encoder inside the reader's own allocator.
contract AbxBase64Harness {
    /// @return encoded the encoding.
    /// @return clean whether the encoder left everything else alone: scratch space, the free memory
    ///         pointer, the zero slot, the length word before the encoding, and the four words past
    ///         the region; and whether it zeroed the word after a nonempty encoding.
    function encodeInPlace(bytes memory data) external pure returns (bytes memory encoded, bool clean) {
        uint256 size = data.length;
        uint256 outLength = AbxBase64.encodedLength(size);
        uint256 out;
        uint256 at;
        uint256 end;
        assembly {
            out := add(mload(0x40), 0x20)
            at := add(out, add(div(add(size, 2), 3), 0x40))
            end := add(out, add(and(add(outLength, 0x1f), not(0x1f)), 0x20))
            let dataEnd := add(add(at, size), 0x20)
            if gt(dataEnd, end) { end := dataEnd }
            mstore(0x40, end)
            for { let p := out } lt(p, add(end, 0x80)) { p := add(p, 0x20) } { mstore(p, not(0)) }
            mstore(sub(out, 0x20), outLength)
            for { let i := 0 } lt(i, size) { i := add(i, 1) } {
                mstore8(add(at, i), byte(0, mload(add(add(data, 0x20), i))))
            }
            mstore(add(at, size), 0)
            mstore(0x00, 0x5c5c5c5c)
            mstore(0x20, 0xa5a5a5a5)
        }
        AbxBase64.encode(at, size, out);
        assembly {
            clean := and(eq(mload(0x00), 0x5c5c5c5c), eq(mload(0x20), 0xa5a5a5a5))
            clean := and(clean, and(eq(mload(0x40), end), iszero(mload(0x60))))
            clean := and(clean, eq(mload(sub(out, 0x20)), outLength))
            if size { clean := and(clean, iszero(mload(add(out, outLength)))) }
            for { let p := end } lt(p, add(end, 0x80)) { p := add(p, 0x20) } {
                clean := and(clean, eq(mload(p), not(0)))
            }
            encoded := sub(out, 0x20)
        }
    }

    /// @dev Out of place: the source is followed by ONE zero byte and then junk; the destination
    ///      region is junk, and everything past its last word must stay junk.
    function encodeOutOfPlace(bytes memory data) external pure returns (bytes memory encoded, bool clean) {
        uint256 size = data.length;
        uint256 outLength = AbxBase64.encodedLength(size);
        uint256 src;
        uint256 out;
        uint256 end;
        assembly {
            src := mload(0x40)
            // the source and the byte after it, then 64 bytes of junk
            for { let p := src } lt(p, add(add(src, size), 0x60)) { p := add(p, 0x20) } { mstore(p, not(0)) }
            for { let i := 0 } lt(i, size) { i := add(i, 1) } {
                mstore8(add(src, i), byte(0, mload(add(add(data, 0x20), i))))
            }
            mstore8(add(src, size), 0)
            out := add(and(add(add(src, size), 0x7f), not(0x1f)), 0x20)
            end := add(out, add(and(add(outLength, 0x1f), not(0x1f)), 0x20))
            mstore(0x40, end)
            for { let p := out } lt(p, add(end, 0x80)) { p := add(p, 0x20) } { mstore(p, not(0)) }
            mstore(sub(out, 0x20), outLength)
        }
        AbxBase64.encode(src, size, out);
        assembly {
            clean := and(eq(mload(0x40), end), iszero(mload(0x60)))
            clean := and(clean, eq(mload(sub(out, 0x20)), outLength))
            if size { clean := and(clean, iszero(mload(add(out, outLength)))) }
            for { let p := end } lt(p, add(end, 0x80)) { p := add(p, 0x20) } {
                clean := and(clean, eq(mload(p), not(0)))
            }
            // the source is only read
            for { let i := 0 } lt(i, size) { i := add(i, 1) } {
                clean := and(clean, eq(byte(0, mload(add(src, i))), byte(0, mload(add(add(data, 0x20), i)))))
            }
            encoded := sub(out, 0x20)
        }
    }

    /// @dev Gas of {AbxBase64.encode} alone (in place), and of Solady's `Base64.encode` on the same bytes.
    function gasOf(bytes memory data) external view returns (uint256 ours, uint256 solady) {
        uint256 size = data.length;
        uint256 out;
        uint256 at;
        assembly {
            out := add(mload(0x40), 0x20)
            at := add(out, add(div(add(size, 2), 3), 0x40))
            let end := add(add(at, size), 0x40)
            for { let i := 0 } lt(i, size) { i := add(i, 0x20) } {
                mstore(add(at, i), mload(add(add(data, 0x20), i)))
            }
            mstore(add(at, size), 0)
            mstore(0x40, end)
            mstore(sub(end, 0x20), 0) // touch the end, so the count pays no expansion
        }
        uint256 g = gasleft();
        AbxBase64.encode(at, size, out);
        ours = g - gasleft();
        g = gasleft();
        Base64.encode(data);
        solady = g - gasleft();
    }
}

/// {AbxBase64} against Solady's `Base64.encode`, in place and out of place. It encodes 24 bytes per
/// step by word arithmetic (a five-step bit spread, then a per-byte map with no table), so these cover
/// each part exhaustively: every six-bit value at every position of a step (the map, from every byte of
/// the word), every single set bit (the spread, which only moves bits), and every length to 1,000 (the
/// last step and the padding).
contract AbxBase64Test is Test {
    AbxBase64Harness internal harness;

    function setUp() public {
        harness = new AbxBase64Harness();
    }

    function check(bytes memory data) internal view {
        string memory expected = Base64.encode(data);
        (bytes memory encoded, bool clean) = harness.encodeInPlace(data);
        assertTrue(clean, "in place: memory outside the encoding changed");
        assertEq(string(encoded), expected, "in place: differs from Solady's Base64.encode");
        (encoded, clean) = harness.encodeOutOfPlace(data);
        assertTrue(clean, "out of place: memory outside the encoding changed");
        assertEq(string(encoded), expected, "out of place: differs from Solady's Base64.encode");
    }

    /// @dev The 24 bytes whose 32 six-bit values are all `background` but value `j`, which is `v`
    ///      (`j == 32`: none).
    function step(uint256 v, uint256 j, uint256 background) internal pure returns (bytes memory) {
        uint256 bits;
        for (uint256 k; k < 32; k++) {
            bits = (bits << 6) | (k == j ? v : background);
        }
        return abi.encodePacked(uint192(bits));
    }

    /// Every character from every byte of a step's word: value `v` at position `j` over a background of
    /// zeros and of ones, and in every position at once.
    function test_everyValueAtEveryPosition() public view {
        for (uint256 v; v < 64; v++) {
            check(step(0, 32, v));
            for (uint256 j; j < 32; j++) {
                check(step(v, j, 0));
                check(step(v, j, 63));
            }
        }
    }

    /// Each of a step's 192 bits alone, as the only step and as the second of three (the third partial).
    function test_everySingleBit() public view {
        for (uint256 i; i < 192; i++) {
            check(abi.encodePacked(uint192(1 << i)));
            check(abi.encodePacked(bytes24(0), uint192(1 << i), bytes2(0)));
            check(abi.encodePacked(bytes24(~uint192(0)), ~uint192(1 << i), bytes1(0xff)));
        }
    }

    /// Every length from 0 to 1,000: every remainder modulo 3 (the padding) and 24 (how much of the last
    /// step is data), over up to 42 steps, with the in-place margin smallest for the shortest.
    function test_everyLengthTo1000() public view {
        bytes memory all = _deterministic(1000, "every length");
        for (uint256 n; n <= 1000; n++) {
            check(_prefix(all, n));
        }
        bytes memory ones = new bytes(1000);
        for (uint256 n; n < 1000; n++) {
            ones[n] = 0xff;
        }
        for (uint256 n; n <= 100; n++) {
            check(_prefix(ones, n));
        }
    }

    function test_encodedLength() public pure {
        for (uint256 n; n < 100; n++) {
            assertEq(AbxBase64.encodedLength(n), 4 * ((n + 2) / 3));
        }
    }

    function testFuzz_matchesSolady(bytes memory data) public view {
        check(data);
    }

    function testFuzz_longInputs(uint256 seed, uint256 length) public view {
        length = bound(length, 0, 40_000);
        bytes memory data = new bytes(length);
        for (uint256 i; i < length; i += 32) {
            bytes32 w = keccak256(abi.encode(seed, i));
            assembly ("memory-safe") {
                mstore(add(add(data, 0x20), i), w)
            }
        }
        assembly ("memory-safe") {
            mstore(add(add(data, 0x20), length), 0)
        }
        check(data);
    }

    /// The encoder against Solady's loop on 30,000 bytes: at most a third of its gas.
    function test_encoderGas() public {
        bytes memory data = _deterministic(30_000, "gas");
        (uint256 ours, uint256 solady) = harness.gasOf(data);
        emit log_named_uint("AbxBase64.encode, 30,000 bytes", ours);
        emit log_named_uint("Solady Base64.encode, 30,000 bytes", solady);
        assertLt(ours * 3, solady, "at most a third of Solady's");
        assertLt(ours, data.length * 16, "under 16 gas per byte");
    }

    function _deterministic(uint256 n, string memory salt) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; i += 32) {
            bytes32 w = keccak256(abi.encode(salt, i));
            for (uint256 j; j < 32 && i + j < n; ++j) {
                out[i + j] = w[j];
            }
        }
    }

    function _prefix(bytes memory b, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i; i < n; ++i) {
            out[i] = b[i];
        }
    }
}
