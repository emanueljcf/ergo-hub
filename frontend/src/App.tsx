import { Routes, Route } from 'react-router-dom'
import { Layout } from './components/Layout.tsx'
import { Home } from './pages/Home.tsx'
import { Portfolio } from './pages/Portfolio.tsx'
import { TokenDetail } from './pages/TokenDetail.tsx'
import { AddressView } from './pages/AddressView.tsx'

export default function App() {
  return (
    <Layout>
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
        {/* Hidden: reachable only by clicking a wallet address, not from the sidebar. */}
        <Route path="/address/:address" element={<AddressView />} />
      </Routes>
    </Layout>
  )
}
