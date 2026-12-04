// Which media files can be hosted for minting, by their first bytes (the
// Content-Type a browser sends is not trusted). Pure, for tests.
export type MediaKind = 'image' | 'audio' | 'video'

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024

export function sniffMedia(b: Uint8Array): { mime: string; kind: MediaKind; ext: string } | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, j) => b[i + j] === x)
  const ascii = (i: number, s: string) => at(i, ...[...s].map((c) => c.charCodeAt(0)))
  if (b.length < 12) return null
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', kind: 'image', ext: 'png' }
  if (at(0, 0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', kind: 'image', ext: 'jpg' }
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return { mime: 'image/gif', kind: 'image', ext: 'gif' }
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return { mime: 'image/webp', kind: 'image', ext: 'webp' }
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return { mime: 'audio/wav', kind: 'audio', ext: 'wav' }
  if (ascii(0, 'OggS')) return { mime: 'audio/ogg', kind: 'audio', ext: 'ogg' }
  if (ascii(0, 'fLaC')) return { mime: 'audio/flac', kind: 'audio', ext: 'flac' }
  if (ascii(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { mime: 'audio/mpeg', kind: 'audio', ext: 'mp3' }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'video/webm', kind: 'video', ext: 'webm' }
  if (ascii(4, 'ftyp')) {
    const brand = String.fromCharCode(...b.slice(8, 12))
    if (brand.startsWith('M4A')) return { mime: 'audio/mp4', kind: 'audio', ext: 'm4a' }
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', kind: 'image', ext: 'avif' }
    return { mime: 'video/mp4', kind: 'video', ext: 'mp4' }
  }
  return null
}
