import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.tsx'
import { WalletProvider } from './hooks/useWallet.tsx'
import { FavoritesProvider } from './hooks/useFavorites.tsx'
import { CurrencyProvider } from './hooks/useCurrency.tsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <CurrencyProvider>
        <WalletProvider>
          <FavoritesProvider>
            <App />
          </FavoritesProvider>
        </WalletProvider>
      </CurrencyProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
