import { Link, useParams } from 'react-router-dom'
import { WalletOverview } from '../components/WalletOverview.tsx'

// Not linked from the sidebar — reachable only by clicking a wallet address
// (e.g. from a token's trade feed), same as TokenDetail is reachable only
// by clicking a token row. Renders the same WalletOverview as the
// connected-wallet Portfolio page, just pointed at a single arbitrary
// address instead of the wallet's own addresses.
export function AddressView() {
  const { address = '' } = useParams()
  return (
    <>
      <WalletOverview addresses={address ? [address] : []} fallbackTitle="Wallet" showBackButton />
      {address && (
        <div className="px-3 pb-6 md:px-6 space-y-2">
          {/* The full history lives on our explorer site (or the official one). */}
          <Link to={`/explorer/address/${address}`} className="inline-flex items-center gap-1 rounded-md border border-ergo-border px-3 py-2 text-sm hover:border-ergo-orange/60 hover:text-ergo-orange">
            All transactions, in the explorer →
          </Link>
        </div>
      )}
    </>
  )
}
