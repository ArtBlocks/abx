// SPDX-License-Identifier: LGPL-3.0-only
pragma solidity 0.8.28;

/// @title AbxMem — memory moves and exact ABI return checks for the renderers' assembly paths
/// @notice Two small tools the renderers use to build each output once, in place:
///
///         - {move}: a `memmove` through the identity precompile (address 4, present on every EVM
///           chain since Frontier). It costs `15 + 3` gas per word plus one warm call, against a
///           ~30-gas-per-word `mload`/`mstore` loop, and it is overlap-safe in both directions
///           because the precompile reads its whole input before it writes any output. It is the
///           `paris`-compatible stand-in for `MCOPY`.
///         - {dynamicReturn}: the exact check Solidity's ABI decoder runs on a `bytes` / `string`
///           member of an external call's return data, applied to `returndata` in place — so a
///           renderer can copy a foreign payload once, straight to where it belongs, and still
///           accept and refuse exactly what a typed call would.
library AbxMem {
    /// @dev Copy `len` bytes from `src` to `dst` (any overlap) and return `dst + len`. Reverts (empty
    ///      data) only if the precompile call fails, which it does solely for want of gas — the same
    ///      place a copy loop would have run out.
    function move(uint256 dst, uint256 src, uint256 len) internal view returns (uint256 end) {
        assembly ("memory-safe") {
            if len {
                if iszero(staticcall(gas(), 4, src, len, dst, len)) { revert(0, 0) }
            }
            end := add(dst, len)
        }
    }

    /// @dev Locate the `bytes` / `string` whose head word sits at `head` in the current return data,
    ///      checking it exactly as Solidity 0.8.28's ABI decoder checks a dynamic member it decodes
    ///      from an external call's return data (`abi_decode_t_bytes_memory_ptr_fromMemory`):
    ///
    ///      - return data shorter than `minSize` (the tuple's head) → empty revert;
    ///      - offset past `2^64 - 1` → empty revert;
    ///      - no room for the length word (`offset + 31 >= returndatasize`) → empty revert;
    ///      - length past `2^64 - 1`, or a length whose allocation would carry the free memory
    ///        pointer past `2^64 - 1` → `Panic(0x41)`;
    ///      - body past the end of the return data → empty revert.
    ///
    ///      The allocation check uses THIS contract's free memory pointer, as the decoder uses its
    ///      own. Where the two contracts' memory stands differs — a typed call has already copied
    ///      the whole return data, so the difference can be megabytes — and for a length that close
    ///      to `2^64` one can panic where the other reverts empty. Such a length always fails the
    ///      bounds check as well, so the outcome — a revert — is the same either way; only the
    ///      revert data can differ, and only for lengths in that window.
    ///
    ///      Never reads past the return data (a `returndatacopy` beyond it would be an exceptional
    ///      halt, not a revert).
    /// @return off where the body starts in the return data.
    /// @return len the body's length.
    function dynamicReturn(uint256 head, uint256 minSize)
        internal
        pure
        returns (uint256 off, uint256 len)
    {
        assembly ("memory-safe") {
            let rds := returndatasize()
            if lt(rds, minSize) { revert(0, 0) }
            returndatacopy(0x00, head, 0x20)
            let o := mload(0x00)
            if gt(o, 0xffffffffffffffff) { revert(0, 0) }
            if iszero(lt(add(o, 0x1f), rds)) { revert(0, 0) }
            returndatacopy(0x00, o, 0x20)
            len := mload(0x00)
            // `array_allocation_size` then `finalize_allocation`: round up, add the length word,
            // and the new free memory pointer must stay within 64 bits
            if or(
                gt(len, 0xffffffffffffffff),
                gt(add(mload(0x40), add(and(add(len, 0x1f), not(0x1f)), 0x20)), 0xffffffffffffffff)
            ) {
                mstore(0x00, 0x4e487b71) // `Panic(uint256)`
                mstore(0x20, 0x41)
                revert(0x1c, 0x24)
            }
            off := add(o, 0x20)
            if gt(add(off, len), rds) { revert(0, 0) }
        }
    }

    /// @dev Bubble the current return data as a revert — what a failed typed external call does.
    function bubble() internal pure {
        assembly ("memory-safe") {
            let m := mload(0x40)
            returndatacopy(m, 0, returndatasize())
            revert(m, returndatasize())
        }
    }
}
