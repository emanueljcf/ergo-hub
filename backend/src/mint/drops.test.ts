import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectionLib, currentOrder } from './drops.js'

test('currentOrder replays mints (swap-remove) to the same root as the contract’s tree', async () => {
  const lib = await collectionLib()
  const items = Array.from({ length: 9 }, (_, i) => ({ name: `Item ${i}`, description: '', kind: 'image' as const, sha256: '', url: `ipfs://x${i}` }))
  const tree = lib.DropTree.of(items)
  // Mint positions 3, 0, last, 2 in turn, the way the contract moves items.
  const minted: string[] = []
  let order = items.map((_, i) => i)
  for (const pos of [3, 0, 6, 2]) {
    minted.push(lib.leafHex(items[order[pos]]))
    tree.take(pos, order.length)
    order[pos] = order[order.length - 1]
    order = order.slice(0, -1)
  }
  assert.deepEqual(await currentOrder(items, minted, tree.root), order)
  // A list that doesn't match the chain is refused.
  assert.equal(await currentOrder(items, minted.slice(0, 3), tree.root), null)
})
