import { CONTRACT_LABELS } from '../data/contractLabels.js'
import { ergoTreeToAddress } from './address.js'

export interface AddressLabel {
  org: string
  label: string
  description: string
}

// Built once at module load — CONTRACT_LABELS is a small, static list, so
// deriving each address up front is cheap and means every lookup after
// that is a plain Map get.
const labelsByAddress = new Map<string, AddressLabel>(
  CONTRACT_LABELS.map((entry) => [
    ergoTreeToAddress(entry.ergoTreeHex, 3),
    { org: entry.org, label: entry.label, description: entry.description },
  ]),
)

export function getAddressLabel(address: string): AddressLabel | null {
  return labelsByAddress.get(address) ?? null
}

// For the search bar (routes/labels.ts) — lets typing a known contract's
// name ("ergopad vesting") surface its address, not just the reverse
// address->label lookup above.
export function getAllLabels(): (AddressLabel & { address: string })[] {
  return Array.from(labelsByAddress, ([address, label]) => ({ address, ...label }))
}
