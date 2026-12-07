---
"@artblocks/abx-sdk": patch
"@artblocks/abx-cli": patch
---

CLI users and SDK callers receive text for 20-byte hexadecimal addresses in inline traits. The parser preserves casing and leading zeros and continues to infer numbers for decimals and short hex values.
