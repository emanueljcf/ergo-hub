// Real swap execution against Spectrum Finance's own AMM pools, built
// entirely client-side — the user's wallet extension (Nautilus) selects
// inputs and signs, we never see or hold a private key. This reuses
// Spectrum's own published SDK (@ergolabs/ergo-dex-sdk +
// @ergolabs/ergo-sdk) — the exact package their own live site
// (spectrum-finance/interface) still depends on — rather than
// hand-rolling AMM contract byte-level details ourselves, which would be
// far too risky to get right from scratch for something that moves real
// funds.
//
// Why this needs no backend, no bot, and no infrastructure of our own:
// a Spectrum swap is two steps that don't have to happen in the same
// place. (1) The user's wallet creates a small "order" box holding their
// input asset, with registers telling any executor which pool to match it
// against, the minimum acceptable output (slippage protection), and how
// much execution-fee reward is on offer. (2) Some off-chain bot — anyone
// can run one, Spectrum's own bots do this today for orders placed on
// their site — later spends that order box together with the real pool
// box in one transaction, completing the swap and collecting the
// execution fee for doing so. Our order box is built with the exact same
// contract template Spectrum's own site uses, so their existing bots
// execute it exactly like any other order — we only ever construct step
// (1); we don't need to run a bot ourselves for the swap to complete.
//
// The one thing that DOES change by not going through Spectrum's own
// site: their frontend adds its own extra "UI fee" output on top of the
// execution fee above — confirmed directly in their SDK source
// (N2tPoolActions.mkUiReward only creates that output when uiFee > 0).
// We default it to 0 here, i.e. removed entirely; DEFAULT_UI_FEE_BPS/
// DEFAULT_UI_FEE_ADDRESS below are where a future decision to charge our
// own cut instead would go — same mechanism, just uiFee > 0 and our own
// address.
import {
  Explorer,
  DefaultBoxSelector,
  DefaultTxAssembler,
  RustModule,
  AssetAmount,
  ergoBoxFromProxy,
  ergoTreeFromAddress,
  unsignedErgoTxToProxy,
  ergoTxFromProxy,
  ergoTxToProxy,
  isNative,
  publicKeyFromAddress,
  type Wallet,
  type Address,
  type OverallAmount,
  type BoxSelection,
  type ErgoBox,
  type ErgoBoxProxy,
  type ErgoTx,
  type UnsignedErgoTx,
} from '@ergolabs/ergo-sdk'
import type { Balance } from '@ergolabs/ergo-sdk/build/main/wallet/entities/balance'
import type { NetworkContext } from '@ergolabs/ergo-sdk/build/main/entities/networkContext'
import {
  makeNativePools,
  makeNativePoolActionsSelector,
  swapVars,
  DefaultAmmPoolValidation,
  OK,
  type AmmPool,
} from '@ergolabs/ergo-dex-sdk'

// Public Explorer, not our own node — this code runs in the visitor's
// browser, which can't reach our private local node, and it's the same
// data source Spectrum's own site itself queries for pool state.
const EXPLORER_URI = 'https://api.ergoplatform.com'
const explorer = new Explorer(EXPLORER_URI, 30_000)
const txAssembler = new DefaultTxAssembler(true) // true = mainnet

// The execution fee reserved for whichever bot fulfills the order —
// separate from our own (removed-by-default) UI fee above, and paid no
// matter who executes it. We could not find Spectrum's exact current
// production default published anywhere reachable (their docs site
// wasn't resolvable, and their own SDK ships no hardcoded default — it's
// a per-call parameter in their frontend). Chosen deliberately on the
// generous side: too low risks a real, user-visible failure mode (no bot
// ever picks up the order, leaving it stuck until manually reclaimed);
// too high only costs a fraction of a cent more, negligible on Ergo's
// fee scale. Exposed as an adjustable "Advanced" field in the swap UI
// rather than silently baked in, given the uncertainty.
export const DEFAULT_MIN_EXECUTION_FEE_NERG = 4_000_000n // 0.004 ERG
export const DEFAULT_NITRO = 1.2 // max execution fee = minExFee * nitro
export const DEFAULT_MAX_SLIPPAGE_PERCENT = 3

export const DEFAULT_UI_FEE_BPS = 0 // 0 = removed entirely, see module header

// --- Tamper-resistance constants, see security review, 2026-09-06 ---
// These are pinned by value, copied here rather than imported from
// @ergolabs/ergo-dex-sdk — the whole point is to notice if a future
// compromised/malicious update to that package changed what an order box
// actually looks like, which an import obviously can't do (we'd just be
// comparing the compromised value against itself). Copied verbatim from
// that package's amm/nativeFee/contracts/n2tTemplates.js
// (SwapSellTemplate/SwapBuyTemplate) at review time.
//
// Why this check matters: a Spectrum swap order box has NO registers —
// every parameter (pool, min output, fee, recipient) is a constant baked
// into the box's own ErgoTree script. Constant 0 (`pk`, checked below) is
// the single highest-value field in the whole transaction: the contract
// requires the swap's proceeds to go there AND it's the refund key if the
// order never fills. It's also the one field a human can't sanity-check
// by eye in a wallet's confirmation popup, since the order box is a P2S
// address — an opaque ~500+ character blob, unique per swap, not a
// recognizable P2PK address. assertSafeSwapTx() below is the only real
// defense against that constant being silently substituted somewhere
// between this file computing `pk` and the transaction reaching the
// wallet for signing (e.g. a compromised dependency, or a future XSS).
const PINNED_SWAP_SELL_TEMPLATE =
  'd803d6017300d602b2a4730100d6037302eb027201d195ed92b1a4730393b1db630872027304d804d604db63087202d605b2a5730500d606b2db63087205730600d6077e8c72060206edededededed938cb2720473070001730893c27205d07201938c72060173099272077e730a06927ec172050699997ec1a7069d9c72077e730b067e730c067e720306909c9c7e8cb27204730d0002067e7203067e730e069c9a7207730f9a9c7ec17202067e7310067e9c73117e7312050690b0ada5d90108639593c272087313c1720873147315d90108599a8c7208018c72080273167317'
const PINNED_SWAP_BUY_TEMPLATE =
  'd802d6017300d602b2a4730100eb027201d195ed92b1a4730293b1db630872027303d804d603db63087202d604b2a5730400d6059d9c7e99c17204c1a7067e7305067e730606d6068cb2db6308a773070002edededed938cb2720373080001730993c27204d072019272057e730a06909c9c7ec17202067e7206067e730b069c9a7205730c9a9c7e8cb27203730d0002067e730e067e9c72067e730f050690b0ada5d90107639593c272077310c1720773117312d90107599a8c7207018c72070273137314'
const SIGMA_PROP_PREFIX_HEX = '08cd' // how a ProveDlog pubkey constant is serialized in an ErgoTree, confirmed against @ergolabs/ergo-dex-sdk's own constants.ts
const STANDARD_MINER_FEE_NERG = 1_100_000n

let rustModuleReady: Promise<unknown> | null = null
// The SDK's address/transaction helpers are backed by ergo-lib-wasm-
// browser and need this loaded once before use — memoized so every
// caller can just await it without re-triggering the (slow, one-time)
// WASM fetch. Exported so lithosSwap.ts (same SDK, same WASM module) can
// share this one load rather than racing a second one of its own.
export function ensureRustModule(): Promise<unknown> {
  if (!rustModuleReady) rustModuleReady = RustModule.load()
  return rustModuleReady
}

// makeNativePools() itself — not just the pool-fetching it later does —
// touches the WASM module eagerly at construction time (it hashes the
// pool contract templates right away, via RustModule.SigmaRust.ErgoTree,
// to know what to search for). A real bug found the hard way: this used
// to be a plain top-level `const nativePools = makeNativePools(explorer)`
// in this file, which ran the moment the module was imported — before
// ensureRustModule() ever had a chance to run, since that was only
// awaited later, inside buildAndSignSwap(). The resulting crash (reading
// a property of undefined) happened on every single token, at *import*
// time, before any of the code below ever ran — which is exactly why it
// looked identical for every token tried rather than a per-pool issue.
// Lazy + memoized the same way ensureRustModule() itself is, so
// constructing this always happens after the WASM module is ready.
let nativePoolsReady: ReturnType<typeof makeNativePools> | Promise<ReturnType<typeof makeNativePools>> | null = null
async function getNativePools() {
  if (!nativePoolsReady) nativePoolsReady = ensureRustModule().then(() => makeNativePools(explorer))
  return nativePoolsReady
}

// Finds the real Spectrum ERG/<token> pool, if one exists — independent
// of our own box-diffing swap-detection heuristic used elsewhere in this
// app for charts/stats (see backend swapDetection.ts). This instead asks
// Spectrum's SDK to find a box matching their own known pool contract
// template containing both assets — a different, arguably more direct
// way to identify a real pool, not affected by any of the false-positive
// patterns found and fixed in that other code path.
// expectedPriceErg: an independently-sourced ERG price for this token
// (e.g. from our own backend's real trade ledger — see TokenDetail.tsx),
// used purely as a plausibility cross-check on the pool's own live
// reserves before ever quoting a swap against them — see the deviation
// check below. Optional and non-blocking when absent: not every token
// we can swap is one we already track real trade history for, and not
// having an independent price to compare against isn't itself suspicious.
export async function findPool(tokenId: string, expectedPriceErg?: number | null): Promise<AmmPool | undefined> {
  const nativePools = await getNativePools()
  // Real bug found via the isolated /swap-test page: a genuine n2t pool
  // box (confirmed directly against N2TAmmPoolsParser's own source) never
  // lists ERG as one of its `assets` — ERG is the box's native `value`,
  // parsed separately as `AssetAmount.native(box.value)`. Searching with
  // `[NativeAssetId, tokenId]` asked for a box containing BOTH as
  // assets, which no real pool (or any real box) ever does — every token
  // failed identically, matching what was seen. The pool-contract
  // template hash (baked into getByTokens by the SDK itself) already
  // scopes this to n2t pool boxes specifically, so searching for the
  // traded token alone is sufficient.
  const [pools] = await nativePools.getByTokens([tokenId], { offset: 0, limit: 10 })
  const pool = pools.find((p) => (isNative(p.assetX) && p.assetY.id === tokenId) || (isNative(p.assetY) && p.assetX.id === tokenId))
  if (!pool) return undefined

  // Security: confirm this is a genuinely, correctly-initialized Spectrum
  // pool before ever quoting a price or building an order against it —
  // see project security review, 2026-09-06. The SDK's own template-hash
  // matching (already baked into getByTokens above) only confirms the box
  // is *shaped* like a pool; it doesn't confirm the pool NFT/LP token were
  // actually minted the way a genuine Spectrum pool's are. Same class of
  // concern as this project's own box-diffing false positives elsewhere
  // (see backend swapDetection.ts) — a box can coincidentally or
  // maliciously resemble the real thing.
  const validation = await new DefaultAmmPoolValidation(explorer).validate(pool)
  if (validation !== OK) {
    throw new Error(`Pool for this token failed validation, refusing to use it: ${validation.join('; ')}`)
  }

  // Cross-check the pool's live reserve-implied price against a price we
  // computed separately (our own real trade ledger) — catches a
  // compromised or MITM'd Explorer response returning fabricated
  // reserves, which would otherwise silently produce a legitimate-looking
  // but bad minOutput (the on-chain contract enforces the *ratio* between
  // reserves and minOutput, not that the reserves themselves are real).
  if (expectedPriceErg != null && expectedPriceErg > 0) {
    const { tokenAsset } = getPoolAssets(pool)
    // getPoolAssets() gives asset *identity* (id/decimals), not reserve
    // amounts — those live on pool.x/pool.y (AssetAmount, .asset +
    // .amount), matched back to the native/token side the same way.
    const ergReserve = isNative(pool.x.asset) ? pool.x.amount : pool.y.amount
    const tokenReserve = isNative(pool.x.asset) ? pool.y.amount : pool.x.amount
    if (tokenAsset.decimals != null) {
      const impliedPriceErg = Number(ergReserve) / 10 ** 9 / (Number(tokenReserve) / 10 ** tokenAsset.decimals)
      const maxDeviationMultiple = 5
      const ratio = impliedPriceErg / expectedPriceErg
      if (!Number.isFinite(ratio) || ratio > maxDeviationMultiple || ratio < 1 / maxDeviationMultiple) {
        throw new Error(
          `Pool price (${impliedPriceErg.toFixed(8)} ERG) is implausibly far from the known market price (${expectedPriceErg.toFixed(8)} ERG) — refusing to use it.`,
        )
      }
    }
  }

  return pool
}

// Every real n2t pool has exactly one native (ERG) side and one token
// side, in whichever order the pool box happened to store them — shared
// so callers (the preview math below, the tx builder, and the swap UI
// itself for decimals/labels) never have to re-derive this ternary.
export function getPoolAssets(pool: AmmPool): { ergAsset: typeof pool.assetX; tokenAsset: typeof pool.assetX } {
  return isNative(pool.assetX) ? { ergAsset: pool.assetX, tokenAsset: pool.assetY } : { ergAsset: pool.assetY, tokenAsset: pool.assetX }
}

export interface SwapPreview {
  pool: AmmPool
  inputIsErg: boolean
  inputAmount: bigint
  outputAmount: bigint
  minOutputAmount: bigint
  priceImpactPercent: number
}

// Real preview math straight from the pool's own current reserves
// (AmmPool.outputAmount already accounts for the pool's swap fee and the
// requested slippage tolerance) — no guessing, no synthetic quote.
export function previewSwap(
  pool: AmmPool,
  inputIsErg: boolean,
  inputAmountRaw: bigint,
  maxSlippagePercent: number = DEFAULT_MAX_SLIPPAGE_PERCENT,
): SwapPreview | undefined {
  if (inputAmountRaw <= 0n) return undefined
  const { ergAsset, tokenAsset } = getPoolAssets(pool)
  const inputAsset = inputIsErg ? ergAsset : tokenAsset
  const input = new AssetAmount(inputAsset, inputAmountRaw)
  const withSlippage = pool.outputAmount(input, maxSlippagePercent)
  const pure = pool.pureOutputAmount(input)
  // Price impact: how much worse the real (fee+slippage-adjusted) output
  // is than the theoretical zero-impact rate implied by current reserves.
  const priceImpactPercent = pure.amount > 0n ? Number(((pure.amount - withSlippage.amount) * 10_000n) / pure.amount) / 100 : 0
  return {
    pool,
    inputIsErg,
    inputAmount: inputAmountRaw,
    outputAmount: pure.amount,
    minOutputAmount: withSlippage.amount,
    priceImpactPercent,
  }
}

// Bridges Spectrum's SDK Wallet interface to the user's actual browser
// wallet extension (Nautilus, via EIP-12 window.ergo) — this is the only
// place a private key could ever be involved, and it never is: signing
// happens entirely inside the extension, we only pass it a transaction to
// review and get a signed one back.
export class NautilusWallet implements Wallet {
  private get ctx() {
    if (!window.ergo) throw new Error('Wallet not connected')
    return window.ergo
  }

  async getTotalBalance(): Promise<Balance> {
    const nErgs = BigInt(await this.ctx.get_balance())
    return { nErgs, tokens: new Map(), of: () => undefined } as Balance
  }

  async getBalance(tokenId: string): Promise<bigint> {
    return BigInt(await this.ctx.get_balance(tokenId))
  }

  async getChangeAddress(): Promise<Address> {
    return this.ctx.get_change_address()
  }

  async getAddresses(unused: boolean): Promise<Address[]> {
    return unused ? this.ctx.get_unused_addresses() : this.ctx.get_used_addresses()
  }

  async select(target: OverallAmount): Promise<BoxSelection | { message: string }> {
    const proxies = (await this.ctx.get_utxos()) as ErgoBoxProxy[]
    // Nautilus's own get_utxos() response carries extra bookkeeping
    // fields (e.g. a real one seen live: `confirmed: true`) beyond the
    // ErgoBox shape — ergoBoxFromProxy spreads the whole proxy through
    // rather than picking fields, so those extras silently rode along
    // into the box we later hand back to sign_tx. Re-picking only the
    // real ErgoBox fields here strips them before that round trip, in
    // case Nautilus's own signing path is stricter about accepting back
    // exactly what it gave out — found suspicious while investigating a
    // real sign_tx failure with no usable error message.
    const inputs: ErgoBox[] = proxies.map(ergoBoxFromProxy).map((box) => ({
      boxId: box.boxId,
      transactionId: box.transactionId,
      index: box.index,
      ergoTree: box.ergoTree,
      creationHeight: box.creationHeight,
      value: box.value,
      assets: box.assets,
      additionalRegisters: box.additionalRegisters,
    }))
    return DefaultBoxSelector.select(inputs, target)
  }

  async sign(tx: UnsignedErgoTx): Promise<ErgoTx> {
    const proxy = unsignedErgoTxToProxy(tx)
    const signedProxy = await this.ctx.sign_tx(proxy)
    return ergoTxFromProxy(signedProxy as Parameters<typeof ergoTxFromProxy>[0])
  }

  async signInput(): Promise<never> {
    // Not needed for the swap flow (which signs the whole transaction at
    // once via sign()) — implementing this would mean partial per-input
    // signing, which Nautilus's EIP-12 surface doesn't expose directly.
    throw new Error('Partial input signing is not supported')
  }
}

// Independently re-verifies a just-built order transaction before it's
// ever handed to the wallet for signing — see the module-header comment
// on the pinned templates above for why this exists. Deliberately does
// NOT reuse any of the SDK's own constant-decoding machinery: every check
// here is a plain comparison against values this file itself computed
// (pk, expected amounts) or a pinned local constant, so a compromised
// @ergolabs/* dependency can't simultaneously build a bad transaction and
// pass its own check. Throws (never returns a boolean a caller could
// forget to check) on the first thing that doesn't match.
function assertSafeSwapTx(
  tx: UnsignedErgoTx,
  check: {
    inputIsErg: boolean
    inputAmountRaw: bigint
    inputAssetId: string
    maxExFee: bigint
    uiFee: bigint
    pk: string
    changeAddress: Address
  },
): void {
  const { inputIsErg, inputAmountRaw, inputAssetId, maxExFee, uiFee, pk, changeAddress } = check

  const expectedOutputCount = 1 /* order */ + (uiFee > 0n ? 1 : 0) /* ui reward */ + 1 /* change */ + 1 /* miner fee */
  if (tx.outputs.length !== expectedOutputCount) {
    throw new Error(`Refusing to sign: expected ${expectedOutputCount} outputs, built transaction has ${tx.outputs.length}`)
  }

  const orderBox = tx.outputs[0]
  const expectedTemplate = inputIsErg ? PINNED_SWAP_SELL_TEMPLATE : PINNED_SWAP_BUY_TEMPLATE
  if (!orderBox.ergoTree.endsWith(expectedTemplate)) {
    throw new Error('Refusing to sign: order box script does not match the known Spectrum swap contract template')
  }
  // The single most important check in this function — see module header.
  if (!orderBox.ergoTree.includes(SIGMA_PROP_PREFIX_HEX + pk)) {
    throw new Error('Refusing to sign: order box is not addressed to your own wallet key')
  }
  const expectedOrderValue = inputIsErg ? inputAmountRaw + maxExFee : maxExFee
  if (orderBox.value !== expectedOrderValue) {
    throw new Error(`Refusing to sign: order box value ${orderBox.value} does not match the expected ${expectedOrderValue}`)
  }
  if (inputIsErg) {
    if (orderBox.assets.length !== 0) {
      throw new Error('Refusing to sign: order box should carry no tokens for an ERG-in swap')
    }
  } else {
    const carried = orderBox.assets.length === 1 ? orderBox.assets[0] : undefined
    if (!carried || carried.tokenId !== inputAssetId || carried.amount !== inputAmountRaw) {
      throw new Error('Refusing to sign: order box does not carry exactly the expected input token amount')
    }
  }

  // Change must come back to the connected wallet's own address — never
  // anywhere else.
  const changeBox = tx.outputs[tx.outputs.length - 2]
  if (changeBox.ergoTree !== ergoTreeFromAddress(changeAddress)) {
    throw new Error('Refusing to sign: change output is not addressed back to your own wallet')
  }

  const minerFeeBox = tx.outputs[tx.outputs.length - 1]
  if (minerFeeBox.value !== STANDARD_MINER_FEE_NERG || minerFeeBox.assets.length !== 0) {
    throw new Error('Refusing to sign: miner fee output does not match the expected standard network fee')
  }
}

export interface BuildSwapOptions {
  pool: AmmPool
  inputIsErg: boolean
  inputAmountRaw: bigint
  maxSlippagePercent?: number
  minExecutionFeeNErg?: bigint
  nitro?: number
  uiFeeBps?: number
  uiFeeAddress?: Address
}

// Plain-text restatement of exactly what assertSafeSwapTx() already
// verified about the built transaction (recipient/refund key, min
// output) — see docs/deferred-later.md #3. The guarantee itself is
// assertSafeSwapTx throwing before this value is ever produced; this is
// only for showing a human the same facts, so they aren't asked to trust
// a wallet popup's opaque P2S order-box address on faith.
export interface SwapConfirmation {
  poolId: string
  inputAssetId: string
  inputAmountRaw: bigint
  minOutputAssetId: string
  minOutputAmountRaw: bigint
  recipientAddress: Address
}

// Builds the real swap order transaction WITHOUT signing it — split out
// from signing (below) deliberately, found necessary while debugging a
// real Nautilus failure with no usable error message: the wrapped, one-
// shot build+sign helper the SDK also offers gives no way to inspect the
// exact unsigned transaction sent to the wallet before it's sent. This
// version returns it, so a caller can log/display it first.
export async function buildSwapTx(
  opts: BuildSwapOptions,
): Promise<{ tx: UnsignedErgoTx; wallet: NautilusWallet; confirmation: SwapConfirmation }> {
  await ensureRustModule()
  const wallet = new NautilusWallet()
  const {
    pool,
    inputIsErg,
    inputAmountRaw,
    maxSlippagePercent = DEFAULT_MAX_SLIPPAGE_PERCENT,
    minExecutionFeeNErg = DEFAULT_MIN_EXECUTION_FEE_NERG,
    nitro = DEFAULT_NITRO,
    uiFeeBps = DEFAULT_UI_FEE_BPS,
    uiFeeAddress,
  } = opts

  const uiFee = (inputAmountRaw * BigInt(uiFeeBps)) / 10_000n
  if (uiFee > 0n && !uiFeeAddress) throw new Error('uiFeeAddress is required when uiFeeBps > 0')

  const preview = previewSwap(pool, inputIsErg, inputAmountRaw, maxSlippagePercent)
  if (!preview) throw new Error('Invalid input amount')

  const { ergAsset, tokenAsset } = getPoolAssets(pool)
  const inputAsset = inputIsErg ? ergAsset : tokenAsset
  const outputAsset = inputIsErg ? tokenAsset : ergAsset
  const minOutput = new AssetAmount(outputAsset, preview.minOutputAmount)

  const vars = swapVars(minExecutionFeeNErg, nitro, minOutput)
  if (!vars) throw new Error('Could not compute swap parameters for this pool/amount')
  const [exFeePerToken, extremums] = vars

  const changeAddress = await wallet.getChangeAddress()
  // A real bug found via /swap-test: `pk` needs the address's actual
  // public key (hex), not the bech58 address string itself — passing the
  // address directly produced "08cd" (the P2PK sigma-prop prefix,
  // SigmaPropConstPrefixHex) glued straight onto the address text, which
  // failed to decode as hex the moment the order box's script tried to
  // embed it. publicKeyFromAddress only returns a value for a genuine
  // P2PK address, which a wallet's own change address always is.
  const pk = publicKeyFromAddress(changeAddress)
  if (!pk) throw new Error(`Wallet change address is not a P2PK address: ${changeAddress}`)
  const networkContext: NetworkContext = await explorer.getNetworkContext()
  const minerFeeNErg = 1_100_000n // standard Ergo network min fee, same as every other real swap tx on-chain

  const target: OverallAmount = {
    nErgs: inputIsErg ? inputAmountRaw + extremums.maxExFee + uiFee + minerFeeNErg : extremums.maxExFee + uiFee + minerFeeNErg,
    assets: inputIsErg ? [] : [{ tokenId: inputAsset.id, amount: inputAmountRaw }],
  }
  const selection = await wallet.select(target)
  if (!('inputs' in selection)) throw new Error(`Not enough funds in wallet: ${selection.message}`)

  const actions = makeNativePoolActionsSelector(uiFeeAddress ?? changeAddress)(pool)
  const txRequest = await actions.swap(
    {
      pk,
      poolId: pool.id,
      poolFeeNum: Number(pool.feeNum),
      baseInput: new AssetAmount(inputAsset, inputAmountRaw),
      quoteAsset: minOutput.asset.id,
      minQuoteOutput: extremums.minOutput.amount,
      exFeePerToken,
      maxExFee: extremums.maxExFee,
      uiFee,
    },
    {
      inputs: selection,
      selfAddress: changeAddress,
      changeAddress,
      feeNErgs: minerFeeNErg,
      network: networkContext,
    },
  )
  const tx = txAssembler.assemble(txRequest, networkContext)

  // Last line of defense before this transaction is ever offered to the
  // wallet for signing — see assertSafeSwapTx's own header comment.
  // Deliberately runs unconditionally, inside buildSwapTx itself rather
  // than left for each caller to remember to call separately, so it
  // can't be skipped by a future UI path.
  assertSafeSwapTx(tx, {
    inputIsErg,
    inputAmountRaw,
    inputAssetId: inputAsset.id,
    maxExFee: extremums.maxExFee,
    uiFee,
    pk,
    changeAddress,
  })

  const confirmation: SwapConfirmation = {
    poolId: pool.id,
    inputAssetId: inputAsset.id,
    inputAmountRaw,
    minOutputAssetId: minOutput.asset.id,
    minOutputAmountRaw: extremums.minOutput.amount,
    recipientAddress: changeAddress,
  }

  return { tx, wallet, confirmation }
}

// EIP-12 wallets commonly reject sign_tx/submit_tx with a plain
// {code, info} object rather than throwing a real Error — confirmed live
// (Nautilus) via a real failed swap attempt whose actual reason was
// silently collapsed into a generic "Swap failed" because callers here
// only checked `err instanceof Error`. Used by SwapCard for both the
// Spectrum and LithosDex swap paths.
export function describeWalletError(err: unknown, fallback: string): string {
  const raw = rawWalletErrorText(err)
  if (raw && /ErgoTree v3/i.test(raw)) {
    // Confirmed live (2026-12-02): a LithosDex pool's contract is an
    // ErgoTree v3 script (Ergo's v6.0 hard fork), and Nautilus's own
    // release notes (v2.0.0, 24 Nov 2026 — the version that *added* v3
    // signing at all) say Ledger and partial signing still don't support
    // it. A Ledger-connected wallet gets exactly this error on every v3
    // contract, not just this one swap — worth naming instead of leaving
    // as a raw SDK error code nobody not already in this codebase would
    // recognize.
    return 'Your Ledger device can’t sign this yet — Nautilus added ErgoTree v3 support in Nautilus 2.0.0, but not for Ledger (or partial signing) yet. This isn’t fixable from this site; it needs a future Nautilus update, or a non-Ledger wallet address.'
  }
  return raw ?? fallback
}

function rawWalletErrorText(err: unknown): string | null {
  if (err instanceof Error) return err.message
  if (err && typeof err === 'object') {
    const { info, message, code } = err as { info?: unknown; message?: unknown; code?: unknown }
    const text = [info, message].find((v): v is string => typeof v === 'string' && v.length > 0)
    if (text) return typeof code === 'number' ? `${text} (code ${code})` : text
  }
  if (typeof err === 'string' && err.length > 0) return err
  return null
}

// Signs an already-built transaction via the wallet extension — split
// from buildSwapTx (above) so a caller can inspect the exact unsigned
// transaction first (see that function's comment for why).
export async function signSwapTx(tx: UnsignedErgoTx, wallet: NautilusWallet): Promise<ErgoTx> {
  return wallet.sign(tx)
}

// Submits an already-signed transaction to the network via the wallet
// extension (which broadcasts it, same as Spectrum's own site does) —
// returns the real transaction id.
export async function submitSignedSwap(tx: ErgoTx): Promise<string> {
  if (!window.ergo) throw new Error('Wallet not connected')
  return window.ergo.submit_tx(ergoTxToProxy(tx))
}

// Raw on-chain amount (bigint, in the asset's smallest unit) <-> a human
// decimal string — shared by the swap UI's input field and preview
// labels so parsing/formatting stays in one place.
export function parseDecimalToRaw(text: string, decimals: number): bigint | null {
  const trimmed = text.trim()
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === '' || trimmed === '.') return null
  const [whole, frac = ''] = trimmed.split('.')
  if (frac.length > decimals) return null
  const paddedFrac = frac.padEnd(decimals, '0')
  try {
    return BigInt((whole || '0') + paddedFrac)
  } catch {
    return null
  }
}

export function formatRawAmount(raw: bigint, decimals: number, maxFractionDigits = 6): string {
  const negative = raw < 0n
  const abs = negative ? -raw : raw
  const divisor = 10n ** BigInt(decimals)
  const whole = abs / divisor
  const frac = (abs % divisor).toString().padStart(decimals, '0').slice(0, maxFractionDigits).replace(/0+$/, '')
  const sign = negative ? '-' : ''
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`
}
