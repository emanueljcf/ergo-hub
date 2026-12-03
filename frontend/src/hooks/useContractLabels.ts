import { useEffect, useState } from 'react'
import { fetchJson } from '../lib/api.ts'

export interface ContractLabelEntry {
  address: string
  org: string
  label: string
  description: string
}

// Small, static list (~8 entries today) — fetched once on mount, no
// polling needed. Used by the search bar so typing a known contract's
// name ("ergopad vesting") can jump straight to its address.
export function useContractLabels(): ContractLabelEntry[] {
  const [labels, setLabels] = useState<ContractLabelEntry[]>([])

  useEffect(() => {
    fetchJson<{ labels: ContractLabelEntry[] }>('/api/labels')
      .then((data) => setLabels(data.labels))
      .catch(() => {})
  }, [])

  return labels
}
