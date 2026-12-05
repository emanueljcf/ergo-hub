export interface WalletConnector {
  connect(): Promise<boolean>
  disconnect?(): Promise<boolean>
  isConnected(): Promise<boolean>
  isAuthorized?(): Promise<boolean>
}

export interface ErgoContext {
  get_used_addresses(): Promise<string[]>
  get_unused_addresses(): Promise<string[]>
  get_change_address(): Promise<string>
  get_balance(tokenId?: string): Promise<string>
  get_utxos(): Promise<unknown[]>
  get_current_height(): Promise<number>
  // EIP-12 standard methods, added for real swap signing/submission
  // (spectrumSwap.ts) — the shapes are the SDK's own *Proxy types
  // (@ergolabs/ergo-sdk), left as `unknown` here since this file has no
  // reason to depend on that package just for a type declaration.
  sign_tx(tx: unknown): Promise<unknown>
  submit_tx(tx: unknown): Promise<string>
  // EIP-12 auth (Nautilus): signs `{message};{origin};{unix s};{random hex}`.
  // Not available for Ledger or read-only wallets.
  auth?(address: string, message: string): Promise<{ signedMessage: string; proof: string }>
}

declare global {
  interface Window {
    ergoConnector?: Record<string, WalletConnector | undefined>
    ergo?: ErgoContext
  }
}

const NANOERG_PER_ERG = 1_000_000_000

export function ergFromNano(nanoErg: string): number {
  return Number(nanoErg) / NANOERG_PER_ERG
}

export function formatErg(nanoErg: string): string {
  return ergFromNano(nanoErg).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function truncateAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}
