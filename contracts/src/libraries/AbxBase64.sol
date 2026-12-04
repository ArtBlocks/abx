// SPDX-License-Identifier: LGPL-3.0-only
//
// The encoder below is ported verbatim from ABX FS (github.com/ArtBlocks/abxfs,
// packages/contracts-companion/src/FileDataReader.sol `_encodeBase64`, commit 74cf3b2),
// Copyright (c) 2026 Art Blocks, Inc., MIT License. The only change is the library wrapper and
// the pragma; the word arithmetic is unmodified.
pragma solidity 0.8.28;

/// @title AbxBase64 — RFC 4648 base64 (standard alphabet, padded), 24 bytes per step
/// @notice The renderers' hot base64 path. Solady's `Base64.encode` spends about 155 gas per 3 input
///         bytes on a table lookup per character; this turns 24 bytes into 32 characters in one word,
///         by arithmetic, with no table, for about a third of that. The output is the same bytes as
///         Solady's encoder for every input — `test/AbxBase64.t.sol` checks it exhaustively (every
///         six-bit value at every position of a step, every single set bit, every length to 1,000,
///         in place and out of place) and by fuzzing.
/// @dev Only memory addresses go in and nothing is allocated: the callers lay the bytes out first
///      (in place inside the buffer they return, or from a separate source) and then encode.
library AbxBase64 {
    /// @dev The encoded length of `size` bytes: `4 * ceil(size / 3)`.
    function encodedLength(uint256 size) internal pure returns (uint256) {
        return ((size + 2) / 3) << 2;
    }

    /// @dev Base64-encodes (RFC 4648, padded) the `size` bytes at `src` to `dst`, front to back, and
    ///      zeroes the word after the encoding. Each step turns 24 bytes into 32 characters in one
    ///      word, by arithmetic, with no table:
    ///
    ///      1. Spread. The 24 bytes are 32 six-bit values `v`, the first in the high bits. Five steps
    ///         move value `j` to the low six bits of byte `j`: the high 16 values up 32 bits, then in
    ///         each 128-bit lane the high 8 up 16, then 4 up 8, 2 up 4 and 1 up 2. A step moves the
    ///         bits under a mask `m` up `d` places by adding `(x & m) * (2^d - 1)`, which is
    ///         `x - (x & m) + ((x & m) << d)`; the bits it moves land on zeros and stay below bit 256.
    ///      2. Map. Byte `j` becomes `v + 65 + 6[v >= 26] - 75[v >= 52] - 15[v >= 62] + 3[v >= 63]`:
    ///         `A`-`Z`, `a`-`z`, `0`-`9`, `+`, `/`. `[v >= t]` is bit 7 of `v + 128 - t`, which is at
    ///         most 165, so those additions carry nothing between bytes; for `v >= 62`, `[v >= 63]` is
    ///         bit 0 of `v`. The sum's bytes are each a character (43 to 122), so the word holds
    ///         exactly those bytes, whatever the order of its terms.
    ///
    ///      Writes: whole words from `dst` to one word past the encoding's end (`dst +
    ///      encodedLength(size) + 32`), nothing before `dst`. Reads: whole words from `src` up to 32
    ///      bytes past the data. The callers must guarantee two things:
    ///
    ///      - **The byte at `src + size` is zero** when `size % 3 != 0` (the last group's missing
    ///        bits are read from it). Bytes beyond it only reach characters past the encoding's end,
    ///        which the padding and the zeroed word overwrite.
    ///      - **No write reaches a byte before it is read.** Either the two ranges are disjoint, or
    ///        the encoding is in place: `src` lies at least `ceil(size / 3) + 64` bytes past `dst`.
    ///        Step `k` loads the word at `src + 24k` and writes the 32 bytes at `dst + 32k`; the
    ///        writes before it end at `dst + 32k`, which is at most `src + 24k` because
    ///        `8k < size / 3 <= ceil(size / 3)` for every step `k < ceil(size / 24)`.
    ///
    ///      `size == 0` writes nothing at all (not even the zero word).
    function encode(uint256 src, uint256 size, uint256 dst) internal pure {
        assembly ("memory-safe") {
            if size {
                let end := add(dst, shl(2, div(add(size, 2), 3)))
                let ptr := dst
                let data := src
                for {} 1 {} {
                    let x := shr(64, mload(data))
                    // Spread.
                    x := add(
                        x,
                        mul(
                            and(x, 0x0000000000000000ffffffffffffffffffffffff000000000000000000000000),
                            0xffffffff
                        )
                    )
                    x := add(
                        x,
                        mul(
                            and(x, 0x00000000ffffffffffff00000000000000000000ffffffffffff000000000000),
                            0xffff
                        )
                    )
                    x := add(
                        x,
                        mul(
                            and(x, 0x0000ffffff0000000000ffffff0000000000ffffff0000000000ffffff000000),
                            0xff
                        )
                    )
                    x := add(
                        x,
                        mul(
                            and(x, 0x00fff00000fff00000fff00000fff00000fff00000fff00000fff00000fff000),
                            0xf
                        )
                    )
                    x := add(
                        x,
                        mul(
                            and(x, 0x0fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc00fc0),
                            0x3
                        )
                    )
                    // Map. `[v >= 26]`, `[v >= 52]` and `[v >= 62]` in bit 0 of each byte; `[v >= 63]`
                    // is `ge62 & v`.
                    let ge26 :=
                        shr(
                            7,
                            and(
                                add(x, 0x6666666666666666666666666666666666666666666666666666666666666666),
                                0x8080808080808080808080808080808080808080808080808080808080808080
                            )
                        )
                    let ge52 :=
                        shr(
                            7,
                            and(
                                add(x, 0x4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c4c),
                                0x8080808080808080808080808080808080808080808080808080808080808080
                            )
                        )
                    let ge62 :=
                        shr(
                            7,
                            and(
                                add(x, 0x4242424242424242424242424242424242424242424242424242424242424242),
                                0x8080808080808080808080808080808080808080808080808080808080808080
                            )
                        )
                    mstore(
                        ptr,
                        sub(
                            add(
                                x,
                                add(
                                    0x4141414141414141414141414141414141414141414141414141414141414141,
                                    add(mul(ge26, 6), mul(and(ge62, x), 3))
                                )
                            ),
                            add(mul(ge52, 75), mul(ge62, 15))
                        )
                    )
                    ptr := add(ptr, 0x20)
                    if iszero(lt(ptr, end)) { break }
                    data := add(data, 24)
                }
                // `o = [0, 2, 1][size % 3]` padding characters at the encoding's end; then the word
                // after it is zeroed, which clears the last step's extra characters and pads the
                // encoding to a whole word.
                let o := div(2, mod(size, 3))
                mstore(sub(end, o), shl(240, 0x3d3d))
                mstore(end, 0)
            }
        }
    }
}
