import { useWallet } from '../hooks/useWallet.tsx'
import { useAddressPortfolio } from '../hooks/useAddressPortfolio.ts'
import { usePrices } from '../hooks/usePrices.ts'
import { useCurrency } from '../hooks/useCurrency.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import { getWalletTier } from '../lib/walletTiers.ts'
import { PortfolioPanels } from '../components/PortfolioPanels.tsx'

export function Portfolio() {
  const wallet = useWallet()
  const { data, loading, error } = useAddressPortfolio(wallet.status === 'connected' ? wallet.addresses : undefined)
  const { data: prices } = usePrices()
  const { currency } = useCurrency()

  if (wallet.status !== 'connected' || !wallet.address) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 flex flex-col items-center gap-4 text-center">
        <p className="text-ergo-muted max-w-md">
          Connect Nautilus Wallet (EIP-12) to see your balances, total value, and history here.
        </p>
        <button
          onClick={() => wallet.connect()}
          disabled={wallet.status === 'connecting'}
          className="border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange text-sm font-semibold py-2 px-5 rounded-md disabled:opacity-60"
        >
          {wallet.status === 'connecting' ? 'Connecting…' : 'Connect Wallet'}
        </button>
        {wallet.status === 'unavailable' && (
          <p className="text-ergo-muted text-xs">
            No EIP-12 wallet extension detected. Install{' '}
            <a
              href="https://www.nautiluswallet.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-ergo-orange underline"
            >
              Nautilus Wallet
            </a>{' '}
            and reload this page.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="px-6 py-6">
      <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
        Portfolio
        {wallet.balanceErgNum != null && (
          <span title={`${getWalletTier(wallet.balanceErgNum).name} tier`} className="text-base">
            {getWalletTier(wallet.balanceErgNum).emoji}
          </span>
        )}
      </h1>
      <p className="text-ergo-muted text-sm mt-1 mb-6 font-mono">
        {truncateAddress(wallet.address)}
        {wallet.addresses && wallet.addresses.length > 1 && (
          <span className="ml-2 text-ergo-orange">
            + {wallet.addresses.length - 1} other address{wallet.addresses.length > 2 ? 'es' : ''} (aggregated)
          </span>
        )}
      </p>

      {error && (
        <div className="bg-ergo-down/10 border border-ergo-down/30 text-ergo-down text-sm rounded-lg p-3 mb-6">
          {error}
        </div>
      )}

      {loading && !data ? (
        <p className="text-ergo-muted text-sm">Loading portfolio…</p>
      ) : data ? (
        <PortfolioPanels data={data} prices={prices} currency={currency} fx={prices?.fxPerUsd ?? null} />
      ) : null}
    </div>
  )
}
