import blake from 'blakejs'

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function base58encode(bytes: Uint8Array): string {
  const digits = [0]
  for (const byte of bytes) {
    let carry = byte
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8
      digits[j] = carry % 58
      carry = (carry / 58) | 0
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = (carry / 58) | 0
    }
  }
  let leadingZeros = 0
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) leadingZeros++
  return '1'.repeat(leadingZeros) + digits.reverse().map((d) => BASE58_ALPHABET[d]).join('')
}

function base58decode(input: string): Buffer {
  let bytes = [0]
  for (const char of input) {
    const value = BASE58_ALPHABET.indexOf(char)
    if (value === -1) throw new Error(`invalid base58 character: ${char}`)
    let carry = value
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58
      bytes[j] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  let leadingZeros = 0
  for (let i = 0; i < input.length && input[i] === '1'; i++) leadingZeros++
  return Buffer.concat([Buffer.alloc(leadingZeros, 0), Buffer.from(bytes.reverse())])
}

// Ergo address types (EIP-3): 0x01 P2PK, 0x02 P2SH, 0x03 P2S. Mainnet
// network prefix is 0, so the leading byte is just the address type.
export type ErgoAddressType = 1 | 2 | 3

// The inverse of ergoTreeToAddress's encoding step — reads back just the
// address-type byte (P2PK/P2SH/P2S) without needing the original
// ErgoTree. This is what tells apart a real end-user wallet (P2PK) from a
// smart-contract-held balance (P2S/P2SH: AMM pools, bridge vaults, bank
// reserves, staking/lending contracts, ...) purely from the address
// string — no ErgoTree parsing needed, so it doesn't hit the sigma-state
// version ceiling that ruled out full script interpretation elsewhere in
// this codebase. Returns null for malformed input rather than throwing,
// since this runs over addresses pulled from box data we don't control.
//
// Memoized: /api/prices re-classifies every holder of every token each
// 15s, and the base58 decode was ~9% of backend CPU (profiled 2026-12-03)
// for the same few thousand addresses. Bounded so it can't grow forever.
const addressTypeCache = new Map<string, ErgoAddressType | null>()
const ADDRESS_TYPE_CACHE_MAX = 200_000

export function decodeErgoAddressType(address: string): ErgoAddressType | null {
  const hit = addressTypeCache.get(address)
  if (hit !== undefined) return hit
  const type = decodeAddressTypeUncached(address)
  if (addressTypeCache.size >= ADDRESS_TYPE_CACHE_MAX) addressTypeCache.clear()
  addressTypeCache.set(address, type)
  return type
}

function decodeAddressTypeUncached(address: string): ErgoAddressType | null {
  try {
    const decoded = base58decode(address)
    if (decoded.length < 5) return null // prefix byte + at least 4-byte checksum
    const prefixByte = decoded[0]
    // Mainnet network prefix is 0, so the prefix byte IS the address type.
    if (prefixByte === 1 || prefixByte === 2 || prefixByte === 3) return prefixByte
    return null
  } catch {
    return null
  }
}

// Derives an Ergo mainnet address from a raw serialized ErgoTree (hex).
// P2PK is a shortcut: the address content is just the 33-byte group
// element (the tree bytes minus the 3-byte ProveDlog header 00 08 cd), not
// the full tree. P2S uses the full serialized tree bytes as-is. We only
// ever need P2S here (contract addresses from ergo-address-labels), but
// P2PK is implemented too since it's what validated the encoding logic
// against a known real address/ergoTree pair.
export function ergoTreeToAddress(ergoTreeHex: string, addressType: ErgoAddressType = 3): string {
  const treeBytes = Buffer.from(ergoTreeHex, 'hex')
  const contentBytes = addressType === 1 ? treeBytes.subarray(3) : treeBytes
  const prefixByte = Buffer.from([addressType])
  const content = Buffer.concat([prefixByte, contentBytes])
  const hash = Buffer.from(blake.blake2b(content, undefined, 32))
  const checksum = hash.subarray(0, 4)
  return base58encode(Buffer.concat([content, checksum]))
}

// The inverse of ergoTreeToAddress for P2PK and P2S mainnet addresses: the
// serialized ErgoTree (hex) an output to this address must carry. Null for
// anything else (P2SH, testnet, a bad checksum). Used to build Rosen lock
// boxes (prices/rosen.ts).
export function addressToErgoTree(address: string): string | null {
  let decoded: Buffer
  try {
    decoded = base58decode(address)
  } catch {
    return null
  }
  if (decoded.length < 5) return null
  const content = decoded.subarray(0, decoded.length - 4)
  const checksum = decoded.subarray(decoded.length - 4)
  const expected = Buffer.from(blake.blake2b(content, undefined, 32)).subarray(0, 4)
  if (!checksum.equals(expected)) return null
  const body = content.subarray(1).toString('hex')
  if (content[0] === 1) return `0008cd${body}`
  if (content[0] === 3) return body
  return null
}

// Raw base58 → hex, for contract constants written with fromBase58(…) in
// ErgoScript (e.g. SkyHarbor's service fee ErgoTree), which are bytes, not
// addresses: no prefix byte, no checksum.
export function base58ToHex(input: string): string {
  return base58decode(input).toString('hex')
}
