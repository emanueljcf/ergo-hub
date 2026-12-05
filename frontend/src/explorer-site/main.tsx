// The explorer as its own site (explorer.html, vite.explorer.config.ts):
// the same pages as the Hub's explorer, in their own shell.
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { CurrencyProvider } from '../hooks/useCurrency.tsx'
import { ExplorerSiteProvider, STANDALONE_SITE } from '../hooks/useExplorerSite.tsx'
import { ExplorerApp } from './ExplorerApp.tsx'
import '../index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <CurrencyProvider>
        <ExplorerSiteProvider value={STANDALONE_SITE}>
          <ExplorerApp />
        </ExplorerSiteProvider>
      </CurrencyProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
