// NFT image proxy for the marketplace grid. An NFT's image link is whatever
// its minter wrote on-chain; loading it straight from the visitor's browser
// would tell that host the visitor's IP (the portfolio's NFT modal only
// does that on an explicit click). Fetching it here instead keeps the
// visitor private, and the cache keeps the minter's host from seeing more
// than one request per image.
//
// Because the URL is attacker-controlled, the fetch is locked down:
// - https only (ipfs:// via a public gateway), default port only;
// - every hostname, including after each redirect, must resolve only to
//   public addresses (no loopback, private, link-local or ULA: no SSRF);
// - image/* only, at most 8 MB, 20 s;
// - served with a CSP sandbox and nosniff, so an SVG opened directly on our
//   origin can't run script.
import { lookup } from 'node:dns/promises'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { request as httpsRequest } from 'node:https'
import { dataDir } from '../db/database.js'
import { getMeta } from './meta.js'
import { imageCandidates, ipfsPathOf, isPublicIp, normalizeImageUrl } from './imageUrl.js'
import { catLocal } from '../mint/ipfs.js'
import { MAX_MEDIA_BYTES, sniffMedia } from '../mint/media.js'
import { classify, isFlagged, tinyThumbnail } from './nsfw.js'

const MAX_BYTES = 8 * 1024 * 1024
const TIMEOUT_MS = 20_000
const CACHE_DIR = join(dataDir, 'nft-images')
mkdirSync(CACHE_DIR, { recursive: true })

const failedUntil = new Map<string, number>()

// The address check happens inside the connection's own DNS lookup, so the
// IP that was checked is the IP connected to (no DNS-rebinding window
// between a check and a separate fetch).
function safeLookup(
  hostname: string,
  options: object,
  cb: (err: Error | null, address: string | { address: string; family: number }[], family?: number) => void,
): void {
  lookup(hostname, { all: true })
    .then((addrs) => {
      if (addrs.length === 0 || !addrs.every((a) => isPublicIp(a.address))) return cb(new Error('host is not public'), '')
      if ((options as { all?: boolean }).all) cb(null, addrs)
      else cb(null, addrs[0].address, addrs[0].family)
    })
    .catch((err) => cb(err as Error, ''))
}

function getOnce(url: URL): Promise<{ status: number; location: string | null; type: string; body: Buffer | null }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      { method: 'GET', lookup: safeLookup as never, headers: { Accept: 'image/*', 'User-Agent': 'ergo-hub-image-proxy' }, timeout: TIMEOUT_MS },
      (res) => {
        const status = res.statusCode ?? 0
        if (status >= 300 && status < 400) {
          res.resume()
          return resolve({ status, location: res.headers.location ?? null, type: '', body: null })
        }
        const type = String(res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
        if (status !== 200 || !type.startsWith('image/') || Number(res.headers['content-length'] ?? 0) > MAX_BYTES) {
          res.destroy()
          return reject(new Error(`unusable response (${status}, ${type})`))
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (c: Buffer) => {
          size += c.length
          if (size > MAX_BYTES) res.destroy(new Error('too large'))
          else chunks.push(c)
        })
        res.on('end', () => resolve({ status, location: null, type, body: Buffer.concat(chunks) }))
        res.on('error', reject)
      },
    )
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })
}

async function download(start: URL): Promise<{ type: string; body: Buffer }> {
  let url = start
  for (let hop = 0; hop < 4; hop++) {
    const res = await getOnce(url)
    if (res.body) return { type: res.type, body: res.body }
    const next = res.location ? normalizeImageUrl(new URL(res.location, url).toString()) : null
    if (!next) throw new Error('bad redirect')
    url = next
  }
  throw new Error('too many redirects')
}

const inFlight = new Map<string, Promise<{ type: string; body: Buffer } | null>>()

export async function getNftImage(tokenId: string): Promise<{ type: string; body: Buffer } | null> {
  const file = join(CACHE_DIR, tokenId)
  if (existsSync(file) && existsSync(`${file}.type`)) {
    return { type: readFileSync(`${file}.type`, 'utf8'), body: readFileSync(file) }
  }
  if ((failedUntil.get(tokenId) ?? 0) > Date.now()) return null
  let p = inFlight.get(tokenId)
  if (!p) {
    p = (async () => {
      const meta = await getMeta(tokenId)
      const urls = meta?.image ? imageCandidates(meta.image) : []
      if (!urls.length) throw new Error('no usable image link')
      let img: { type: string; body: Buffer } | null = null
      // Media hosted on our own IPFS node: read from it, not a gateway.
      const ipfsPath = meta?.image ? ipfsPathOf(meta.image) : null
      const local = ipfsPath ? await catLocal(ipfsPath, MAX_MEDIA_BYTES) : null
      const localType = local ? sniffMedia(local) : null
      if (local && localType?.kind === 'image') img = { type: localType.mime, body: local }
      for (const url of img ? [] : urls) {
        img = await download(url).catch(() => null)
        if (img) break
      }
      if (!img) throw new Error('every source failed')
      writeFileSync(file, img.body)
      writeFileSync(`${file}.type`, img.type)
      return img
    })()
      .catch(() => {
        failedUntil.set(tokenId, Date.now() + 60 * 60_000)
        return null
      })
      .finally(() => inFlight.delete(tokenId))
    inFlight.set(tokenId, p)
  }
  return p
}

// What the image endpoint serves: the image, classified on first use (see
// nft/nsfw.ts); a flagged one comes back as a tiny blurred-looking
// thumbnail unless `reveal` is set.
export async function getServableImage(tokenId: string, reveal: boolean): Promise<{ type: string; body: Buffer; flagged: boolean } | null> {
  const img = await getNftImage(tokenId)
  if (!img) return null
  let flagged = isFlagged(tokenId)
  if (flagged == null) flagged = (await classify(tokenId, img.body))?.flagged ?? false
  if (!flagged || reveal) return { ...img, flagged }
  const thumbFile = join(CACHE_DIR, `${tokenId}.thumb.png`)
  if (existsSync(thumbFile)) return { type: 'image/png', body: readFileSync(thumbFile), flagged }
  const thumb = await tinyThumbnail(img.body)
  if (!thumb) return null // never fall back to the real image
  writeFileSync(thumbFile, thumb)
  return { type: 'image/png', body: thumb, flagged }
}

// Classifies listed NFTs' images in the background, one at a time, so
// cards can carry the sensitive label before anyone opens them.
const backfillQueue: string[] = []
let backfilling = false
export function queueNsfwCheck(tokenIds: string[]): void {
  for (const id of tokenIds) if (isFlagged(id) == null && !backfillQueue.includes(id)) backfillQueue.push(id)
  if (backfilling) return
  backfilling = true
  void (async () => {
    try {
      while (backfillQueue.length) {
        const id = backfillQueue.shift()!
        if (isFlagged(id) != null) continue
        await getServableImage(id, false).catch(() => null)
        await new Promise((r) => setTimeout(r, 500))
      }
    } finally {
      backfilling = false
    }
  })()
}

// ---- media by link (drop items not minted yet) ----
// Only IPFS and arweave.net links: the drop pages show items before they
// are NFTs, so there is no token id to key them by. Cached and classified
// like NFT images, under the link's hash.
const MEDIA_LINK = /^(ipfs:\/\/[A-Za-z0-9]{46,100}(\/[A-Za-z0-9._\- ]{1,200})*|https:\/\/arweave\.net\/[A-Za-z0-9_-]{43})$/
export const isMediaLink = (uri: string) => MEDIA_LINK.test(uri)

export async function getServableMedia(uri: string, reveal: boolean): Promise<{ type: string; body: Buffer; flagged: boolean } | null> {
  if (!isMediaLink(uri)) return null
  const key = `media-${createHash('sha256').update(uri).digest('hex')}`
  const file = join(CACHE_DIR, key)
  let img: { type: string; body: Buffer } | null = null
  if (existsSync(file) && existsSync(`${file}.type`)) img = { type: readFileSync(`${file}.type`, 'utf8'), body: readFileSync(file) }
  else {
    if ((failedUntil.get(key) ?? 0) > Date.now()) return null
    const ipfsPath = ipfsPathOf(uri)
    const local = ipfsPath ? await catLocal(ipfsPath, MAX_MEDIA_BYTES) : null
    const localType = local ? sniffMedia(local) : null
    if (local && localType?.kind === 'image') img = { type: localType.mime, body: local }
    for (const url of img ? [] : imageCandidates(uri)) {
      img = await download(url).catch(() => null)
      if (img) break
    }
    if (!img) {
      failedUntil.set(key, Date.now() + 60 * 60_000)
      return null
    }
    writeFileSync(file, img.body)
    writeFileSync(`${file}.type`, img.type)
  }
  let flagged = isFlagged(key)
  if (flagged == null) flagged = (await classify(key, img.body))?.flagged ?? false
  if (!flagged || reveal) return { ...img, flagged }
  const thumb = await tinyThumbnail(img.body)
  return thumb ? { type: 'image/png', body: thumb, flagged } : null
}
