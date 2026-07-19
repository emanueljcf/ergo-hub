import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import { WalletProvider } from './hooks/useWallet.tsx'
import { FavoritesProvider } from './hooks/useFavorites.tsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <WalletProvider>
        <FavoritesProvider>
          <App />
        </FavoritesProvider>
      </WalletProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
