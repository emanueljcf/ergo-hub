// Pure checks for the NFT image proxy (nft/image.ts), split out so tests
// can import them without the proxy's cache directory and network code.
import { isIP } from 'node:net'

export function normalizeImageUrl(raw: string): URL | null {
  const s = raw.trim()
  const ipfs = s.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i)
  try {
    const url = new URL(ipfs ? `https://ipfs.io/ipfs/${ipfs[1]}` : s)
    if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

export function isPublicIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127) return false
    if (a === 100 && b >= 64 && b <= 127) return false // CGNAT
    if (a === 169 && b === 254) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a >= 224) return false // multicast, reserved
    return true
  }
  const v6 = ip.toLowerCase()
  if (v6 === '::' || v6 === '::1') return false
  if (v6.startsWith('fc') || v6.startsWith('fd')) return false // ULA
  if (v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb')) return false // link-local
  if (v6.startsWith('::ffff:')) return isPublicIp(v6.slice(7))
  return true
}


// Public IPFS gateways, tried in order. ipfs.io, dweb.link, w3s.link and
// nftstorage.link all answered 429 (rate limited) to this server on
// 2026-12-04; these two served the same image fine.
export const IPFS_GATEWAYS = ['https://ipfs.filebase.io/ipfs/', 'https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/']

// Every URL worth trying for an image link: an IPFS link (ipfs://… or any
// gateway's /ipfs/… path) through each gateway, anything else as-is.
export function ipfsPathOf(raw: string): string | null {
  const s = raw.trim()
  const scheme = s.match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/i)
  if (scheme) return scheme[1]
  const gateway = s.match(/^https:\/\/[^/]+\/ipfs\/(.+)$/i)
  return gateway ? gateway[1] : null
}

export function imageCandidates(raw: string): URL[] {
  const s = raw.trim()
  const ipfsPath = ipfsPathOf(s)
  const urls = ipfsPath ? IPFS_GATEWAYS.map((g) => g + ipfsPath) : [s]
  return urls.map((u) => normalizeImageUrl(u)).filter((u): u is URL => u != null)
}
