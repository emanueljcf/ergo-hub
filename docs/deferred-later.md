# Deferred / "do later" list — Ergo Hub

Real ideas, worth doing, but deliberately NOT applied right now — either
because they depend on something that hasn't happened yet (going live, a
real domain existing), or because the tradeoff only makes sense at a
later point. When a good idea comes up mid-conversation that fits this
shape, it gets logged here instead of implemented immediately, so it
isn't lost and isn't done before its time either.

Each entry: **Trigger** (what has to be true before this makes sense),
**Status** (prepared / partly done / not started), background if useful.

Claude: re-read this file whenever the user mentions deploying, going
live, buying a domain, opening this up publicly, or anything else that
sounds like one of the triggers below — and proactively flag whatever's
ready to act on.

---

## 1. Production hosting hardening (HTTPS + HSTS + CSP)

**Trigger:** the moment there's a real domain pointing at a real public
IP for Ergo Hub — i.e. actually going live, not before.

**Status:** fully prepared, not active. `deploy/Caddyfile` in this repo
has a ready-to-use reverse proxy + automatic TLS + full security-header
config — see that file's own comments for what each header does and why.
Nothing needs inventing at launch time, just:
1. Point DNS at the server (needs ports 80/443 actually reachable from
   the internet — won't work from behind a home router without port
   forwarding, or use a VPS/reverse tunnel instead).
2. Fill in the real domain in `deploy/Caddyfile` (currently a
   placeholder, `ergohub.example.com`).
3. `npm ci` + build both `frontend/` and `backend/` for real (see #2).
4. `caddy run --config deploy/Caddyfile`, or wire it into a systemd
   service (ask for one when this is actually happening — a 5-minute
   addition once the real paths/user are settled).

Background: see the swap-transaction security review, 2026-09-06
(project memory) — this closes the "network attacker tampers with the JS
in transit" vector for the real-money swap feature specifically, on top
of being general good practice for any public site.

## 2. `npm ci`-only production builds

**Trigger:** same as #1 — the first real deploy.

**Status:** partly done already, not fully deferred — `@ergolabs/ergo-
dex-sdk` and `@ergolabs/ergo-sdk` are pinned to exact versions in
`frontend/package.json` as of commit `4d09c16`, lockfiles committed.
What's still deferred: actually using `npm ci` (never `npm install`) in
whatever the real deploy script/CI ends up being — there isn't one yet,
since nothing is deployed. Reminder to bake that in when a deploy
pipeline gets built, not left as a manual habit to remember.

## 3. Human-readable "review before signing" step in SwapCard

**Status:** done (commit `ba2bd9c`, 2026-12-02). `SwapCard` now builds
the transaction first and shows a review panel (exact amount, minimum
received, and the recipient/refund address re-read from the built
transaction itself, not the pre-build preview) before "Confirm & sign"
ever asks the wallet for a signature.

**Also done in that same commit, bigger than this item originally was:**
the whole swap venue moved off Spectrum Finance to LithosDex. Spectrum
announced winding down in Aug 2025 (`spectrum.fi/sunset-notice`) and is
no longer a supported project — its pools still traded as of 2026-12-02
(contracts are public/permissionless, someone's bot still fills orders),
but with no team behind it that could stop at any time with no recourse.
LithosDex (`frontend/src/lib/lithosSwap.ts`, ported from the LithosDex
connector of `github.com/YOLO-Sigmachain/gateway`, Apache-2.0) is both
actively maintained and structurally safer: a one-step atomic swap (the
trader's own transaction spends the pool box and creates its successor,
no separate order box, no off-chain executor bot to depend on). The old
Spectrum path (`spectrumSwap.ts`) is left in the repo, unused, in case a
future decision wants it back as a second venue.

**Not yet done — real risk, flag before relying on this for real funds:**
the actual sign/submit path (`buildLithosSwapTx` → wallet signature →
broadcast) has only been verified against real on-chain data for
discovery/pricing/preview (confirmed live: finds the real LIT pool,
passes its deployment check, implied price matches the known real price).
It has never been exercised with a real connected wallet end to end.
Test a small real swap (e.g. 1 ERG) manually before trusting this for
anything larger.

## 4. Real-money Texas Hold'em poker — investigated, not recommended yet

**Trigger:** none yet — this needs a "yes" on the legal/regulatory
question below before it makes sense to spend more engineering time on
it at all. Revisit only if that changes.

**Status:** researched (Opus agent, 2026-09-07), not started, actively
NOT recommended as described. The user's original idea — deposit ERG,
escrow it in a smart contract, release to the winner — solves the easy
part (where the money sits) but not the hard part (who deals the cards
without being able to cheat or collude). None of the three architectures
investigated solve card-dealing cleanly:
- **Custodial escrow** (our backend deals/judges, contract is just a
  vault): the only version buildable by one person (3-6 weeks with a
  2-of-3 escrow + timeout refund), but it's honestly just a centralized
  casino with an on-chain veneer — the contract can't stop the backend
  from cheating or stealing.
- **State-channel-style** (players co-sign the outcome, contract only
  resolves disputes): makes payout trustless, not the game itself — if
  the backend still deals cards, it can still favor an accomplice.
  6-12 months for a small team, doesn't fix the core problem.
- **Full "mental poker"** (players themselves shuffle via commutative
  encryption, zero-knowledge proofs, no dealer at all): the only
  approach that's actually trustless in dealing. Ergo has the right
  primitive for verifiable card *reveal* (`proveDHTuple`) but no
  practical way to prove a 52-card shuffle was done honestly without
  building an enormous, extremely expensive hand-rolled script — and
  even solved, no cryptography stops players from colluding by sharing
  their own hole cards with each other out of band (a well-documented,
  unsolved limitation of every mental-poker system, including the best-
  funded real attempt, Virtue Poker/ConsenSys, whose co-founder stepped
  down in Jan 2025 after 9 years looking for new leadership).

No poker project exists anywhere in the Ergo ecosystem (only simple
coinflips and one now-inactive casino were found).

**Why this risk category is worse than the swap feature:** a swap bug
produces one badly-built transaction — visible, contained, fixable next
time. A poker/shuffle bug is silent and systematic (a player wins
slightly more than they should, every hand, for weeks before anyone
notices) and, since Ergo boxes carry an immutable script, not
patchable after funds are already sitting under the buggy contract.

**Separately, and first:** operating real-money poker publicly is a
regulated gambling activity in nearly every jurisdiction, Portugal/EU
included — independent of how good the technical solution is. Not legal
advice, just a flag: answer this before writing a single line of
contract, since it's the cheapest question to resolve and could end the
whole idea on its own.

**Concrete next steps, in order, IF this gets revisited:**
1. Answer the legal/regulatory question first.
2. Cheap learning exercise: port `headsOrTails.md` (a real, complete
   2-player commit-reveal coinflip contract from the official
   `ergoplatform/ergoscript-by-example` repo) to this stack with
   Nautilus — days, not months, and immediately shows whether the
   commit-reveal/timeout mechanics are even comfortable to work with.
3. Check whether Nautilus supports signing individual inputs of a
   multi-party transaction (`sign_tx_input`, EIP-12) — today
   `frontend/src/lib/wallet.ts` only declares `sign_tx` (whole-tx), and
   without per-input signing the state-channel/mental-poker options are
   blocked from the start.
4. **The pragmatic 80%-value/5%-risk alternative, if the goal is just
   "something real-money to play on the site this year":** a
   player-vs-house game (dice, coinflip, blackjack) instead of
   player-vs-player poker — provably fair via player↔house commit-
   reveal and house collateral, no multi-party shuffling, no collusion
   possible, small contract. This is what the gambling projects that
   actually exist on Ergo do.

## 5. Tracking USE (DexyUSD) via CRUX triangulation — price discrepancy unresolved

> **Resolved 2026-10-28 — no real market exists.** CruxFinance's own backend
> API (`api.cruxfinance.io/spectrum/token_list`) shows USE's pool at 0.004 ERG
> liquidity and zero trades ever; the old ~$1.01 was from a different point
> in time. USE is now hidden site-wide (`MANUALLY_HIDDEN_TOKEN_IDS` in
> routes/prices.ts, excluded in tokenSelection.ts) — no data deleted. Unhide
> if a real pool appears. Separately: `kushti/dexy-stable` issue #16 (opened
> 2026-10-07, still open) is a disclosed, not-yet-exploitable storage-rent
> vulnerability in the Dexy contracts — no hack found anywhere.

**Trigger:** whenever someone (the user, or a future session) wants to
actually resolve the discrepancy below — no external dependency, just
needs more on-chain digging than one turn had room for.

**Status:** investigated, not shipped, `spectrum.ts` left unchanged.
USE (DexyUSD, Alex Chepurnoy's stablecoin — see CLB USE's own
description for the connection, and docs.ergoplatform.com/eco/dexy)
has no active ERG-quoted Spectrum pool, so it's invisible to
`getAllErgMarkets()`'s direct-only logic. It does have a real market
quoted in CRUX (a token we already track directly in ERG), so a one-
hop triangulation (USE/CRUX × CRUX/ERG) is mathematically sound and
was implemented — but the resulting price (~$0.53) didn't match
CruxFinance's own live figure for the same token (~$1.01, from a
screenshot the user provided). Checked USE's largest current on-chain
holders directly (Explorer API) looking for the real CRUX/USE pool
box — found none shaped like a genuine 2-asset AMM pool (NFT + LP
token alongside the traded asset, the same shape this project's own
swap-detection already relies on elsewhere). Left genuinely unresolved:
either Spectrum's ticker API's `lastPrice` is stale for this thin,
rarely-traded pair, or CruxFinance sources this specific chart from
something we don't have visibility into (possibly an older, now-closed
direct ERG pool, since the CRUX/USE pool's cumulative volume history
doesn't reconcile with its own reported "last price" either).

**How to apply / where to pick this up:** find the actual CRUX/USE
pool box on-chain (search boxes holding BOTH tokenIds together, not
just USE's top holders by ERG value — the real pool likely holds
little-to-no ERG, so sorting by ERG value misses it) and read its live
reserve ratio directly, bypassing the Spectrum ticker API entirely.
That's the one piece that would actually settle which number (ours or
CruxFinance's) is real. The triangulation *formula* in this write-up
is verified correct against the existing direct-ERG-market convention
— it's specifically this one thin pool's price data that doesn't
reconcile, not the general approach. Don't re-derive the formula from
scratch; the gap is data, not math.

Separately, even once USE's live price is resolved: getting a real
*historical chart* for it (not just a live price) needs a bigger,
separate change — `prices/swapDetection.ts`'s on-chain trade detector
(`sumTokenAt`, `priceErg = amountErg / amountToken`) is built assuming
a pool's other side is always native ERG (`box.value`); a token-vs-
token pool like CRUX/USE needs it generalized to track both sides'
real token deltas and convert through the base token's own historical
ERG price. Not started, not scoped in detail.

## 6. Portfolio value-over-time chart, for every wallet ever active on Ergo

**Trigger:** none — this is "someday, if we decide it's worth the
infrastructure," not gated on an external event. Revisit if the
lighter, per-visitor version (see Status) ships first and the appetite
for the much bigger version is still there afterward.

**Status:** not started, deliberately not the scoped-down version.
Discussed 2026-09-08. Ergo is UTXO-based — the node itself has no
concept of "an address's balance history," only boxes; the only reason
we can list a token's holders today is that we built that index
ourselves, scoped to ~180 tracked tokens. Doing this for literally every
address that has ever existed on Ergo (not just wallets that visit our
own Portfolio page) is a different order of magnitude: a new per-
address-per-day table (100K addresses × 365 days = 36M+ rows/year,
growing forever) and a daily batch job that fetches every one of those
addresses' full multi-token holdings and re-prices them. Sourced from
the public Explorer API, that volume would almost certainly get rate-
limited and would be inconsiderate load on a shared community
resource. Sourced from the local node (our usual faster path), it's a
genuinely heavy sustained daily workload competing with the node's own
job of staying synced with the network — real impact, not
hypothetical.

**How to apply:** the sane, scoped default is snapshotting only wallets
that actually get viewed on our own Portfolio/AddressView pages —
workload scales with our own real traffic, not the entire chain's
address space, and starts small. Build that first if this gets
revisited, not the all-wallets version.

## 7. Historical "wallets holding ≥ threshold ERG" chart (whale-count over time)

> **Done** — shipped as Chain Metrics (2026-09-08, commit `f90bdc0`): the
> genesis replay records ≥100/≥1K/≥10K/≥100K tiers per completed day, full
> history included. Left below for background only.

**Trigger:** none — buildable now if wanted; the *forward-only* version
below has no real blocker. Revisit the *full historical backfill* half
specifically if there's ever a reason to justify that scope.

**Status:** researched 2026-09-08, not started. Real technical link to
item 6 above and to the still-blank "Holders" figure on the homepage's
ERG summary row (see item 8 below) — all three need the same core
computation: walk the chain's *entire* current UTXO set (every
unspent box can hold ERG, unlike a single token's boxes) and group by
owner address. This is a materially bigger job than our existing
per-token holder counts, which only ever scan boxes holding that one
token.

Two genuinely different halves:
- **Forward-only (tractable):** run that same walk periodically (e.g.
  daily) via the local node, and store only the resulting *aggregate*
  bucket counts (e.g. one row per day: `{date, gte_1000, gte_10000,
  gte_100000}`) — a tiny table, nothing like item 6's per-address
  rows. The chart starts as a single point and becomes a real trend
  line over weeks, same shape as any other "we started tracking this
  today" metric on this project.
- **Full historical backfill (the hard half, matching charts already
  seen elsewhere with years of history):** requires reconstructing
  that same bucketed count at *every past point in time*, which means
  replaying the complete ERG balance history of every address across
  the whole chain from genesis — a real "build our own balance ledger"
  project. Meaningfully smaller than item 6 (ERG only, aggregate
  counts only, no per-token multi-asset portfolios) but still a
  substantial, not-quick undertaking.

**How to apply:** if this gets picked up, do the forward-only daily
snapshot first — it's the same computation the ERG Holders count
(item 8) needs anyway, so building one gets most of the other for
free. Treat the full historical backfill as a separate, later decision,
not a blocking prerequisite.

## 8. Populate ERG's own "Holders" figure on the homepage

> **Done** (2026-10-28, commit `d3e8818`) — wired to Chain Metrics, gated on
> the replay reaching the chain tip, with a staleness warning.

**Trigger:** none — tractable now, with a small accepted margin of
error (user explicitly said this is fine).

**Status:** researched 2026-09-08, not started. Currently hardcoded to
"—" in Home.tsx's ERG summary row. The reason it's harder than every
other token's Holders count: those only need to scan boxes holding
that *specific* token (a bounded subset); ERG is the native currency,
so literally every unspent box on the chain qualifies — this is the
exact same "walk the whole current UTXO set, group by P2PK address"
computation items 6 and 7 both need. Not attempted yet mainly because
nothing had previously needed that whole-chain scan; the per-token
holder-count code (tokenStats.ts) has no equivalent for "every box,
regardless of what it holds."

**How to apply:** implement the whole-UTXO-set-by-address walk via the
local node (same node-first/Explorer-fallback pattern already used
everywhere else), reusing the project's already-established P2PK-only
counting rule (decodeErgoAddressType) so contract-held ERG doesn't
inflate the count the same way it was excluded from token holder
counts and circulating supply. Small, acceptable margin of error is
fine per the user — don't block on perfect precision. Doing this also
directly unlocks item 7's forward-only snapshot, since it's the same
underlying scan.

---

## 9. Rate limiting on the public API

**Trigger:** going live (same as #1).

**Status:** not started. Nothing limits request rate today — fine on
loopback, not on the internet. `/api/portfolio` is the one that matters
most: each call fans out to the public Explorer (capped at 100 addresses
per call, but not per client). Options: `@fastify/rate-limit` in the
backend, or Caddy's rate-limit module at the edge.

## 10. Known dependency advisories left in place deliberately

**Trigger:** before the swap feature sees real public use, or the next
time the swap SDK is touched anyway.

**Status:** reviewed 2026-10-28, not fixed.
- `axios@0.21.4` (high) — pulled in by the exactly-pinned
  `@ergolabs/ergo-dex-sdk`/`ergo-sdk`. In a browser its SSRF/credential
  advisories don't apply in practice (fixed URLs, no credentials), and
  forcing a newer axios under real-money code without a real swap test is
  the bigger risk. Revisit with an `overrides` entry + a real small swap.
- Vite 5 / esbuild (moderate, dev server only — Vite binds loopback).
  Needs a Vite major upgrade; check `vite-plugin-wasm` and
  `vite-plugin-node-polyfills` compatibility first, then rebuild and run
  `/swap-test`.

## 11. Database backups

> **Implemented 2026-10-28** (`db/backup.ts`): daily `db.backup()` snapshot,
> `quick_check`ed, gzipped (1.4GB -> ~750MB, ~50s, no visible impact on the
> site), newest 7 kept, refuses to write to the database's own device.
> Target: sdc ("HDD 2.5'' 1", UUID 0284243c-…, 13.5K power-on hours, 0 bad
> sectors) at `/mnt/backup-hdd/ergo-hub`, set via `ERGO_HUB_BACKUP_DIR`.
> Still open: an off-site copy (e.g. rclone to B2) — this only covers the
> NVMe failing, not the whole machine.

**Original status:** not started. `backend/data/ergo-hub.db` (~700MB) has no backup
at all, and rebuilding it means multi-day genesis replays (trades, ERG
holders). better-sqlite3's `db.backup()` gives a consistent online copy
while the backend runs; needs a destination off this disk (the 50-day
outage in Sept/Oct 2026 shows this machine isn't a safe single copy).

## 12. Trade backfill must not switch data source mid-walk

**Trigger:** a newly-listed token starts its genesis backfill while the
node's extraIndex is lagging (e.g. right after a node upgrade).

**Status:** not started; not active today (all 191 tokens are at genesis,
2026-10-28). `backfillTrades` persists progress as a box-history offset,
and the node (newest-first) and Explorer (oldest-first) order history
oppositely — if `fallbackErgoClient` serves one page from each, the saved
offset means different things and ranges get skipped. Fix: make the
backfill path pause (throw) while the index lags instead of falling back.

## 13. Report the zmqpub `newHeight` bug upstream

**Trigger:** none — whenever convenient.

**Status:** worked around (ergo-hub uses `newBlock`). cruxfinance/
ergo-node-zmqpub's ModifierResponse handler deserializes headers with an
ergoref 5.0.x library and `catch { case _ => }` swallows the failure on
v4 headers (mainnet since height 1,628,160, 2025-10-06), so `newHeight`
never fires. Verified with an A/B of the original bridge-network config.

## 14. Ledger can't sign LithosDex swaps (ErgoTree v3 not yet supported)

**Trigger:** Nautilus ships Ledger support for ErgoTree v3 contracts, or
enough Ledger users hit this to justify a workaround before then.

**Status:** confirmed, not fixable from this codebase. LithosDex pool
contracts are ErgoTree v3 (Ergo's v6.0 hard fork). Nautilus 2.0.0
(24 Nov 2026) added v3 signing support at all, but its own release notes
say "Ledger and partial signing don't support them yet" — reproduced
live, 2026-12-02, via a real Ledger-connected wallet attempting a real
swap: `sign_tx` rejects with "ErgoTree v3 isn't supported for this
signing method yet" (code 1). `describeWalletError()` in
`lib/spectrumSwap.ts` recognizes this specific error and explains it in
plain language rather than showing the raw code.

A real fallback exists if this ever needs unblocking sooner: Spectrum
Finance's own pool contracts are ErgoTree v1 (confirmed by reading the
template bytes), so a Ledger wallet CAN sign a Spectrum swap today —
`lib/spectrumSwap.ts` still has the full working implementation, just
unused since the swap venue moved to LithosDex (see item #3). Decided
2026-12-02 not to wire this back in: it would reintroduce dependence on
Spectrum's unsupported, team-abandoned infrastructure (see that same
item) just to work around a wallet gap that's actively being closed —
Nautilus shipped v3 support for everyone else only a week before this
was found. Revisit if Nautilus's Ledger gap drags on, or real users keep
hitting this.

## 15. NFT-gated "Pro" tier — investigated, technically sound IF done server-side

**Trigger:** a decision to actually build it — nothing blocks starting,
this is scoping/feasibility only.

**Status:** investigated 2026-12-02, not started. Idea: hold a specific
NFT (one collection) in your connected wallet -> some data that's
otherwise blurred/withheld becomes visible.

**The one finding that matters more than anything else below:** a
frontend-only "fog" — CSS blur, a `filter` on a number that's already in
the page's HTML/JS/API response — is not access control, it's a decoration.
Anyone can read it via devtools' Network tab, view-source, or just
deleting the blur class; no real skill needed, this is not a hypothetical
attack. **The only real version of this feature withholds the actual
value at the backend** until that specific visitor has been verified to
hold the NFT — the frontend for a non-holder must receive a masked value
(`null`, `"•••"`, a rounded/truncated figure), never the real one dressed
up to look hidden. If the eventual design can't clear this bar, it isn't
this feature, it's a UI suggestion with no teeth.

**What "verified to hold the NFT" requires, concretely (this part is
genuinely buildable, pieces already exist):**
1. **Prove wallet ownership, not just a claimed address.** A connected
   EIP-12 wallet (Nautilus) can `ergo.sign_data(address, message)` in the
   browser; the backend verifies that signature against the claimed
   address (`sigma-rust`'s `verify_signature(addr, message, signature)`,
   exposed via `ergo-lib-wasm-nodejs` — not currently a backend
   dependency, would need adding; worth first checking whether the local
   node itself exposes an equivalent verification endpoint before adding
   a new one). Ergo's own `EIP-0028` ("ErgoAuth") formalizes this exact
   flow for anyone who wants the standardized version instead of a
   bespoke sign-a-nonce-and-verify-it loop. Sign a message with a short
   expiry (the docs' own tutorial suggests this), issue a session/JWT
   after verification, re-check periodically rather than on every
   request — on-chain reads aren't free, and this already sits right
   next to CLAUDE.md's own existing rule ("Don't reintroduce a write
   endpoint keyed by address without wallet-signature auth") — this
   would be the first real use of that rule, not a new category of risk.
2. **Decide what "belongs to this collection" means, verifiably.** Two
   honest options, not mutually exclusive:
   - **Simple, good enough for a small/fixed-supply curated collection:**
     maintain our own list of that collection's real token IDs (fetched
     once, the same way this project already reads any other token
     metadata) and check whether the verified wallet's own token list
     (already fetched today for the portfolio page — `useAddressPortfolio`
     / `routes/portfolio.ts`) intersects it. Manual-list maintenance is
     the honest cost of this option — fine for one curated collection,
     not a general "any collection" feature.
   - **Trustless, more engineering:** Ergo's `EIP-24`/`EIP-34` collection
     standard ties a genuine collection member to a shared "collection
     token" referenced by its own issuer/minting box — verifying this
     on-chain per NFT (rather than trusting a maintained list) is
     possible but means reading and checking mint-time box data, not
     just "is this tokenId in my set."
   Start with the simple option; it's genuinely sufficient unless the
   collection's membership changes in ways nobody tracks.
3. **A sold/transferred NFT should eventually revoke access.** A
   time-boxed session (re-verify every N hours/days, not every request)
   is the standard, accepted tradeoff for this entire category of
   feature elsewhere (see "token gating" as a general e-commerce/Web3
   pattern) — a brief window of stale access after a sale is a known,
   accepted cost, not a design flaw to solve away.

**Recommendation:** worth building if there's a reason to (a specific
collection, a specific reason to charge/gate). The mechanism is sound;
nothing here needs inventing from scratch. The failure mode to actively
guard against during implementation is building the "fog" first and the
real backend gate second — build the gate first, or don't ship the fog
at all until it exists.

## 16. ERG-only NFT marketplace (list/buy/sell) — investigated, real candidate found: Mew Mart

**Trigger:** a decision to actually build it — nothing blocks starting,
this is scoping/feasibility only.

**Status:** investigated 2026-12-02, not started. Revised the same day:
the user confirmed SkyHarbor and Ergo Auction House/Trade House — this
entry's first-pass "real alternative" candidates — have both shut down;
neither showed up as clearly dead in a web search (SkyHarbor's docs page
still describes it as live, undated), so treat the user's on-the-ground
knowledge as current over a stale doc page. The user pointed to **Mew
Mart** (`mart.mewfinance.com`, part of Mew Finance — the same project
behind the MEOW token this site already tracks) as where Ergo NFT trading
actually happens now. Investigated that lead directly on-chain; it's real.

**The contract itself is simpler than an AMM, which isn't the hard part
here.** A fixed-price sale needs no curve math, no reserves, no
slippage — just a box holding 1 NFT whose script requires the spending
transaction to also pay at least the asking price to the seller's
address, with the buyer's output receiving the NFT. Structurally easier
than what `lib/lithosSwap.ts` already does today.

**Mew Mart's "Sell v2" contract is real, public, and live right now —
confirmed directly, not taken on faith:**
- Source: `github.com/AcoSmrkas/mew-smart-contracts` (a personal GitHub
  account, not an official Mew Finance org — worth noting, but the repo
  is public, has a `verify`/`verify:chain` script that recompiles each
  `.es` source and checks the byte output against the address actually
  deployed on mainnet, and lists deployed addresses in `deployed.json`).
  Mart alone has 5 live contracts: `Sell v2`, `Escrow sell v2`,
  `Offer v2`, `Escrow offer v2`, `Partial fill V3`.
- **ErgoTree v1** — confirmed from `deployed.json`'s own
  `treeVersion` field. This matters a lot given this project's own
  recent history: LithosDex's pools are ErgoTree v3, which Nautilus
  still can't sign for a Ledger-connected wallet as of today (see item
  #14) — Mew Mart's contracts don't have that problem for anyone.
- **Confirmed genuinely live, not dead code**: queried the real deployed
  `Sell v2` address (`H3AA3MD4...`) directly against the public Explorer
  API — one real, current, unspent listing right now (an NFT named
  "Cybercitizen #2100", register data tagged literally `MewMart,
  Cyberverse,Sell`). `Partial fill V3` also has one live listing;
  `Escrow sell v2` and `Offer v2` have none right now. So: real, but
  quiet — on the order of a couple of live listings total at the moment
  checked, not a thriving market. Worth rechecking before investing
  engineering time, in case this was an unusually quiet moment.
- The deployed `Sell v2` ergoTree itself (read directly from the live
  box) is a multi-branch script keyed on a context-variable byte,
  clearly supporting more than one spending path (at minimum: a cancel
  path back to the seller, and a buy/settle path paying out to the
  seller's `R5` pubkey and a separate fee recipient) — consistent with
  the repo's own one-line description, "the seller can cancel at any
  time," fee "of at least 2%." The exact register layout (R4 = price as
  `CBigInt`, R5 = seller `SigmaProp`, R6/R7/R8/R9 = fee/royalty/metadata
  fields) would need the actual `contracts/mart/sell.es` source read
  line-by-line before building a buy transaction against it — not done
  yet, this was box-level inspection only.

**Security history — real, but a different category of risk than a
contract bug:** both the docs and the contracts repo's own README
confirm a **June 2026 backend/server compromise** ("seed-breach
response" per the docs; the repo says "our backend server was
compromised"). Response: every contract with a compiled-in fee address
was redeployed as a new version with only that key rotated (`Sell v2`
etc. are the *post-incident* versions; the `v1 (June 2026)` entries in
`deployed.json` are the compromised-era ones, now `"status": "previous"`
and presumably still holding whatever wasn't moved out). The MEOW
re-mint this project already knows about (`prices/markets.ts` /
`tracked_tokens`' own MEOW description) was part of the same incident.
The repo's own claim — **"No contract was exploited in the incident"**
— is the operator's own characterization, not an independent finding;
no third-party audit was found for Mart specifically, and the project's
own docs are explicit that byte-matching a recompiled contract to its
deployed address "does not establish an independent security audit or
guarantee returns." Net: this looks like an infrastructure/key-custody
incident, not a smart-contract logic flaw — a materially different risk
than "the escrow math itself can be tricked" — but it's still a real,
fairly recent breach at the project operating the contracts in question,
not a clean record.

**Revised recommendation, updated again 2026-12-02:** the user explicitly
does not want to display Mew Mart's own listings — the goal is ergo-hub's
own, independent marketplace (its own listings, its own liquidity, not a
front end onto someone else's). Mew Mart's role here is as a reference
design, not an integration target: it's the best real, currently-live,
publicly inspectable, Ledger-compatible (v1) fixed-price NFT sale
contract found on Ergo, so it's the one worth reading line-by-line before
designing our own — a genuinely independent contract still needs exactly
the same cancel/buy/fee logic this one already implements and has running
on mainnet, and copying a proven shape (the way `lithosSwap.ts` ported
LithosDex's swap rules rather than inventing new AMM math) is safer than
designing the escrow logic from scratch. Concrete next step, if this gets
picked up: read `contracts/mart/sell.es` and the repo's `test/` suite in
full (not just the deployed box inspected above, which only showed the
compiled script) to understand the exact register/redeemer shape, then
design ergo-hub's own listing contract against that understanding —
distinct tokens/addresses/deployment from Mew Mart's, holding our own
site's listings, but not reinventing the underlying mechanics.

## 17. Skill-game (e.g. chess) ERG wagering, no randomness — investigated, different shape of problem than poker (item #4)

**Trigger:** same as item #4 — a "yes" on the legal question below, plus
(new for this one) a decision to build an actual real-time two-player
game, which is its own substantial feature independent of the escrow
contract.

**Status:** investigated 2026-12-02, not started. The user's framing was
explicitly "no randomness, unlike poker" — true, and it does remove one
of poker's two real problems (there's no shuffle to fake, no RNG to
distrust), but it doesn't remove the other one, and it adds a new one of
its own.

**Full on-chain move validation (the contract itself knows the rules of
chess and enforces every move) is not practical — this is a real,
repeatedly-confirmed finding across blockchains, not a guess.** Several
real EVM projects implement this and report it as expensive and
code-hard-to-read even on far more mature, Turing-complete scripting
environments than ErgoScript; the common, pragmatic pattern industry-wide
is the opposite of full on-chain validation: keep the actual game
off-chain, use the chain only for the stake/escrow and the final payout.
Ergo's own official example closest to this shape, a two-player
rock-paper-scissors contract (`docs.ergoplatform.com/dev/scs/tx/
rock-paper-scissor/`), works precisely because rock-paper-scissors is one
move with a commit/reveal step — nothing like encoding full chess legality
(piece movement, check, checkmate, castling, en passant, draws) as an
on-chain state machine. Chess specifically would be a dramatically larger
undertaking than rock-paper-scissors, not a small step up.

**The realistic design, if this gets built:**
1. The actual game is played on ergo-hub itself (a real-time, two-player
   chess UI — legal-move validation, check/checkmate/draw detection,
   clocks) — this is a substantial web feature on its own, unrelated to
   Ergo, and hasn't been scoped at all here.
2. Both players deposit their stake into a small escrow box up front
   (simple ErgoScript, nowhere near AMM-swap complexity).
3. **Settlement should be cooperative-first, with an arbiter fallback,
   not "we hold the key and decide every payout."** When the game ends,
   both players' wallets sign a release transaction paying the agreed
   winner — in the honest case (which is the overwhelming majority: the
   loser has no reason to refuse once checkmate is on the board in front
   of both of them) this needs no judgment call from anyone, including
   us. Only if one player refuses to cooperate (a sore loser trying to
   grief the other out of their stake) does it fall back to a
   time-locked arbiter path, decided against the authoritative game
   record our own server already has (the same way any online chess
   site already determines who won). This keeps "ergo-hub holds a key
   that can move your stake" to a rare dispute backstop instead of the
   normal path for every single game — the same category of custody
   concern flagged for Mew Mart's compromised fee key (item #16) and
   Spectrum's own UI fee mechanism (`spectrumSwap.ts`), worth minimizing
   here for the same reason.

**Legal — flagged the same way as item #4, not cleared, not legal
advice:** the user's own framing (skill vs. chance) is a real legal
distinction in some jurisdictions — several US states, for instance,
exempt "bona fide contests of skill" from their gambling definitions,
which chess with no hidden/random element arguably fits better than
poker does. This is NOT the same as "therefore it's legal here" —
whether a stakes-based skill game counts as regulated wagering at all,
independent of the skill/chance question, varies by jurisdiction
(Portugal/EU specifically not checked), and nothing here should be read
as having resolved that question. Same instruction as item #4: answer
this for real, with someone qualified to answer it, before writing a
contract line.

**Recommendation:** technically more tractable than poker in the one
place poker was hardest (no fairness-of-randomness problem to solve) —
but it trades that for a different, non-blockchain problem of its own
(building an actual correct, real-time two-player chess implementation
is real engineering effort, unscoped here) and does not remove the legal
question, only possibly changes which way it leans. Worth a real legal
answer before any further engineering time goes into either part.

**Other games fitting this exact shape** (site runs the game, chain only
does the stake/escrow; no randomness; one objective, dispute-proof
winner), in rough order of how much game-logic engineering they'd need —
asked for and reasoned through 2026-12-02, not independently researched
per-game the way the blockchain mechanics above were:
- **Easiest, real wagering appeal:** Connect Four and Othello/Reversi —
  simple fixed rules, an unambiguous win condition with no edge-case
  judgment calls, small rules engines. Probably the right first game to
  prove the escrow design out before chess specifically.
- **Checkers** — same category as chess (no roque/en passant/promotion
  complexity to get wrong), meaningfully smaller rules engine.
- **More engineering, still viable:** Chess (as above) and Go — Go's
  final scoring has genuinely hard edge cases (disputed "life and death"
  of a group at the board's end) that are harder to get unambiguously
  right than chess's rules, despite Go's simpler per-move rules.
- **Avoid or needs real extra design:** Tic-tac-toe (solved — perfect
  play always draws, which defeats the point of a decisive wager);
  anything with a die roll or a randomized deal (backgammon, standard
  dominoes) reintroduces exactly the fairness-of-randomness problem this
  idea was chosen to avoid; Battleship-style hidden-board games have a
  real, known cryptographic commit-reveal solution but a meaningfully
  harder protocol/UI to build correctly than a shared-visible-board game.
- **Suggested order if this gets picked up:** prove the cooperative-
  sign/arbiter-fallback escrow design against Connect Four or Checkers
  first (cheap to get right), then decide whether chess specifically is
  worth its larger rules-engine investment.

---

*(New entries go above this line. Same shape: Trigger, Status,
background link if relevant.)*
