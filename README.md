# Ergo Hub

A public portfolio, analytics and dApp site for the [Ergo](https://ergoplatform.org) blockchain: token prices and charts, wallet portfolios, chain metrics, its own block explorer, an NFT marketplace and minting studio, the Rosen bridge, a members-only chat and community games.

> **Status: work in progress, not deployed yet.** It runs on a home server next to an Ergo node. The production setup (domain, HTTPS, hardening) is ready but not switched on. See [`docs/deferred-later.md`](docs/deferred-later.md).

## Principles

- **Your keys stay in your wallet.** Every transaction (swaps, mints, NFT trades, bridge transfers, locks) is built in the browser and signed by the visitor's wallet over EIP-12 (Nautilus, Ledger through Nautilus) or ErgoPay (the mobile wallet). The backend never sees a private key and never signs anything.
- **Real on-chain data, not curated lists.** Every token with a live ERG market gets the same treatment. Volume, price changes and candles come from our own ledger of AMM swaps detected on-chain, not from third-party aggregates.
- **Node first, Explorer as fallback.** Data is read from a local Ergo node's read-only, key-less `/blockchain/*` routes (`extraIndex = true`), with the public Explorer API as a fallback. The Hub never has the node's API key and cannot control the node process.
- **No platform fees on trading.** There is no marketplace fee, and EIP-24 royalties are enforced on-chain. The Rosen bridge form adds no fee. The one paid service is optional IPFS hosting for minted media.
- **Privacy by default.** No per-wallet data is stored on the server (favourites live in localStorage). Logs redact addresses and leave out visitor IPs. NFT images go through an SSRF-hardened proxy, so visitors' IPs never reach minters' hosts.

## Features

| Area | What it does |
|---|---|
| **Ecosystem / Tokens** | Prices in ERG and fiat (USD/EUR/BTC), 24h volume, OHLC charts, holders, locked supply, verified badges, and a swap card that executes real swaps against LithosDex pools from the visitor's wallet. |
| **Portfolio** | Any address or connected wallet: ERG and token balances, value breakdown, transaction history. |
| **Chain Metrics** | Supply (emission + EIP-27 reemission), network and hashrate per pool, activity, DEX volume, holders, SigmaUSD, and a Live tab (mempool and newest blocks). |
| **Explorer** | A standalone explorer site with **Easy** mode (plain-language "who sent what to whom", with named dApp actions: DEX swaps, SigmaUSD, Rosen, NFT sales, drops, locks) and **Advanced** mode (box-level Sankey, decoded registers, script inspector, raw JSON). The live feed is pushed over SSE. |
| **NFT Market** | List, buy and make offers through our own ErgoScript contracts. SkyHarbor V1.1 listings can be bought too. Traits, rarity ranks and an explicit-content flag. |
| **Create** | Mint EIP-4 tokens and NFTs, split supply at mint, lock or vest tokens (irrevocable on-chain schedule), and launch **collection drops** (EIP-34, up to 8,192 items, buyer-picks or provably fair random draws). Media can be your own link, Arweave (free tier) or our IPFS hosting. |
| **Rosen Bridge** | Bridge out of Ergo. The lock transaction is built exactly like Rosen's official UI (checked byte-for-byte against a real lock transaction). |
| **Chat** | NFT-gated members chat (General + threads), live over SSE. Sign in with Nautilus `ergo.auth`, a never-submitted proof transaction (for Ledger), or ErgoPay + ErgoAuth. |
| **Games** | Chess with a free room: server-refereed games with clocks, Elo ranking, player stats, rematches and spectating. A planned stakes room would add ERG wagers held in an on-chain escrow. |
| **Status** | Node and data-source health, with optional push alerts (ntfy). |

## Architecture

```
ergo-hub/
├── backend/          Fastify (TypeScript, ESM) on 127.0.0.1:3002
│   └── src/
│       ├── ergo/       node + Explorer clients, node-first fallback, address codec, labels
│       ├── prices/     swap detection, token selection, CoinGecko, Rosen, SigmaUSD, ZMQ block feed
│       ├── explorer/   normalized tx/block/address model, tx descriptions, dApp action detection, live feed
│       ├── nft/        market, traits, image proxy, ErgoScript contracts (*.es)
│       ├── mint/       IPFS hosting, drops, random-draw fulfiller, token locks
│       ├── chat/ games/ chain/ db/ routes/
├── frontend/         Vite + React + Tailwind
│   ├── index.html      the Hub (:5180)
│   └── explorer.html   the standalone explorer site (:5181)
├── deploy/           systemd user units + Caddyfile (production, not active yet)
└── docs/             deferred work and investigations
```

**Stack:** TypeScript throughout · Fastify 5 · better-sqlite3 · ergo-lib (WASM) · zeromq · React 18 · react-router 7 · Tailwind · lightweight-charts · chess.js.

**External sources:** local Ergo node (+ [ergo-node-zmqpub](https://github.com/cruxfinance/ergo-node-zmqpub) for new-block events), the public Explorer API, CoinGecko, LithosDex/Spectrum pools, the Rosen Bridge contract releases, SkyHarbor, IPFS (local kubo + Filebase replica), Arweave/Turbo.

## Getting started

Requirements: Node.js 20+, and ideally a synced Ergo node with `extraIndex = true`. Without a node, the backend falls back to the public Explorer API, which is slower.

```bash
cp .env.example .env        # then edit; every variable is documented inline
npm run install:all
npm run dev                 # backend :3002 + Hub frontend :5180 (proxies /api)
npm run dev:explorer --prefix frontend   # optional: explorer site on :5181
```

Main environment variables (see [`.env.example`](.env.example)):

| Variable | Purpose |
|---|---|
| `ERGO_NODE_URL` / `ERGO_ZMQ_URL` | Local node REST API and ZMQ block feed |
| `ERGO_EXPLORER_URL` | Public Explorer API (fallback) |
| `HOST` / `PORT` | Backend bind address (loopback by default) |
| `ERGO_HUB_BACKUP_DIR` | Daily SQLite snapshots; must be on a different physical disk |
| `STATUS_ALERT_URL` | ntfy-style endpoint for node down/recovered alerts |
| `MINT_FEE_ADDRESS` / `MINT_HOST_FEE_NANO` | Enables paid IPFS media hosting |
| `FILEBASE_IPFS_KEY` | Second copy of hosted media |
| `CHAT_ADMINS` / `CHAT_HOSTS` / `CHAT_NFT_IDS` | Chat moderators, allowed hostnames, gating NFTs |

On the home server, the backend, the frontend, the explorer site and an IPFS node run as systemd **user** services (`deploy/*.service`). Use `npm run hub:restart`, `hub:logs`, `site:restart` and `explorer:restart` to manage them.

## Tests

```bash
cd backend && npm test      # Node's built-in test runner, in-memory SQLite
```

The tests cover the pure logic: address encoding, swap detection, the emission schedule, explorer action detection, chess rules and the chat sign-in proofs. The ErgoScript contracts (sale, offer, lock, drop, random-draw request) are tested by signing real transactions with ergo-lib and **trying the attacks** (early claims, changed schedules, double satisfaction, wrong signers, forged proofs). If you change a `.es` contract, recompile it with `npm run compile:contracts` (this needs a local node). A test fails while the compiled trees are stale.

```bash
npm run build               # backend tsc + frontend production build; must pass
```

## Roadmap

Tracked in [`docs/deferred-later.md`](docs/deferred-later.md). Highlights:

- Production launch: domain, Caddy with HTTPS/HSTS/CSP, public API rate limiting
- A human-readable "review before signing" step for swaps
- An ERG-staked chess room with on-chain escrow
- A portfolio value-over-time chart and historical whale counts
- Ledger support for LithosDex swaps (blocked on ErgoTree v3 support)

## License

No license has been chosen yet. All rights reserved until one is added.
