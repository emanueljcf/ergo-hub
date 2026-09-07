#!/usr/bin/env node
// Downloads every real per-token logo from spectrum-finance/token-logos
// (the ecosystem's de-facto icon registry — already the source of the 5
// hand-picked logos in lib/tokens.ts, just fetched by hand for those) into
// src/assets/token-logos/<tokenId>.svg, keyed by the exact 64-hex tokenId
// filename that repo already uses. Re-run this any time to pick up newly
// added logos upstream — it just overwrites the same filenames, nothing
// to clean up first.
//
// Deliberately downloaded and committed locally rather than hotlinked at
// runtime: keeps the site working offline/if that repo ever moves, and
// means these ship as normal build assets (see lib/tokens.ts's
// getTokenLogo, which globs this directory) instead of one fetch per
// icon per page view.
import { writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/assets/token-logos')
const API_URL = 'https://api.github.com/repos/spectrum-finance/token-logos/contents/logos/ergo'
// Real tokenIds are 64 hex chars — excludes the repo's own placeholder
// files (an all-zero "unknown token" icon, a couple of hand-named
// `token-ada*.svg` files not tied to one specific tokenId).
const TOKEN_ID_FILE_RE = /^([0-9a-f]{64})\.svg$/i
const ALL_ZERO_TOKEN_ID = '0'.repeat(64)

async function main() {
  const res = await fetch(API_URL, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`GitHub API returned ${res.status}: ${await res.text()}`)
  const entries = await res.json()

  await mkdir(OUT_DIR, { recursive: true })

  let downloaded = 0
  for (const entry of entries) {
    const match = TOKEN_ID_FILE_RE.exec(entry.name)
    if (!match || match[1] === ALL_ZERO_TOKEN_ID || !entry.download_url) continue

    const svgRes = await fetch(entry.download_url)
    if (!svgRes.ok) {
      console.warn(`skip ${entry.name}: ${svgRes.status}`)
      continue
    }
    await writeFile(path.join(OUT_DIR, entry.name), await svgRes.text())
    downloaded++
  }

  console.log(`Downloaded ${downloaded} token logos to ${path.relative(process.cwd(), OUT_DIR)}/`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
