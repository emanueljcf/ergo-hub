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

**Trigger:** none specific — a "nice to have more," not gated on going
live. Worth revisiting if the swap feature sees more real usage, or a
future audit wants an extra layer.

**Status:** not started. The core protection (`assertSafeSwapTx()`,
commit `4d09c16`) already guarantees the order box's recipient, pool, and
amounts are correct before a signature is ever requested — this item
would just make that guarantee visible to the human in plain text (pool,
min-output, recipient re-read from the actual built transaction, not the
pre-build preview) as an extra UI confirmation step. Mentioned in the
original security review as worthwhile-but-not-load-bearing.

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

---

*(New entries go above this line. Same shape: Trigger, Status,
background link if relevant.)*
