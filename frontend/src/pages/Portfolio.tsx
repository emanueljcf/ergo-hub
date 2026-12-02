import { useWallet } from '../hooks/useWallet.tsx'
import { WalletOverview } from '../components/WalletOverview.tsx'

export function Portfolio() {
  const wallet = useWallet()

  if (wallet.status !== 'connected' || !wallet.address || !wallet.addresses) {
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

  return <WalletOverview addresses={wallet.addresses} fallbackTitle="Portfolio" />
}
