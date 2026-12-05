// The members' chat API (/api/chat, backend routes/chat.ts) and the three
// ways to sign in: Nautilus message signature, a proof transaction (Ledger),
// or the mobile wallet (ErgoPay + ErgoAuth).
import { proofTx } from './chatProof.ts'
import type { WalletBox } from './rosenBridge.ts'
import { addressToErgoTree } from './rosenBridge.ts'

export interface ChatMessage {
  id: number
  threadId: number | null
  author: string
  body: string
  createdAt: number
}

export interface ChatThread {
  id: number
  title: string
  author: string
  createdAt: number
  lastAt: number
  replies: number
}

export interface ChatMe {
  session: { address: string; addresses: string[]; method: string; name: string | null; admin: boolean } | null
  access?: boolean | null
  banned?: boolean
  rule: string
}

export class ChatError extends Error {
  constructor(
    message: string,
    public status: number,
    public noAccess = false,
  ) {
    super(message)
  }
}

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api/chat${path}`, {
    method: init?.method ?? 'GET',
    credentials: 'same-origin',
    headers: init?.method && init.method !== 'GET' ? { 'content-type': 'application/json', 'x-ergo-hub': '1' } : undefined,
    body: init?.method && init.method !== 'GET' ? JSON.stringify(init.body ?? {}) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string; noAccess?: boolean }
  if (!res.ok) throw new ChatError(data.error ?? `Request failed (${res.status})`, res.status, !!data.noAccess)
  return data as T
}

export const chatApi = {
  me: () => call<ChatMe>('/me'),
  eligible: (addresses: string[]) => call<{ eligible: string[]; rule: string }>(`/eligible?addresses=${addresses.slice(0, 20).join(',')}`),
  logout: () => call('/logout', { method: 'POST' }),
  threads: () => call<{ threads: ChatThread[]; names: Record<string, string> }>('/threads'),
  messages: (thread: number | null, before?: number) =>
    call<{ thread: ChatThread | null; messages: ChatMessage[]; names: Record<string, string> }>(
      `/messages?thread=${thread ?? 'general'}${before ? `&before=${before}` : ''}`,
    ),
  send: (thread: number | null, body: string) => call<{ message: ChatMessage }>('/messages', { method: 'POST', body: { thread, body } }),
  newThread: (title: string, body: string) => call<{ thread: ChatThread }>('/threads', { method: 'POST', body: { title, body } }),
  deleteMessage: (id: number) => call(`/messages/${id}`, { method: 'DELETE' }),
  deleteThread: (id: number) => call(`/threads/${id}`, { method: 'DELETE' }),
  ban: (address: string, unban = false) => call('/ban', { method: 'POST', body: { address, unban } }),
}

const challenge = () => call<{ nonce: string }>('/challenge', { method: 'POST' }).then((r) => r.nonce)

// Nautilus: sign a message (not for Ledger).
export async function signInNautilus(address: string): Promise<void> {
  const ergo = window.ergo
  if (!ergo?.auth) throw new Error('This wallet cannot sign a message. If it is a Ledger, use "Sign a proof transaction" instead.')
  const nonce = await challenge()
  const { signedMessage, proof } = await ergo.auth(address, nonce)
  await call('/login/nautilus', { method: 'POST', body: { nonce, address, signedMessage, proof } })
}

// Ledger (or any wallet that only signs transactions): sign a transaction
// that sends one of this address's boxes back to it, our challenge in R4.
// We only check the signature; it is never submitted.
export async function signInProofTx(address: string): Promise<void> {
  const ergo = window.ergo
  if (!ergo) throw new Error('Connect your wallet first.')
  const ergoTree = addressToErgoTree(address)
  const nonce = await challenge()
  const [utxos, height] = await Promise.all([ergo.get_utxos() as Promise<WalletBox[]>, ergo.get_current_height()])
  const unsigned = proofTx({ utxos, ergoTree, nonceHex: nonce, height })
  const signedTx = await ergo.sign_tx(unsigned)
  const inputs = Object.fromEntries(unsigned.inputs.map((i) => [i.boxId, i.ergoTree]))
  await call('/login/ledger', { method: 'POST', body: { nonce, signedTx, inputs } })
}

// Mobile wallet.
export interface MobileStart {
  id: string
  claim: string
  ergoPayUrl: string
  ergoAuthUrl: string
  insecureHost: boolean
}
export const mobileStart = () => call<MobileStart>('/mobile/start', { method: 'POST', body: { host: window.location.host } })
export const mobilePoll = (s: MobileStart) =>
  call<{ address: string | null; signed: boolean; error: string | null }>(`/mobile/${s.id}?claim=${s.claim}`)
export const mobileFinish = (s: MobileStart) => call(`/mobile/${s.id}/finish`, { method: 'POST', body: { claim: s.claim } })
