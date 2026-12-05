# Ergo Hub

Public portfolio and analytics site for the Ergo blockchain, in the style of taptools.io / cruxfinance.io. Monorepo with a Fastify backend and a Vite/React frontend.

**This project is deliberately separate from `ergo-node-chat`** (the local node manager). The Node Manager has access to the node's API key and can control the process — it must stay local-only. The Hub is meant to be public, with no access to the node's credentials. Do not share the API key, and never give the Hub any ability to control the node process.

One narrow, deliberate exception to "no access to the node": `backend/src/ergo/nodeClient.ts` reads the node's key-less, read-only `/blockchain/*` REST routes (enabled by `extraIndex = true` in `~/ergo-node/ergo.conf`, approved explicitly for this) as a faster alternative to the public Explorer API, always with an Explorer fallback if the node is unreachable (see `ergo/fallbackClient.ts`). This is a read-only data source, not shared backend/ports/control — the isolation that actually matters (credentials, process control) still holds.

## Project structure

```
ergo-hub/
├── backend/src/
│   ├── index.ts               # Fastify app entry point
│   ├── ergo/
│   │   ├── explorerClient.ts  # Wraps the public Ergo Explorer API (api.ergoplatform.com)
│   │   ├── nodeClient.ts      # Reads the local node's /blockchain/* routes (extraIndex) — see note above
│   │   ├── fallbackClient.ts  # Shared node-first/Explorer-fallback wrapper used by prices/*
│   │   ├── address.ts         # Ergo P2PK/P2S address derivation + decoding (no ErgoTree parsing needed)
│   │   └── labels.ts          # Known-contract address labels (cruxfinance/ergo-address-labels)
│   ├── chain/emission.ts      # Ergo's emission + EIP-27 reemission schedule (pure, tested) — Chain Metrics' Supply tab
│   ├── db/                    # better-sqlite3 — trades, token_boxes (local balance index), tracked_tokens, erg_balances, chain_daily_* (Network/Activity tabs)
│   ├── prices/                # Real swap detection, token selection/sync, CoinGecko + Spectrum clients, ZMQ feed
│   │   └── swapDetection.ts   # Pure AMM swap-parsing logic — no side effects, safe to unit test directly
│   ├── explorer/              # Our own explorer: model.ts (normalize node/Explorer/mempool answers, decode registers), describe.ts (what a tx did), source.ts (node first, Explorer fallback)
│   ├── routes/                # tokens, prices, portfolio, labels, ergHistory, chainMetrics, explorer
│   └── util/memoize.ts        # Shared "cache an async fetch behind a TTL" helper
├── frontend/src/
│   ├── explorer-site/          # The explorer as its own site (explorer.html, :5181)
│   ├── App.tsx                 # Routes: / (Ecosystem), /tokens/:id, /portfolio, /chain-metrics, /rosen, /nfts, /create, /explorer, /tx/:id, /block/:id (id or height), /token/:id, /box/:id, /status, /chat, /games, /games/chess/:id, /games/player/:address, /address/:address, /swap-test (dev builds only)
│   ├── components/, hooks/, lib/, pages/
├── .env                        # see .env.example (gitignored)
└── package.json
```

Security/privacy baseline (audit, 2026-10-28):
- Backend binds `127.0.0.1` (`HOST`), no CORS — the frontend is always same-origin (Vite proxy in dev, Caddy in prod).
- No server-side per-wallet data: favorites live in the browser's localStorage. Don't reintroduce a write endpoint keyed by address without wallet-signature auth.
- Request logs redact Ergo addresses and omit visitor IPs (`index.ts`'s req serializer + custom 404 handler).
- Validate every route param at the boundary (see `TOKEN_ID_PATTERN` in routes/tokens.ts, `parseAddresses` in routes/portfolio.ts).
- `npm run build` must pass — it was silently broken until this audit, because only the dev server was ever run.

Every tracked token gets identical, full treatment — real swap detection, local balance index, on-chain metadata — no "curated" or "top N" subset. `prices/tokenSelection.ts` tracks every Ergo token with a real, currently-active ERG-quoted market on Spectrum, re-synced every 30 minutes.

All UI copy is in English (the product is meant to be public-facing); code comments and this file follow the same convention.

## Running the project

The backend runs permanently as a systemd user service, `ergo-hub-backend`
(versioned at `deploy/ergo-hub-backend.service`, copy to
`~/.config/systemd/user/` after editing it, then `systemctl --user daemon-reload`).
It starts at boot, ordered after `ergo-node`, and runs the TypeScript source
directly (no build step), without watch mode. **After changing backend code,
restart it.** `npm run dev`/`dev:backend` would collide with it on :3002, so
only run the frontend in dev:

The frontend dev server (Vite, :5180) is a user service too, `ergo-hub-frontend`
(`deploy/ergo-hub-frontend.service`), so the site stays up when a terminal or
Claude session closes. Vite hot-reloads frontend edits; no restart needed.

```bash
npm run install:all
npm run site:restart     # frontend service (:5180, proxies /api to :3002)
npm run site:logs
npm run hub:restart      # after backend changes
npm run hub:logs         # journalctl -f
npm run hub:status
```

The ergo-node-chat dashboard (`~/ergo-node-chat`, "Ergo Hub" tab) shows this
service's state/logs and has a stop/start switch. Its stop runs
`systemctl --user disable --now`, so a stopped backend stays stopped across
reboots until it's started again from there (`enable --now`).

## Tests

```bash
cd backend && npm test   # Node's built-in test runner, no extra dependency
```

Covers pure, side-effect-free logic only: `ergo/address.test.ts` (address
derivation/decoding), `prices/swaps.test.ts` (AMM swap detection — buy/sell
parsing, the pool-address heuristic, miner-fee exclusion),
`db/trackedTokens.test.ts` (ticker-symbol collision handling),
`chain/emission.test.ts` (emission/reemission schedule, cross-checked against the chain). Runs against
an in-memory SQLite instance (`ERGO_HUB_DB_PATH=:memory:`, set by the test
script) — never the real database file.

`prices/swaps.ts` has module-level background jobs that start real
network/DB activity the instant it's imported (confirmed the hard way:
importing it from a test hung the test process forever). Its pure
detection logic lives in `prices/swapDetection.ts` instead, which has zero
side effects and is what the tests import. Follow the same split for any
other module that mixes pure logic with a `void someLoop()` at module
scope — don't import the side-effecting module directly from a test.

## Data sources

- **Explorer API** (`api.ergoplatform.com`) — addresses, token balances, box history, DEX. Public, no API key. Fallback source when the local node is unreachable.
- **Local node** (`~/ergo-node/`, via `ERGO_NODE_URL`) — same box-index data as Explorer, but local and fast (`extraIndex` routes). Preferred source — see the isolation note above.
- **Spectrum Finance API** (`api.spectrum.fi`) — token prices/markets in ERG. `baseVolume` is cumulative, not a real 24h figure (confirmed by testing) — real 24h volume/period-change/candles come from our own trade ledger instead (`prices/history.ts`), built by detecting real AMM swaps on-chain (`prices/swapDetection.ts`).
- **CoinGecko API** — ERG/USD/EUR/BTC rates and ERG market data. Free tier, no key (none is read by the code). Wired in (`prices/coingecko.ts`).
- **Rosen Bridge** — config (lock address, fee-config NFT, token map) from the latest `rosen-bridge/contract` GitHub release; bridge events from the trigger boxes Rosen's watchers create on Ergo (`data/rosenTriggers.ts`, read via the Explorer); fees via Rosen's own `@rosen-bridge/extended-minimum-fee`. See `prices/rosen.ts`. The bridge form (`components/RosenBridgeForm.tsx`, `lib/rosenBridge.ts`) builds the Ergo lock transaction in the browser exactly like Rosen's official UI (verified byte-for-byte against a real lock tx) and the visitor's wallet signs it; this site adds no fee.
- **NFT marketplace** (`/nfts`) — our own sale and offer contracts (`backend/src/nft/contracts/*.es`, compiled by the local node with `npm run compile:contracts`; the generated `contractTrees.ts` records each source's hash and a test fails if a `.es` changes without a recompile) plus SkyHarbor's published V1.1 sale contract, so its listings can be bought here. No marketplace fee; EIP-24 v1/v2 royalties enforced on-chain. `contracts.test.ts` and `builders.test.ts` prove the contracts and the frontend's builders (`frontend/src/lib/nftMarket.ts`) by signing real transactions with ergo-lib. NFT images go through `/api/nft/image` (an SSRF-hardened proxy) so visitors' IPs never reach minters' hosts.
- **NFT minting / media hosting** (`backend/src/mint/`) — creators either paste their own media links (free) or host with us: files go to our own IPFS node (kubo, `deploy/ergo-hub-ipfs.service`, user service, API/gateway on 127.0.0.1 only, low CPU/IO priority so the Ergo node always wins) and are kept once the mint transaction pays `MINT_HOST_FEE_NANO` (default 0.2 ERG) per NFT to `MINT_FEE_ADDRESS` with R4 = the upload batch id. Unpaid uploads are unpinned after 48h. Hosting is off while `MINT_FEE_ADDRESS` is unset. The NFT image proxy reads our own pins from the local node first. Paid files get a second copy on Filebase (`mint/replicate.ts`, `FILEBASE_IPFS_KEY`, same CID verified) because the home connection is behind CGNAT and the node is only reachable through relays. The Create page (`/create`, `frontend/src/lib/mint.ts`) mints EIP-4 tokens and NFTs in the visitor's wallet; media is the creator's own link, Arweave's free tier (`lib/arweave.ts`: an ANS-104 item signed with a throwaway WebCrypto RSA key and posted to Turbo from the creator's browser, ≤105 KB per file, ~10 MB per IP), or our hosting. `nft/builders.test.ts` signs mint transactions with ergo-lib. Token creation can split the supply: sends to other addresses and irrevocable locks/vesting (`nft/contracts/lock.es`: beneficiary key, start height, period, step, total; unlocked tokens claimable by the beneficiary, the rest re-locked under the same schedule in an output tagged with the spent box id). The same contract locks tokens already held (Create → Lock tokens, e.g. LP tokens). Live locks come from `/api/mint/locks` (`mint/locks.ts`) and show on token pages as "Locked supply" and under Create → My locks; `builders.test.ts` covers the attacks (early claim, changed schedule, double satisfaction, wrong signer). **Collection drops** (Create → Collection, `/drop/:collectionId`, NFT Market → Drops): `nft/contracts/drop.es` holds the EIP-34 collection token and a Merkle tree (depth 13, ≤8,192 items) of the items left, and is each minted NFT's issuer box (EIP-24 v2 royalties in its R5, item-list IPFS link in R8). Minting moves the last item into the taken position (swap-remove), so a random draw is uniform. Modes: buyer picks (one tx), or random: the buyer's `request.es` box is fulfilled by anyone, the draw being blake2b(id of the block after the request's inclusion ++ request box id), the inclusion proven by the tx's Merkle proof against `CONTEXT.headers`. `mint/fulfiller.ts` fulfils (and after 30 blocks refunds) requests with no keys, validating with ergo-lib and submitting to a node (`mint/chain.ts`: our node once synced, else `PUBLIC_NODE_URLS`). `mint/drops.ts` publishes item lists and rebuilds each drop's item order by replaying its mints. ErgoScript gotchas found here: `&&`/`||` evaluate both sides and the compiler may evaluate reads inside an untaken `if` branch, so mint reads use `getOrElse` and guarded indexes; `byteArrayToLong` gave negative values, the draw folds bytes instead. `nft/collection.test.ts` signs everything (real headers + a real tx proof in `testTxProof.json`) and tries the attacks.
- **NFT traits / explicit flag** (`backend/src/nft/traits.ts`, `frontend/src/lib/traits.ts`, `components/NftTraits.tsx`) — read from the EIP-24 issuer box (R6 properties/levels/stats, R8 `explicit` = 01) or, failing that, from JSON in the token description (ours: `{"description","properties","levels","stats"}`; also flat objects and OpenSea `attributes`); cached in `nft_meta.traits`/`explicit`, backfilled lazily. Create → NFT writes them in the issuer box (a v1 royalty stays v1: R4 alone, R5 an empty filler, as registers can't skip). Collection items share the drop box as issuer, so their own traits go in each item's description JSON (Create → Collection's per-item CSV/JSON), and the drop's explicit flag goes in its R8 next to `items`. Drops get rarity ranks (`rarityRanks`, statistical) over their whole item list; EIP-34 banner (R5[2], hidden when equal to the logo) and socials (R6) come from the collection's issuer box. `nft/traits.test.ts` round-trips all of it through ergo-lib.
- **Our explorer** (the standalone explorer site, see below; `/api/explorer`, `backend/src/explorer/`) — node first, public Explorer API fallback, both normalized to one shape (`model.ts`; registers decoded with ergo-lib). Each transaction is described (`describe.ts`): net balance change per address, mints/burns, coinbase, plus DEX swaps / SigmaUSD / Rosen from our own ledger tables and labels for known contracts. Some answers carry inputs without tokens (Explorer's block endpoint, the mempool): `partial`, so no balances or burns are inferred from them. If our backend can't answer (502 after a retry), the frontend sends the visitor to the same page on explorer.ergoplatform.com; site links ("view transaction" etc.) point to our pages. The public Explorer is slow on busy addresses (15–30 s for a page of a 2,500-tx address, whatever the page size) until the node is synced.
- **Explorer site + modes** — the explorer also runs as its own site: `frontend/explorer.html` → `src/explorer-site/` (own header/footer, routes `/`, `/blocks`, `/mempool`, `/tx/:id`, `/block/:id`, `/address/:address`, `/token/:id`, `/box/:id`; old-explorer paths `/transactions/:id`, `/addresses/:a`, `/blocks/:id` work too), served by `vite.explorer.config.ts` on :5181 (user service `ergo-hub-explorer`, `deploy/ergo-hub-explorer.service`; `npm run build:explorer` → `dist-explorer/`). Same page components as the Hub's explorer; `hooks/useExplorerSite.tsx` tells them which site they're on (home/live links, Hub-only pages as absolute URLs via `VITE_HUB_URL`, default `:5180` on the same host). The Hub has no explorer pages of its own (user's decision, 2026-12-05): its explorer routes (`/explorer`, `/tx/:id`, `/block/:id`, `/token/:id`, `/box/:id`, `/explorer/address/:a`) only redirect, to our explorer site when it answers (`components/explorer/UseExplorerSite.tsx`: a no-cors request for its favicon, cached a minute per tab), else to the same page on explorer.ergoplatform.com. Site links keep pointing at those Hub paths. `/address/:a` stays the Hub's portfolio view (with an "All transactions, in the explorer" link). One exception, which the user asked for: Chain Metrics keeps its Live tab (`pages/explorer/LivePanel.tsx` with the Easy/Advanced switch); a tx or block clicked there still leaves for the explorer. Every explorer page has **Easy** and **Advanced** modes (`hooks/useExplorerMode.ts`, remembered in localStorage, `?mode=` in a link sets it). Easy: `lib/txStory.ts` turns a tx's net balance changes into who-sent-what-to-whom (`storyOf`) and an address's history into sentences (`activityOf`); `components/explorer/TxFlow.tsx` draws it. Advanced: `components/explorer/Advanced.tsx` (box-by-box Sankey, every box with registers, script inspector via `POST /api/explorer/script` = header, constants, template hash; storage-rent age), raw JSON export. Address pages use `/api/explorer/address/:a` (balance, tokens, tx count, first tx + who funded it, last tx) and `/address/:a/boxes` (unspent boxes). `explorer/actions.ts` (pure, so pending txs too) names what a tx did: Ergo Hub sale/offers, collection drops (open, pick mint, random request/fulfil/refund, close), token locks (create, claim), SkyHarbor sales, SigmaUSD mint/redeem, Rosen bridge-outs (lock address passed in from the bridge config) and AMM pool swaps (ERG/token and token/token, read off the pool box). It also groups addresses of one wallet (P2PK inputs; for actions where nobody else is paid, every other P2PK output is change; the owner named by the contract — seller, bidder, drop creator, lock beneficiary — becomes the wallet's main address, since it's the one its owner knows; else the one output that took every token given up = `sure: false`; never when several inputs each take their own change back = several people). Easy mode shows a wallet as one card, explains what the contract did (`EXPLAIN` in `lib/txStory.ts`) and where the token landed. To teach it a new dApp: a `xxxAction(tx, signer, make)` returning `Found` (action, `others`, `grouping`, `owner`), added to `findAction`'s chain, plus a test in `actions.test.ts` from a real tx (fixtures `testDelistTx.json`, `testDropCloseTx.json`). Pending DEX swaps are read off the pool box (`poolSwapsOf`). Live is pushed: `explorer/liveFeed.ts` + `GET /api/explorer/live/stream` (SSE; re-reads at once on the ZMQ publisher's `mempool`/`newBlock` once the node is synced, polls every 3 s meanwhile; mempool inputs fetched once per box and kept) — `LivePanel` falls back to polling `/live` if the stream drops.
- **Refresh button** — top right of every page, refreshing only that page (user's choice: not in the header, not the whole site). `lib/refresh.tsx`: the layouts wrap the routed page in `RefreshScope` + `RefreshablePage` (`components/RefreshButton.tsx`); its button bumps that scope's key. A new data-fetching effect must put `useRefreshKey()` in its dependencies, or the button won't reach it; shared stores (prices, status) re-load when a page's key changes, so header/footer widgets (outside any scope) never trigger it.
- **Members chat** (`/chat`, `backend/src/routes/chat.ts`, `backend/src/chat/`, `frontend/src/pages/Chat.tsx`, `lib/chat.ts`) — General plus threads (anyone with access can open one), live over SSE (`/api/chat/stream`: messages, threads, deletions, who's online), stored in its own SQLite file `data/chat.db` (not ergo-hub.db, not in its backups). Access (`chat/access.ts`): an address holding an NFT (1 unit of a 0-decimal token; an NFT listed on our market or SkyHarbor still counts for its seller), re-checked every 10 minutes; `CHAT_NFT_IDS` narrows it to listed NFT ids (the planned premium collection). Sign-in proves the address (`chat/verify.ts`, `verify.test.ts` signs real proofs and tries the attacks): Nautilus `ergo.auth` (it signs `{nonce};{origin};{unix s};{random hex}`; not available for Ledger — read from Nautilus' source), a **proof transaction** for Ledger (`lib/chatProof.ts`: one of the visitor's boxes back to the same address, challenge in R4, verified with `verify_signature` over the tx's bytes-to-sign and **never submitted**), or the mobile wallet: ErgoPay (EIP-20, `#P2PK_ADDRESS#`, answered with a message only) for the address, then ErgoAuth (EIP-28, still an open PR in ergoplatform/eips but implemented by the mobile wallet) for the signature; the wallet needs https, or plain http to an IP address. Session = HttpOnly SameSite=Strict cookie (24 h, hashed in `chat_sessions`); browser writes carry `x-ergo-hub: 1`. Names: short addresses; `chat/names.ts` is where ErgoNames plugs in once live. Moderation: `CHAT_ADMINS` (addresses) delete any message/thread and ban; authors delete their own. Limits: 2,000 chars, 1 message per 1.5 s and 20 a minute, 5 threads an hour. Production: set `CHAT_HOSTS` (the public hostname) so signatures made for another site are refused.
- **Games** (`/games`, `backend/src/routes/games.ts`, `backend/src/games/`, `frontend/src/pages/Games.tsx`, `ChessGamePage.tsx`, `components/ChessBoard.tsx`, `lib/games.ts`) — community games, chess first, two rooms: the **free room** (built) and a **stakes room** in ERG (premium, planned: ErgoScript escrow, server only names the winner, timeout refund; will require a signed sign-in). Free room: anyone with a wallet; connecting is enough, **no signature** (the user's choice, 2026-12-05) — Nautilus address or the mobile wallet's ErgoPay `#P2PK_ADDRESS#`; session = HttpOnly cookie `hub_games` (30 days, `Path=/api/games`). Since the address isn't proven, someone could play under another's address — acceptable for the free room only. The server referees (`games/chessGame.ts`, chess.js; pure, `chessGame.test.ts`): legal moves, clocks start after both first moves (30 s each to make it, else aborted and not counted), increment after each timed move, flag = loss unless the opponent can't mate (draw), auto-draw on stalemate/threefold/50-move/insufficient material, draw offers (3 per game), resign (abort before both moved), **lost connection** = loss after 60 s away from the game page while the opponent is there. Live games are saved after every move to `data/games.db` (own SQLite: sessions, `chess_players`, `chess_games`) and resumed after a backend restart (downtime not charged). Challenges: creator picks the time (presets 1+0 … 30+20 or custom 15 s–3 h, +0–180 s), rated/casual, side; one open challenge and one game per address; a challenge goes 20 s after its creator leaves. Ranking: Elo from 1500, K 40 for the first 30 rated games then 20, floor 100; per player: rating/peak, games, W/L/D, wins as white/black, checkmates, resigned, time outs, disconnects, aborted, current/best streak, moves, time played, first/last game. Rematch within 5 min swaps colors. Live over SSE `/api/games/stream[?game=id]` (lobby to everyone, the game to its viewers, `started` to its two players); spectators need no wallet.
- **Wallet connect** — EIP-12 (dApp Connector), compatible with Nautilus Wallet. Entirely client-side via `window.ergoConnector` / `window.ergo`; the backend never sees private keys or signs anything. See `frontend/src/hooks/useWallet.tsx`.

## Design system

Same palette as ergo-node-chat (brand consistency across the two products), plus semantic tokens for market data:

| Token | Hex | Usage |
|---|---|---|
| `ergo-orange` | `#FF5722` | Primary accent, active nav |
| `ergo-dark` | `#0D1117` | Page background |
| `ergo-panel` | `#161B22` | Cards and panels |
| `ergo-border` | `#30363D` | Borders and dividers |
| `ergo-text` | `#C9D1D9` | Primary text |
| `ergo-muted` | `#8B949E` | Labels, secondary text |
| `ergo-up` | `#3FB950` | Price increases |
| `ergo-down` | `#F85149` | Price decreases |

## Key conventions

- ES modules (`"type": "module"`) throughout the backend. `.js` extensions on local imports even for `.ts` source files.
- Fixed ports to avoid colliding with `ergo-node-chat` when both run at once: backend `3002`, frontend dev `5180` (`strictPort: true` — fails instead of silently jumping to another port).
- Wallet state lives in `WalletProvider` (`hooks/useWallet.tsx`), wrapping the whole app in `main.tsx`. Pages read it via `useWallet()` — no prop drilling.
