import { Routes, Route } from 'react-router-dom'
import { Layout } from './components/Layout.tsx'
import { Home } from './pages/Home.tsx'
import { Tokens } from './pages/Tokens.tsx'
import { Portfolio } from './pages/Portfolio.tsx'
import { TokenDetail } from './pages/TokenDetail.tsx'

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/tokens" element={<Tokens />} />
        <Route path="/tokens/:symbol" element={<TokenDetail />} />
        <Route path="/portfolio" element={<Portfolio />} />
      </Routes>
    </Layout>
  )
}
