import { test } from 'node:test'
import assert from 'node:assert/strict'
import { imageCandidates, isPublicIp, normalizeImageUrl } from './imageUrl.js'

test('only public addresses pass (no SSRF into the host or LAN)', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.134', '169.254.169.254', '100.102.248.76', '0.0.0.0', '::1', 'fd7a:115c:a1e0::1', 'fe80::1', '::ffff:127.0.0.1'])
    assert.equal(isPublicIp(ip), false, ip)
  for (const ip of ['1.1.1.1', '104.16.0.1', '2606:4700::1111']) assert.equal(isPublicIp(ip), true, ip)
})

test('image links: https or ipfs only, default port, no credentials', () => {
  assert.equal(normalizeImageUrl('ipfs://bafyabc/1.png')?.toString(), 'https://ipfs.io/ipfs/bafyabc/1.png')
  assert.equal(normalizeImageUrl('ipfs://ipfs/Qm123')?.toString(), 'https://ipfs.io/ipfs/Qm123')
  assert.ok(normalizeImageUrl('https://example.com/a.png'))
  for (const bad of ['http://example.com/a.png', 'https://example.com:8443/a.png', 'https://user:pw@example.com/a.png', 'file:///etc/passwd', 'javascript:alert(1)', 'data:image/png;base64,AAAA'])
    assert.equal(normalizeImageUrl(bad), null, bad)
})

test('IPFS links are tried through each gateway, gateway links included', () => {
  const viaScheme = imageCandidates('ipfs://Qm1/a.png').map(String)
  assert.equal(viaScheme[0], 'https://ipfs.filebase.io/ipfs/Qm1/a.png')
  assert.equal(viaScheme.length, 3)
  assert.deepEqual(imageCandidates('https://ipfs.io/ipfs/Qm1/a.png').map(String), viaScheme)
  assert.deepEqual(imageCandidates('https://example.com/a.png').map(String), ['https://example.com/a.png'])
})

test('nudity threshold leans towards blurring', async () => {
  const { flaggedFromScores } = await import('./nsfw.js')
  assert.equal(flaggedFromScores({ Porn: 0.62, Sexy: 0.21, Neutral: 0.17 }), true) // the reported listing
  assert.equal(flaggedFromScores({ Drawing: 0.73, Neutral: 0.26, Hentai: 0.01 }), false) // ERGO MAZE
  assert.equal(flaggedFromScores({ Sexy: 0.65 }), true)
  // Cartoon NFTs the model scored as "Hentai" 0.35–0.50: not nudity.
  assert.equal(flaggedFromScores({ Hentai: 0.4968, Drawing: 0.4961 }), false) // Raven Sloth - Ethugees
  assert.equal(flaggedFromScores({ Drawing: 0.596, Hentai: 0.4008 }), false) // Ergoats #00156
  assert.equal(flaggedFromScores({ Hentai: 0.7568, Drawing: 0.1715 }), false) // Anetolius the Angel of Hope
  assert.equal(flaggedFromScores({ Hentai: 0.95 }), true)
})
