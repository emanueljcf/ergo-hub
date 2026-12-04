// Nudity detection for the NFT marketplace's images (anyone can mint
// anything). Each image is classified once, server-side, with NSFW.js
// (MobileNetV2 on TensorFlow.js) before it is first served, and the verdict
// is kept in nft_nsfw. A flagged image is served as a 12×12 thumbnail (the
// browser shows it blurred) unless the visitor asks for it with ?reveal=1.
//
// Checked 2026-12-04: an explicit SkyHarbor listing scored Porn 0.62 / Sexy
// 0.21; an ERGO MAZE artwork Drawing 0.73 / Porn 0.00. Thresholds lean
// towards blurring, since revealing is one click.
import { createRequire } from 'node:module'
import { db } from '../db/database.js'

const require = createRequire(import.meta.url)

export interface NsfwVerdict {
  flagged: boolean
  scores: Record<string, number>
}

db.exec(`CREATE TABLE IF NOT EXISTS nft_nsfw (
  token_id TEXT PRIMARY KEY,
  flagged INTEGER NOT NULL,
  scores TEXT NOT NULL,
  checked_at INTEGER NOT NULL
)`)

const getStmt = db.prepare<{ id: string }, { flagged: number }>('SELECT flagged FROM nft_nsfw WHERE token_id = @id')
const putStmt = db.prepare(
  'INSERT OR REPLACE INTO nft_nsfw (token_id, flagged, scores, checked_at) VALUES (@id, @flagged, @scores, @at)',
)

// null: not classified yet (or the format couldn't be decoded).
export function isFlagged(tokenId: string): boolean | null {
  const r = getStmt.get({ id: tokenId })
  return r ? r.flagged === 1 : null
}

// The model files every illustrated, edgy image under "Hentai": plain
// cartoon NFTs scored 0.35–0.76 there (an Ethugee, an Ergoat, a T-Rekt, an
// Aneta angel), so Hentai alone only flags when it's very strong;
// photographic nudity shows up as Porn/Sexy (the reported listing: Porn
// 0.62).
export function flaggedFromScores(s: Record<string, number>): boolean {
  const porn = s.Porn ?? 0
  const sexy = s.Sexy ?? 0
  return porn >= 0.35 || porn + sexy >= 0.5 || sexy >= 0.6 || (s.Hentai ?? 0) >= 0.9
}

// Re-derive every stored verdict from its scores at startup, so a change
// to the thresholds above applies to images already checked.
{
  const rows = db.prepare('SELECT token_id, scores, flagged FROM nft_nsfw').all() as { token_id: string; scores: string; flagged: number }[]
  const set = db.prepare('UPDATE nft_nsfw SET flagged = ? WHERE token_id = ?')
  for (const r of rows) {
    const f = flaggedFromScores(JSON.parse(r.scores) as Record<string, number>) ? 1 : 0
    if (f !== r.flagged) set.run(f, r.token_id)
  }
}

type Tf = typeof import('@tensorflow/tfjs-node')
let loaded: Promise<{ tf: Tf; model: { classify(img: unknown): Promise<{ className: string; probability: number }[]> } }> | null = null

function load() {
  loaded ??= (async () => {
    const tf = require('@tensorflow/tfjs-node') as Tf
    const nsfw = require('nsfwjs') as { load(name: string): Promise<{ classify(img: unknown): Promise<{ className: string; probability: number }[]> }> }
    return { tf, model: await nsfw.load('MobileNetV2') }
  })()
  return loaded
}

// Classifies and stores the verdict. JPEG, PNG, GIF (first frame) and BMP;
// anything else (WebP, SVG) can't be decoded and is left unclassified.
export async function classify(tokenId: string, image: Buffer): Promise<NsfwVerdict | null> {
  const { tf, model } = await load()
  let tensor: ReturnType<Tf['node']['decodeImage']> | null = null
  try {
    tensor = tf.node.decodeImage(image, 3, undefined, false)
    const preds = await model.classify(tensor)
    const scores = Object.fromEntries(preds.map((p) => [p.className, p.probability]))
    const flagged = flaggedFromScores(scores)
    putStmt.run({ id: tokenId, flagged: flagged ? 1 : 0, scores: JSON.stringify(scores), at: Date.now() })
    return { flagged, scores }
  } catch {
    return null
  } finally {
    tensor?.dispose()
  }
}

// The 12×12 PNG a flagged image is replaced with.
export async function tinyThumbnail(image: Buffer): Promise<Buffer | null> {
  const { tf } = await load()
  try {
    const out = tf.tidy(() => {
      const img = tf.node.decodeImage(image, 3, undefined, false) as unknown as import('@tensorflow/tfjs-node').Tensor3D
      return tf.image.resizeBilinear(img, [12, 12]).round().toInt() as import('@tensorflow/tfjs-node').Tensor3D
    })
    const png = await tf.node.encodePng(out)
    out.dispose()
    return Buffer.from(png)
  } catch {
    return null
  }
}
