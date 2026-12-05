import { lazy, Suspense } from 'react'
import { Routes, Route, useParams } from 'react-router-dom'
import { OnExplorerSite } from './components/explorer/UseExplorerSite.tsx'
import { Layout } from './components/Layout.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { Home } from './pages/Home.tsx'

// Route-level code splitting: Home is the landing page and stays in the
// initial bundle; everything else (and lightweight-charts, which only
// TokenDetail/ChainMetrics use) loads on first visit to that route.
const TokenDetail = lazy(() => import('./pages/TokenDetail.tsx').then((m) => ({ default: m.TokenDetail })))
const Portfolio = lazy(() => import('./pages/Portfolio.tsx').then((m) => ({ default: m.Portfolio })))
const AddressView = lazy(() => import('./pages/AddressView.tsx').then((m) => ({ default: m.AddressView })))
const ChainMetrics = lazy(() => import('./pages/ChainMetrics.tsx').then((m) => ({ default: m.ChainMetrics })))
const RosenBridge = lazy(() => import('./pages/RosenBridge.tsx').then((m) => ({ default: m.RosenBridge })))
const NftMarket = lazy(() => import('./pages/NftMarket.tsx').then((m) => ({ default: m.NftMarket })))
const Drop = lazy(() => import('./pages/Drop.tsx').then((m) => ({ default: m.Drop })))
const Create = lazy(() => import('./pages/Create.tsx').then((m) => ({ default: m.Create })))
const ExplorerHome = lazy(() => import('./pages/explorer/ExplorerHome.tsx').then((m) => ({ default: m.ExplorerHome })))
const ExplorerAddress = lazy(() => import('./pages/explorer/ExplorerAddress.tsx').then((m) => ({ default: m.ExplorerAddress })))
const ExplorerTx = lazy(() => import('./pages/explorer/ExplorerTx.tsx').then((m) => ({ default: m.ExplorerTx })))
const ExplorerBlock = lazy(() => import('./pages/explorer/ExplorerBlock.tsx').then((m) => ({ default: m.ExplorerBlock })))
const ExplorerToken = lazy(() => import('./pages/explorer/ExplorerToken.tsx').then((m) => ({ default: m.ExplorerToken })))
const ExplorerBox = lazy(() => import('./pages/explorer/ExplorerBlock.tsx').then((m) => ({ default: m.ExplorerBox })))
const Status = lazy(() => import('./pages/Status.tsx').then((m) => ({ default: m.Status })))

function PageFallback() {
  return <div className="p-6 text-ergo-muted text-sm">Loading…</div>
}

// Lazy, same reasoning as TokenDetail.tsx's SwapCard import (see that
// file's comment): pulls in the same heavy WASM-backed dependency, and
// this project's routes aren't code-split, so an eager import here would
// put it back in the app's single initial bundle regardless of the fix
// already made inside TokenDetail.tsx. Dev-only: it prints full error
// stacks and raw unsigned transactions, which has no place in a production
// build — import.meta.env.DEV is statically false there, so the chunk isn't
// even emitted.
const SwapTest = import.meta.env.DEV
  ? lazy(() => import('./pages/SwapTest.tsx').then((m) => ({ default: m.SwapTest })))
  : null

// The explorer address view: on the standalone site it's /address/:address.
function ExplorerAddressOnSite() {
  const { address = '' } = useParams()
  return (
    <OnExplorerSite to={`/address/${address}`}>
      <ExplorerAddress />
    </OnExplorerSite>
  )
}

export default function App() {
  return (
    <Layout>
      <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<Home />} />
        {/* Routed by tokenId, not symbol — ticker symbols aren't unique on
        a permissionless DEX (see TokenDetail.tsx), so symbol can't safely
        identify which token a URL means. The one non-tokenId value this
        accepts is the literal "ERG" (the native currency, no on-chain
        tokenId of its own) — never ambiguous, since real tokenIds are
        64-char hex strings. */}
        <Route path="/tokens/:id" element={<TokenDetail />} />
        <Route path="/portfolio" element={<Portfolio />} />
        <Route path="/chain-metrics" element={<ChainMetrics />} />
        <Route path="/rosen" element={<RosenBridge />} />
        <Route path="/nfts" element={<NftMarket />} />
        <Route path="/create" element={<Create />} />
        <Route path="/drop/:collectionId" element={<Drop />} />
        {/* Linked from the status dot in the sidebar/header, not the nav. */}
        <Route path="/status" element={<Status />} />
        <Route path="/explorer" element={<OnExplorerSite to="/"><ExplorerHome /></OnExplorerSite>} />
        <Route path="/tx/:id" element={<OnExplorerSite><ExplorerTx /></OnExplorerSite>} />
        <Route path="/block/:id" element={<OnExplorerSite><ExplorerBlock /></OnExplorerSite>} />
        <Route path="/box/:id" element={<OnExplorerSite><ExplorerBox /></OnExplorerSite>} />
        <Route path="/token/:id" element={<OnExplorerSite><ExplorerToken /></OnExplorerSite>} />
        {/* Hidden: reachable only by clicking a wallet address, not from the sidebar. */}
        <Route path="/address/:address" element={<AddressView />} />
        <Route path="/explorer/address/:address" element={<ExplorerAddressOnSite />} />
        {/* Hidden: isolated diagnostic page for the Spectrum swap
        integration (see SwapTest.tsx) — deliberately not reachable from
        any nav or button, so it can be iterated on without needing it to
        look finished, and so a failure here (however it's wrapped) is
        never one click away from a real visitor. */}
        {SwapTest && (
          <Route
            path="/swap-test"
            element={
              <ErrorBoundary fallback={<div className="p-6 text-ergo-down text-sm">Swap test page crashed — check the console.</div>}>
                <Suspense fallback={<div className="p-6 text-ergo-muted text-sm">Loading…</div>}>
                  <SwapTest />
                </Suspense>
              </ErrorBoundary>
            }
          />
        )}
      </Routes>
      </Suspense>
    </Layout>
  )
}
