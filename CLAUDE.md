# Ergo Hub

Public portfolio and analytics site for the Ergo blockchain, in the style of taptools.io / cruxfinance.io. Monorepo with a Fastify backend and a Vite/React frontend.

**This project is deliberately separate from `ergo-node-chat`** (the local node manager). The Node Manager has access to the node's API key and can control the process — it must stay local-only. The Hub is meant to be public, with no access to the node or its credentials. Do not share code, backend, or ports between the two projects.

## Project structure

```
ergo-hub/
├── backend/src/
│   ├── index.ts             # Fastify app entry point
│   ├── ergo/
│   │   └── explorerClient.ts  # Wraps Ergo Explorer API (api.ergoplatform.com) — addresses, tokens, DEX
│   ├── routes/
│   │   ├── tokens.ts        # GET /api/tokens, /api/tokens/:id
│   │   └── portfolio.ts     # GET /api/portfolio/:address
│   └── prices/               # CoinGecko client + cache (to be added)
├── frontend/src/
│   ├── App.tsx               # Routes: / (Home/Ecosystem), /tokens, /portfolio
│   ├── components/
│   │   └── Layout.tsx        # Nav header + wallet connect button
│   ├── hooks/
│   │   └── useWallet.tsx     # EIP-12 dApp connector — connection state, address, ERG balance
│   ├── lib/
│   │   └── wallet.ts         # EIP-12 type declarations + formatting helpers
│   └── pages/
│       ├── Home.tsx          # Network ticker + trending tokens + portfolio CTA
│       ├── Tokens.tsx        # Placeholder
│       └── Portfolio.tsx     # Shows connected wallet's address/balance, or a connect prompt
├── .env                       # ERGO_EXPLORER_URL, COINGECKO_API_KEY, PORT (gitignored)
└── package.json
```

All UI copy is in English (the product is meant to be public-facing); code comments and this file follow the same convention.

## Running the project

```bash
npm run install:all
npm run dev              # backend :3002 + frontend :5180

# Or separately
npm run dev:backend
npm run dev:frontend
```

## Data sources

- **Explorer API** (`api.ergoplatform.com`) — addresses, token balances, DEX orders. Public, no API key.
- **CoinGecko API** — ERG/USD price and major token prices. Free tier, no key. Not wired in yet.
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
