# Ergo Hub

Site público de portfólio e analytics para a blockchain Ergo, estilo taptools.io / cruxfinance.io. Monorepo com Fastify backend e Vite/React frontend.

**Este projeto é deliberadamente separado do `ergo-node-chat`** (o gestor do node local). O Node Manager tem acesso à API key do node e controla o processo — deve ficar só acessível localmente. O Hub é para ser público, sem qualquer acesso ao node ou às suas credenciais. Não partilhar código, backend, nem portas entre os dois projetos.

## Project structure

```
ergo-hub/
├── backend/src/
│   ├── index.ts             # Fastify app entry point
│   ├── ergo/
│   │   └── explorerClient.ts  # Wraps Ergo Explorer API (api.ergoplatform.com) — endereços, tokens, DEX
│   ├── routes/
│   │   ├── tokens.ts        # GET /api/tokens, /api/tokens/:id
│   │   └── portfolio.ts     # GET /api/portfolio/:address
│   └── prices/               # CoinGecko client + cache (a criar)
├── frontend/src/
│   ├── App.tsx              # Routes: / (Home/Ecosystem), /tokens/:id, /portfolio
│   ├── components/
│   │   ├── Layout.tsx       # Nav header
│   │   └── StatCard.tsx     # Metric tile
│   └── pages/
│       └── Home.tsx         # Ticker de rede + tokens em destaque + CTA portfólio
├── .env                     # ERGO_EXPLORER_URL, COINGECKO_API_KEY, PORT (gitignored)
└── package.json
```

## Running the project

```bash
npm run install:all
npm run dev              # backend :3002 + frontend :5174

# Ou separadamente
npm run dev:backend
npm run dev:frontend
```

## Fontes de dados

- **Explorer API** (`api.ergoplatform.com`) — endereços, saldos de tokens, ordens DEX. Pública, sem API key.
- **CoinGecko API** — preço USD/ERG e dos tokens principais. Free tier, sem key.
- **Wallet connect** — EIP-12 (dApp Connector), compatível com Nautilus Wallet. Tudo client-side; o backend nunca vê chaves privadas.

## Design system

Mesma paleta do ergo-node-chat (consistência de marca entre os dois produtos), com tokens semânticos extra para mercado:

| Token | Hex | Uso |
|---|---|---|
| `ergo-orange` | `#FF5722` | Acento primário, nav ativa |
| `ergo-dark` | `#0D1117` | Fundo da página |
| `ergo-panel` | `#161B22` | Cards e painéis |
| `ergo-border` | `#30363D` | Bordas e divisores |
| `ergo-text` | `#C9D1D9` | Texto primário |
| `ergo-muted` | `#8B949E` | Labels, texto secundário |
| `ergo-up` | `#3FB950` | Subidas de preço |
| `ergo-down` | `#F85149` | Descidas de preço |

## Key conventions

- ES modules (`"type": "module"`) em todo o backend. Extensões `.js` nos imports locais mesmo em ficheiros `.ts`.
- Portas fixas para não colidir com o `ergo-node-chat` quando ambos correm ao mesmo tempo: backend `3002`, frontend dev `5180` (`strictPort: true` — falha em vez de saltar de porta silenciosamente).
