// Fulfils random-mint requests (nft/contracts/request.es) as soon as the
// block after the request's has been mined. Anyone could; this is Ergo Hub
// doing it so buyers don't have to. It holds no keys: a fulfilment needs no
// signature. ergo-lib checks each transaction against the contracts, with
// the real last headers, before it is submitted.
//
// Window: the contract finds the request's block among the last 10
// headers, so a request must be fulfilled within ~9 blocks of inclusion.
// After 30 blocks the buyer can take a refund instead.
import { createRequire } from 'node:module'
import { EXPLORER_URL } from '../ergo/explorerClient.js'
import { MINT_REQUEST_CONTRACT } from '../nft/contractTrees.js'
import { lastHeaders, submitTx, txMerkleProof, type NodeHeader } from './chain.js'
import { collectionLib, currentOrder, itemsOf, listDrops, parseDropBox, toEip12, type OpenDrop } from './drops.js'
import { db } from '../db/database.js'

const require = createRequire(import.meta.url)
const w = require('ergo-lib-wasm-nodejs') as typeof import('ergo-lib-wasm-nodejs')

const POLL_MS = 20_000
const WINDOW = 9

interface ExBox {
  boxId: string
  transactionId: string
  index: number
  ergoTree: string
  creationHeight: number
  value: number
  assets: { tokenId: string; amount: number }[]
  additionalRegisters: Record<string, { serializedValue: string } | undefined>
}

const getJson = async <T>(path: string): Promise<T | null> => {
  const res = await fetch(`${EXPLORER_URL}${path}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
  return res?.ok ? ((await res.json()) as T) : null
}
const decodeBytes = (hex: string | undefined) => {
  try {
    const v = hex ? w.Constant.decode_from_base16(hex).to_js() : null
    return v instanceof Uint8Array ? Buffer.from(v).toString('hex') : null
  } catch {
    return null
  }
}

// After our own fulfilment, the drop's next box exists only in the mempool:
// requests later in the same cycle (and the next, until it confirms) chain
// onto it.
const pendingDrop = new Map<string, { parentBoxId: string; box: ReturnType<typeof toEip12>; minted: string[] }>()
const done = new Set<string>()

const mintedStmt = db.prepare<[string], { minted_json: string; items_cid: string | null }>('SELECT minted_json, items_cid FROM drops WHERE collection_id = ?')

async function fulfilOne(req: ExBox, drop: OpenDrop, headers: NodeHeader[]): Promise<string | null> {
  const tx = await getJson<{ inclusionHeight: number; blockId: string }>(`/api/v1/transactions/${req.transactionId}`)
  if (!tx) return null
  const tip = headers[0].height
  const k = tip - tx.inclusionHeight
  if (k < 1 || k > WINDOW) return null // the next block isn't out yet, or the window has passed
  if (headers[k]?.id !== tx.blockId) return null // chain moved under us; next cycle

  const lib = await collectionLib()
  const row = mintedStmt.get(drop.collectionId)
  const items = await itemsOf(row?.items_cid ?? null)
  if (!items || !row) return null

  const pending = pendingDrop.get(drop.collectionId)
  const usePending = pending && pending.parentBoxId === drop.box.boxId
  const box = usePending ? pending.box : toEip12(drop.box)
  const minted = usePending ? pending.minted : (JSON.parse(row.minted_json) as string[])
  const parsed = parseDropBox({ ...drop.box, ...(usePending ? { additionalRegisters: Object.fromEntries(Object.entries(pending.box.additionalRegisters).map(([kk, v]) => [kk, { serializedValue: v }])) } : {}) } as never)
  if (!parsed) return null
  const state = { ...parsed.state, params: { ...parsed.state.params, price: BigInt(parsed.state.params.price) } }
  const order = await currentOrder(items, minted, state.root)
  if (!order) return null

  const buyerTree = decodeBytes(req.additionalRegisters.R4?.serializedValue)
  if (!buyerTree) return null
  const proof = await txMerkleProof(tx.blockId, req.transactionId)
  const tree = new lib.DropTree(order.map((i: number) => lib.itemLeaf(items[i])))
  const built = lib.fulfilTx({
    drop: { ...box, state },
    tree,
    request: toEip12(req),
    buyerTree,
    nextHeaderId: headers[k - 1].id,
    headerIndex: k,
    txProof: proof,
    itemAt: (pos: number) => items[order[pos]],
    height: tip,
  })

  // Validate and produce the (proof-less) signed form with ergo-lib.
  const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(w.BlockHeader.from_json(JSON.stringify(headers[0]))), w.BlockHeaders.from_json(headers as object[]))
  const inputs = new w.ErgoBoxes(w.ErgoBox.from_json(JSON.stringify(box)))
  inputs.add(w.ErgoBox.from_json(JSON.stringify(toEip12(req))))
  const signed = w.Wallet.from_secrets(new w.SecretKeys()).sign_transaction(ctx, w.UnsignedTransaction.from_json(JSON.stringify(built.tx)), inputs, w.ErgoBoxes.empty())
  const txId = await submitTx(JSON.parse(signed.to_json()))
  const leaf = lib.leafHex(items[order[built.position]])
  pendingDrop.set(drop.collectionId, { parentBoxId: usePending ? pending.parentBoxId : drop.box.boxId, box: signed.outputs().get(0).to_js_eip12() as ReturnType<typeof toEip12>, minted: [...minted, leaf] })
  return txId
}

// A request nobody fulfilled within its window: after REFUND_AFTER blocks
// the contract lets anyone send it back to the buyer (minus the network
// fee), in an output tagged with the request's id. No signature needed.
const REFUND_AFTER = 30
const REFUND_FEE = 1_100_000n
// Ergo's standard miner-fee contract.
const MINER_FEE_TREE = '1005040004000e36100204a00b08cd0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798ea02d192a39a8cc7a701730073011001020402d19683030193a38cc7b2a57300000193c2b2a57301007473027303830108cdeeac93b1a57304'
async function refund(req: ExBox, headers: NodeHeader[]): Promise<string | null> {
  if (headers[0].height <= req.creationHeight + REFUND_AFTER) return null
  const buyerTree = decodeBytes(req.additionalRegisters.R4?.serializedValue)
  if (!buyerTree) return null
  const tagHex = `0e20${req.boxId}`
  const value = BigInt(req.value)
  const tx = {
    inputs: [{ ...toEip12(req), extension: {} }],
    dataInputs: [],
    outputs: [
      { value: String(value - REFUND_FEE), ergoTree: buyerTree, creationHeight: headers[0].height, assets: [], additionalRegisters: { R4: tagHex } },
      { value: String(REFUND_FEE), ergoTree: MINER_FEE_TREE, creationHeight: headers[0].height, assets: [], additionalRegisters: {} },
    ],
  }
  const ctx = new w.ErgoStateContext(w.PreHeader.from_block_header(w.BlockHeader.from_json(JSON.stringify(headers[0]))), w.BlockHeaders.from_json(headers as object[]))
  const signed = w.Wallet.from_secrets(new w.SecretKeys()).sign_transaction(ctx, w.UnsignedTransaction.from_json(JSON.stringify(tx)), new w.ErgoBoxes(w.ErgoBox.from_json(JSON.stringify(toEip12(req)))), w.ErgoBoxes.empty())
  return submitTx(JSON.parse(signed.to_json()))
}

async function cycle(): Promise<void> {
  const page = await getJson<{ items: ExBox[] }>(`/api/v1/boxes/unspent/byErgoTree/${MINT_REQUEST_CONTRACT.ergoTree}?offset=0&limit=100`)
  if (!page?.items.length) return
  const drops = listDrops()
  const headers = await lastHeaders(10)
  for (const req of page.items) {
    if (done.has(req.boxId)) continue
    const collection = decodeBytes(req.additionalRegisters.R5?.serializedValue)
    const drop = drops.find((d) => d.collectionId === collection && d.state.params.mode === 'random')
    if (!drop || headers[0].height > req.creationHeight + REFUND_AFTER) {
      try {
        const txId = await refund(req, headers)
        if (txId) {
          done.add(req.boxId)
          console.log(`refunded mint request ${req.boxId.slice(0, 10)}… in ${txId.slice(0, 10)}…`)
        }
      } catch (err) {
        console.error(`mint request ${req.boxId.slice(0, 10)}… refund failed:`, String(err).slice(0, 200))
      }
      continue
    }
    try {
      const txId = await fulfilOne(req, drop, headers)
      if (txId) {
        done.add(req.boxId)
        console.log(`fulfilled mint request ${req.boxId.slice(0, 10)}… in ${txId.slice(0, 10)}…`)
      }
    } catch (err) {
      // A stale pending chain: forget it and rebuild from the chain next time.
      pendingDrop.delete(drop.collectionId)
      console.error(`mint request ${req.boxId.slice(0, 10)}… not fulfilled yet:`, String(err).slice(0, 200))
    }
  }
  if (done.size > 10_000) done.clear()
}

export async function fulfillerLoop(): Promise<void> {
  for (;;) {
    try {
      await cycle()
    } catch (err) {
      console.error('mint fulfiller cycle failed', String(err).slice(0, 200))
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
