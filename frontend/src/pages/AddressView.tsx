import { useParams } from 'react-router-dom'
import { WalletOverview } from '../components/WalletOverview.tsx'
import { AddressTxs } from '../components/explorer/AddressTxs.tsx'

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
        <div className="px-3 pb-6 md:px-6">
          <AddressTxs address={address} />
        </div>
      )}
    </>
  )
}
