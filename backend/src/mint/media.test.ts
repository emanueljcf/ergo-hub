import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sniffMedia } from './media.js'
import { batchIdFromR4 } from './hosting.js'

const pad = (head: number[] | string) => {
  const bytes = typeof head === 'string' ? [...head].map((c) => c.charCodeAt(0)) : head
  return Uint8Array.from([...bytes, ...new Array(16).fill(0)])
}

test('sniffMedia recognises media by content, not by name', () => {
  assert.equal(sniffMedia(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.mime, 'image/png')
  assert.equal(sniffMedia(pad([0xff, 0xd8, 0xff, 0xe0]))?.mime, 'image/jpeg')
  assert.equal(sniffMedia(pad('GIF89a'))?.mime, 'image/gif')
  assert.equal(sniffMedia(pad('RIFF\0\0\0\0WEBP'))?.mime, 'image/webp')
  assert.equal(sniffMedia(pad('RIFF\0\0\0\0WAVE'))?.kind, 'audio')
  assert.equal(sniffMedia(pad('ID3'))?.mime, 'audio/mpeg')
  assert.equal(sniffMedia(pad('\0\0\0\x20ftypisom'))?.mime, 'video/mp4')
  assert.equal(sniffMedia(pad('\0\0\0\x20ftypM4A '))?.kind, 'audio')
  assert.equal(sniffMedia(pad([0x1a, 0x45, 0xdf, 0xa3]))?.mime, 'video/webm')
})

test('sniffMedia rejects anything else', () => {
  assert.equal(sniffMedia(pad('<svg xmlns="http://www.w3.org/2000/svg">')), null)
  assert.equal(sniffMedia(pad('<html>')), null)
  assert.equal(sniffMedia(pad('%PDF-1.7')), null)
  assert.equal(sniffMedia(new Uint8Array([0x89, 0x50])), null)
})

test('batchIdFromR4 reads a 16-byte Coll[Byte] only', () => {
  const id = '00112233445566778899aabbccddeeff'
  assert.equal(batchIdFromR4(`0e10${id}`), id)
  assert.equal(batchIdFromR4(`0e0f${id.slice(2)}`), null)
  assert.equal(batchIdFromR4(`0e10${id}00`), null)
  assert.equal(batchIdFromR4(undefined), null)
})
