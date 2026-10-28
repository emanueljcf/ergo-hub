import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readdir, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createGunzip } from 'node:zlib'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runBackup } from './backup.js'
import { dbPath } from './database.js'

test('refuses a backup dir on the same device as the database', async () => {
  const dir = await mkdtemp(join(dirname(dbPath), '.backup-test-'))
  try {
    await writeFile(join(dir, 'ergo-hub-2020-01-01.db.gz'), '')
    await assert.rejects(runBackup(dir), /same device/)
    assert.deepEqual(await readdir(dir), ['ergo-hub-2020-01-01.db.gz'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writes a gzipped SQLite snapshot and keeps only the newest 7', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ergo-hub-backup-'))
  try {
    if ((await stat(dir)).dev === (await stat(dirname(dbPath))).dev) return t.skip('tmpdir is on the database device')
    for (let d = 1; d <= 8; d++) await writeFile(join(dir, `ergo-hub-2020-01-0${d}.db.gz`), '')

    const { file } = await runBackup(dir)

    const files = (await readdir(dir)).sort()
    assert.ok(!files.some((f) => f.startsWith('.snapshot')), `leftover temp files: ${files.join(', ')}`)
    assert.equal(files.length, 7)
    assert.ok(!files.includes('ergo-hub-2020-01-01.db.gz') && !files.includes('ergo-hub-2020-01-02.db.gz'))
    assert.ok(files.includes(file.slice(dir.length + 1)))
    assert.ok(!files.some((f) => f.startsWith('.') || f.endsWith('.partial')))

    const header = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      createReadStream(file)
        .pipe(createGunzip())
        .on('data', (c: Buffer) => chunks.push(c))
        .on('end', () => resolve(Buffer.concat(chunks).subarray(0, 16)))
        .on('error', reject)
    })
    assert.equal(header.toString('latin1'), 'SQLite format 3\0')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
