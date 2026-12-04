// Uploading a file to Arweave through Turbo's (ArDrive) free tier, with no
// SDK: an ANS-104 data item signed with a throwaway RSA key made by the
// browser's WebCrypto, posted to Turbo. Free for items up to ~105 KB, about
// 10 MB in total per internet connection (Turbo's /info, checked
// 2026-12-04), so it runs in the creator's browser, not on our server.
//
// ANS-104: https://github.com/ArweaveTeam/arweave-standards/blob/master/ans/ANS-104.md
export const TURBO_UPLOAD_URL = 'https://upload.ardrive.io/v1/tx'

const enc = new TextEncoder()
type Bytes = Uint8Array<ArrayBuffer>

function concat(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  return out
}

const u64le = (n: number) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true)
  return b
}

// Avro long: zigzag + varint.
function avroLong(n: number): Uint8Array {
  let z = BigInt(n) >= 0n ? BigInt(n) << 1n : (-BigInt(n) << 1n) - 1n
  const out: number[] = []
  do {
    let b = Number(z & 0x7fn)
    z >>= 7n
    if (z) b |= 0x80
    out.push(b)
  } while (z)
  return Uint8Array.from(out)
}

// Tags as an Avro array of {name: bytes, value: bytes}.
export function encodeTags(tags: { name: string; value: string }[]): Uint8Array {
  if (tags.length === 0) return new Uint8Array(0)
  const parts: Uint8Array[] = [avroLong(tags.length)]
  for (const t of tags) {
    const n = enc.encode(t.name)
    const v = enc.encode(t.value)
    parts.push(avroLong(n.length), n, avroLong(v.length), v)
  }
  parts.push(new Uint8Array([0]))
  return concat(parts)
}

const sha384 = async (d: Bytes) => new Uint8Array(await crypto.subtle.digest('SHA-384', d))

// Arweave's deep hash.
export async function deepHash(data: Uint8Array | Uint8Array[]): Promise<Bytes> {
  if (Array.isArray(data)) {
    let acc = await sha384(concat([enc.encode('list'), enc.encode(String(data.length))]))
    for (const item of data) acc = await sha384(concat([acc, await deepHash(item)]))
    return acc
  }
  const tag = concat([enc.encode('blob'), enc.encode(String(data.length))])
  return sha384(concat([await sha384(tag), await sha384(concat([data]))]))
}

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

// Signature type 1 (Arweave, RSA-PSS 4096, SHA-256, salt 32).
export async function signDataItem(data: Uint8Array, tags: { name: string; value: string }[]): Promise<{ id: string; bytes: Bytes }> {
  const key = (await crypto.subtle.generateKey(
    { name: 'RSA-PSS', modulusLength: 4096, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const jwk = await crypto.subtle.exportKey('jwk', key.publicKey)
  const owner = fromB64url(jwk.n!)
  if (owner.length !== 512) throw new Error('Unexpected key size')
  const tagBytes = encodeTags(tags)
  const message = await deepHash([enc.encode('dataitem'), enc.encode('1'), enc.encode('1'), owner, new Uint8Array(0), new Uint8Array(0), tagBytes, data])
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, key.privateKey, message))
  const id = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', signature)))
  const bytes = concat([
    new Uint8Array([1, 0]), // signature type 1, u16 LE
    signature,
    owner,
    new Uint8Array([0]), // no target
    new Uint8Array([0]), // no anchor
    u64le(tags.length),
    u64le(tagBytes.length),
    tagBytes,
    data,
  ])
  return { id, bytes }
}

export async function uploadToTurboFree(data: Uint8Array, contentType: string): Promise<{ id: string; url: string }> {
  const { id, bytes } = await signDataItem(data, [{ name: 'Content-Type', value: contentType }])
  const res = await fetch(TURBO_UPLOAD_URL, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes })
  const out = (await res.json().catch(() => ({}))) as { id?: string; winc?: string }
  if (!res.ok || out.id !== id) throw new Error('Arweave upload failed; the free tier may be used up from this connection')
  if (out.winc && out.winc !== '0') throw new Error('Arweave charged for this upload; the free tier may be used up from this connection')
  return { id, url: `https://arweave.net/${id}` }
}
