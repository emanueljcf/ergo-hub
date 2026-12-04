// Who minted an NFT, as a stable key for grouping collections: the owner
// of its issuer box. A plain wallet (P2PK) is identified by its address.
// Many collections are minted through a per-buyer proxy contract instead,
// so every NFT's issuer box has a different address but the same script
// with different constants: e.g. 28 Crypto Stonks, 28 addresses, one
// script template (checked 2026-12-04). Those are identified by
// "script:" + a hash of the template.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { ergoTreeToAddress } from '../ergo/address.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const cache = new Map<string, string>()

export function minterKeyOf(issuerTree: string): string {
  const hit = cache.get(issuerTree)
  if (hit) return hit
  let key: string
  if (/^0008cd[0-9a-f]{66}$/i.test(issuerTree)) key = ergoTreeToAddress(issuerTree, 1)
  else {
    try {
      const template = Buffer.from(w.ErgoTree.from_base16_bytes(issuerTree).template_bytes()).toString('hex')
      key = `script:${createHash('sha256').update(template).digest('hex').slice(0, 16)}`
    } catch {
      key = ergoTreeToAddress(issuerTree, 3)
    }
  }
  if (cache.size > 50_000) cache.clear()
  cache.set(issuerTree, key)
  return key
}

// The issuer box's own address, for "minted by" links.
export const issuerAddressOf = (issuerTree: string) => ergoTreeToAddress(issuerTree, issuerTree.startsWith('0008cd') ? 1 : 3)
