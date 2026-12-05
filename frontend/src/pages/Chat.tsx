// Members' chat (sidebar → Chat): General plus threads, for wallets holding
// an NFT. Sign-in proves the address — Nautilus signature, a proof
// transaction for Ledger, or the mobile wallet (ErgoPay + ErgoAuth) — see
// lib/chat.ts and backend routes/chat.ts. Names are short addresses until
// ErgoNames is live (backend chat/names.ts fills `names` then).
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import qrcode from 'qrcode-generator'
import { Hash, Loader2, LogOut, MessagesSquare, Plus, Smartphone, Trash2, Ban, Usb, PenLine, X } from 'lucide-react'
import { useWallet } from '../hooks/useWallet.tsx'
import { truncateAddress } from '../lib/wallet.ts'
import { useRefreshKey } from '../lib/refresh.tsx'
import {
  chatApi,
  ChatError,
  mobileFinish,
  mobilePoll,
  mobileStart,
  signInNautilus,
  signInProofTx,
  type ChatMe,
  type ChatMessage,
  type ChatThread,
  type MobileStart,
} from '../lib/chat.ts'

const errText = (e: unknown, fallback: string) => {
  if (e instanceof Error && e.message) return e.message
  if (e && typeof e === 'object' && 'info' in e && typeof (e as { info: unknown }).info === 'string') return (e as { info: string }).info
  return fallback
}

export function Chat() {
  const refreshKey = useRefreshKey()
  const [me, setMe] = useState<ChatMe | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    chatApi
      .me()
      .then((m) => {
        setMe(m)
        setError(null)
      })
      .catch((e) => setError(errText(e, 'Could not reach the chat.')))
  }, [])
  useEffect(load, [load, refreshKey])

  return (
    <div className="px-3 py-4 md:px-6 md:py-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2">
            <MessagesSquare size={20} className="text-ergo-orange" /> Members Chat
          </h1>
          <p className="text-ergo-muted text-sm max-w-3xl mt-1">
            For wallets holding {me?.rule ?? 'an NFT'}. Sign in once with your wallet: it proves the address is yours. No funds move and no
            fee is paid.
          </p>
        </div>
        {me?.session && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-ergo-muted">Signed in as</span>
            <Link to={`/address/${me.session.address}`} className="font-mono text-ergo-text hover:text-ergo-orange">
              {me.session.name ?? truncateAddress(me.session.address)}
            </Link>
            {me.session.admin && <span className="text-[0.65rem] uppercase tracking-wider text-ergo-orange border border-ergo-orange/40 rounded px-1">admin</span>}
            <button
              onClick={() => void chatApi.logout().finally(load)}
              className="inline-flex items-center gap-1 text-ergo-muted hover:text-ergo-text border border-ergo-border rounded px-2 py-1"
            >
              <LogOut size={12} /> Sign out
            </button>
          </div>
        )}
      </div>

      {error && <p className="text-ergo-down text-sm mt-6">{error}</p>}
      {!me && !error && <Loader2 className="animate-spin text-ergo-muted mt-8" />}
      {me && !me.session && <SignIn rule={me.rule} onDone={load} />}
      {me?.session && me.banned && <p className="text-ergo-down text-sm mt-6">This address is banned from the chat.</p>}
      {me?.session && !me.banned && me.access === false && (
        <p className="text-ergo-muted text-sm mt-6">
          You're signed in, but {truncateAddress(me.session.address)} no longer holds {me.rule}. Sign out and sign in with the address that does.
        </p>
      )}
      {me?.session && !me.banned && me.access !== false && <Room me={me} onKicked={load} />}
    </div>
  )
}

// ---- sign-in ----

function SignIn({ rule, onDone }: { rule: string; onDone: () => void }) {
  const wallet = useWallet()
  const [busy, setBusy] = useState<'nautilus' | 'ledger' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [eligible, setEligible] = useState<string[] | null>(null)
  const [mobile, setMobile] = useState(false)
  const addresses = wallet.addresses

  useEffect(() => {
    setEligible(null)
    if (!addresses?.length) return
    let live = true
    chatApi
      .eligible(addresses)
      .then((r) => live && setEligible(r.eligible))
      .catch((e) => live && setError(errText(e, 'Could not check your NFTs.')))
    return () => {
      live = false
    }
  }, [addresses])

  const address = eligible?.[0]
  const go = async (how: 'nautilus' | 'ledger') => {
    if (!address) return
    setBusy(how)
    setError(null)
    try {
      await (how === 'nautilus' ? signInNautilus(address) : signInProofTx(address))
      onDone()
    } catch (e) {
      setError(errText(e, 'Sign-in failed.'))
    } finally {
      setBusy(null)
    }
  }

  const btn = 'inline-flex items-center justify-center gap-2 text-sm font-semibold py-2 px-4 rounded-md border disabled:opacity-50'

  return (
    <div className="grid gap-4 md:grid-cols-2 mt-6 max-w-4xl">
      <section className="bg-ergo-panel border border-ergo-border rounded-lg p-5 flex flex-col gap-3">
        <h2 className="font-semibold text-sm">Browser wallet (Nautilus)</h2>
        {wallet.status !== 'connected' ? (
          <>
            <p className="text-ergo-muted text-sm">Connect Nautilus first.</p>
            <button onClick={() => void wallet.connect()} className={`${btn} border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange self-start`}>
              {wallet.status === 'connecting' ? 'Connecting…' : 'Connect Wallet'}
            </button>
          </>
        ) : eligible == null && !error ? (
          <p className="text-ergo-muted text-sm flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Looking for an NFT in this wallet…
          </p>
        ) : !address ? (
          <p className="text-ergo-muted text-sm">This wallet holds no {rule === 'any NFT' ? 'NFT' : rule}, so it can't join yet.</p>
        ) : (
          <>
            <p className="text-ergo-muted text-sm">
              You'll sign in as <span className="font-mono text-ergo-text">{truncateAddress(address)}</span>
              {wallet.addresses && wallet.addresses.length > 1 ? ', the address holding the NFT' : ''}.
            </p>
            <button onClick={() => void go('nautilus')} disabled={!!busy} className={`${btn} border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange`}>
              {busy === 'nautilus' ? <Loader2 size={14} className="animate-spin" /> : <PenLine size={14} />} Sign a message
            </button>
            <div className="border-t border-ergo-border pt-3 flex flex-col gap-2">
              <p className="text-ergo-muted text-xs">
                <span className="text-ergo-text">Ledger?</span> It can't sign messages. Instead it signs a transaction that sends one of your
                boxes back to you, carrying our challenge. We only check the signature: it is never sent to the network, so nothing moves and
                the fee shown is never paid.
              </p>
              <button onClick={() => void go('ledger')} disabled={!!busy} className={`${btn} border-ergo-border text-ergo-text`}>
                {busy === 'ledger' ? <Loader2 size={14} className="animate-spin" /> : <Usb size={14} />} Sign a proof transaction
              </button>
            </div>
          </>
        )}
      </section>

      <section className="bg-ergo-panel border border-ergo-border rounded-lg p-5 flex flex-col gap-3">
        <h2 className="font-semibold text-sm">Mobile wallet (ErgoPay)</h2>
        {mobile ? (
          <MobileSignIn onDone={onDone} onCancel={() => setMobile(false)} />
        ) : (
          <>
            <p className="text-ergo-muted text-sm">Scan two codes with the Ergo mobile wallet: one shares your address, the other signs you in.</p>
            <button onClick={() => setMobile(true)} className={`${btn} border-ergo-border text-ergo-text self-start`}>
              <Smartphone size={14} /> Use the mobile wallet
            </button>
          </>
        )}
      </section>

      {error && <p className="text-ergo-down text-sm md:col-span-2">{error}</p>}
    </div>
  )
}

function Qr({ text }: { text: string }) {
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(text)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [text])
  return <div className="bg-white rounded-md p-1 w-52 h-52 [&>svg]:w-full [&>svg]:h-full" dangerouslySetInnerHTML={{ __html: svg }} />
}

function MobileSignIn({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [start, setStart] = useState<MobileStart | null>(null)
  const [address, setAddress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  useEffect(() => {
    mobileStart()
      .then(setStart)
      .catch((e) => setError(errText(e, 'Could not start.')))
  }, [])

  useEffect(() => {
    if (!start) return
    let stop = false
    const tick = async () => {
      if (stop) return
      try {
        const s = await mobilePoll(start)
        if (stop) return
        setAddress(s.address)
        if (s.error) setError(s.error)
        if (s.signed) {
          await mobileFinish(start)
          onDone()
          return
        }
      } catch (e) {
        if (e instanceof ChatError && e.status === 404) {
          setError('This sign-in expired. Start again.')
          return
        }
        setError(errText(e, 'Sign-in failed.'))
        if (e instanceof ChatError && e.noAccess) return
      }
      setTimeout(() => void tick(), 2000)
    }
    void tick()
    return () => {
      stop = true
    }
  }, [start, onDone])

  if (!start) return error ? <p className="text-ergo-down text-sm">{error}</p> : <Loader2 className="animate-spin text-ergo-muted" />
  const url = address ? start.ergoAuthUrl : start.ergoPayUrl
  return (
    <div className="flex flex-col gap-3">
      {local && (
        <p className="text-ergo-down text-xs">
          This page is open on localhost, which your phone can't reach. Open the Hub on this computer's network address (or the public site) to
          use the mobile wallet.
        </p>
      )}
      <p className="text-sm">
        <span className="text-ergo-orange font-semibold">Step {address ? 2 : 1} of 2</span> —{' '}
        {address ? (
          <>
            sign in as <span className="font-mono">{truncateAddress(address)}</span>. No funds move.
          </>
        ) : (
          'share your address.'
        )}
      </p>
      {isMobile ? (
        <a href={url} className="inline-flex items-center gap-2 text-sm font-semibold py-2 px-4 rounded-md border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange self-start">
          <Smartphone size={14} /> {address ? 'Sign in with the wallet' : 'Open the wallet'}
        </a>
      ) : (
        <Qr text={url} />
      )}
      {start.insecureHost && !local && <p className="text-ergo-muted text-xs">Local network address: the wallet talks to it over plain http.</p>}
      {error && <p className="text-ergo-down text-sm">{error}</p>}
      <button onClick={onCancel} className="text-ergo-muted text-xs self-start hover:text-ergo-text">
        Cancel
      </button>
    </div>
  )
}

// ---- the room ----

type Names = Record<string, string>

function useNames() {
  const [names, setNames] = useState<Names>({})
  const add = useCallback((n: Names | undefined) => {
    if (n && Object.keys(n).length) setNames((old) => ({ ...old, ...n }))
  }, [])
  return [names, add] as const
}

function timeOf(ms: number): string {
  const d = new Date(ms)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function Room({ me, onKicked }: { me: ChatMe; onKicked: () => void }) {
  const session = me.session!
  const [threads, setThreads] = useState<ChatThread[]>([])
  const [current, setCurrent] = useState<number | null>(null) // null = General
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [online, setOnline] = useState<string[]>([])
  const [names, addNames] = useNames()
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [kicked, setKicked] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const currentRef = useRef(current)
  currentRef.current = current

  const nameOf = (a: string) => names[a] ?? truncateAddress(a)

  useEffect(() => {
    chatApi
      .threads()
      .then((r) => {
        setThreads(r.threads)
        addNames(r.names)
      })
      .catch((e) => setError(errText(e, 'Could not load threads.')))
  }, [addNames])

  useEffect(() => {
    setMessages([])
    stick.current = true
    chatApi
      .messages(current)
      .then((r) => {
        setMessages(r.messages)
        setHasMore(r.messages.length >= 60)
        addNames(r.names)
      })
      .catch((e) => setError(errText(e, 'Could not load messages.')))
  }, [current, addNames])

  // Live.
  useEffect(() => {
    const es = new EventSource('/api/chat/stream')
    let failures = 0
    es.addEventListener('open', () => (failures = 0))
    es.addEventListener('message', (ev) => {
      const { message, names: n } = JSON.parse((ev as MessageEvent).data) as { message: ChatMessage; names: Names }
      addNames(n)
      if (message.threadId === currentRef.current) setMessages((old) => (old.some((m) => m.id === message.id) ? old : [...old, message]))
    })
    es.addEventListener('thread', (ev) => {
      const { thread, names: n } = JSON.parse((ev as MessageEvent).data) as { thread: ChatThread | null; names?: Names }
      addNames(n)
      if (thread) setThreads((old) => [thread, ...old.filter((t) => t.id !== thread.id)].sort((a, b) => b.lastAt - a.lastAt))
    })
    es.addEventListener('delete-message', (ev) => {
      const { id } = JSON.parse((ev as MessageEvent).data) as { id: number }
      setMessages((old) => old.filter((m) => m.id !== id))
    })
    es.addEventListener('delete-thread', (ev) => {
      const { id } = JSON.parse((ev as MessageEvent).data) as { id: number }
      setThreads((old) => old.filter((t) => t.id !== id))
      if (currentRef.current === id) setCurrent(null)
    })
    es.addEventListener('online', (ev) => {
      const { online: o, names: n } = JSON.parse((ev as MessageEvent).data) as { online: string[]; names: Names }
      setOnline(o)
      addNames(n)
    })
    es.addEventListener('kicked', (ev) => {
      setKicked((JSON.parse((ev as MessageEvent).data) as { reason: string }).reason)
      es.close()
    })
    es.addEventListener('error', () => {
      // A 401/403 also lands here; after a few, re-check the session.
      if (++failures >= 3) {
        es.close()
        onKicked()
      }
    })
    return () => es.close()
  }, [addNames, onKicked])

  // Stay at the bottom unless the reader scrolled up.
  useEffect(() => {
    const el = listRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [messages])

  const loadEarlier = async () => {
    const first = messages[0]
    if (!first) return
    const el = listRef.current
    const before = el?.scrollHeight ?? 0
    stick.current = false
    const r = await chatApi.messages(current, first.id)
    addNames(r.names)
    setHasMore(r.messages.length >= 60)
    setMessages((old) => [...r.messages, ...old])
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before
    })
  }

  const thread = current != null ? threads.find((t) => t.id === current) : null

  const del = async (m: ChatMessage) => {
    if (!confirm('Delete this message?')) return
    await chatApi.deleteMessage(m.id).catch((e) => setError(errText(e, 'Could not delete.')))
  }
  const banAuthor = async (a: string) => {
    if (!confirm(`Ban ${a} from the chat? Their open sessions end now.`)) return
    await chatApi.ban(a).catch((e) => setError(errText(e, 'Could not ban.')))
  }
  const delThread = async (t: ChatThread) => {
    if (!confirm(`Delete the thread "${t.title}"?`)) return
    await chatApi.deleteThread(t.id).catch((e) => setError(errText(e, 'Could not delete.')))
  }

  if (kicked) return <p className="text-ergo-down text-sm mt-6">{kicked}</p>

  return (
    <div className="grid gap-4 mt-5 lg:grid-cols-[240px_1fr] xl:grid-cols-[240px_1fr_200px] h-[calc(100vh-15rem)] min-h-[420px]">
      {/* channels */}
      <aside className="bg-ergo-panel border border-ergo-border rounded-lg flex flex-col min-h-0 max-lg:max-h-48">
        <button
          onClick={() => setCurrent(null)}
          className={`flex items-center gap-2 px-3 py-2.5 text-sm text-left border-b border-ergo-border ${current == null ? 'text-ergo-orange bg-ergo-orange/10' : 'hover:bg-ergo-border/30'}`}
        >
          <Hash size={14} /> General
        </button>
        <div className="flex items-center justify-between px-3 pt-3 pb-1">
          <span className="text-ergo-muted text-[0.7rem] uppercase tracking-wider">Threads</span>
          <button onClick={() => setCreating(true)} className="text-ergo-muted hover:text-ergo-orange" title="New thread">
            <Plus size={15} />
          </button>
        </div>
        <div className="overflow-y-auto min-h-0 flex-1 pb-2">
          {threads.length === 0 && <p className="text-ergo-muted text-xs px-3 py-2">No threads yet.</p>}
          {threads.map((t) => (
            <button
              key={t.id}
              onClick={() => setCurrent(t.id)}
              className={`w-full text-left px-3 py-2 ${current === t.id ? 'bg-ergo-orange/10' : 'hover:bg-ergo-border/30'}`}
            >
              <div className={`text-sm truncate ${current === t.id ? 'text-ergo-orange' : ''}`}>{t.title}</div>
              <div className="text-ergo-muted text-[0.7rem]">
                {t.replies} message{t.replies === 1 ? '' : 's'} · {timeOf(t.lastAt)}
              </div>
            </button>
          ))}
        </div>
      </aside>

      {/* conversation */}
      <section className="bg-ergo-panel border border-ergo-border rounded-lg flex flex-col min-h-0">
        {creating ? (
          <NewThread
            onCancel={() => setCreating(false)}
            onCreated={(t) => {
              setThreads((old) => [t, ...old.filter((x) => x.id !== t.id)])
              setCreating(false)
              setCurrent(t.id)
            }}
          />
        ) : (
          <>
            <header className="px-4 py-2.5 border-b border-ergo-border flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-sm truncate">{thread ? thread.title : '# General'}</div>
                {thread && (
                  <div className="text-ergo-muted text-[0.7rem]">
                    started by {nameOf(thread.author)} · {timeOf(thread.createdAt)}
                  </div>
                )}
              </div>
              {thread && (session.admin || thread.author === session.address) && (
                <button onClick={() => void delThread(thread)} className="text-ergo-muted hover:text-ergo-down" title="Delete thread">
                  <Trash2 size={14} />
                </button>
              )}
            </header>
            <div
              ref={listRef}
              onScroll={(e) => {
                const el = e.currentTarget
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
              }}
              className="flex-1 overflow-y-auto min-h-0 px-4 py-3 flex flex-col gap-3"
            >
              {hasMore && (
                <button onClick={() => void loadEarlier()} className="text-ergo-muted text-xs self-center hover:text-ergo-text">
                  Load earlier messages
                </button>
              )}
              {messages.length === 0 && <p className="text-ergo-muted text-sm m-auto">No messages yet. Say hello.</p>}
              {messages.map((m) => {
                const mine = m.author === session.address
                return (
                  <div key={m.id} className="group flex flex-col gap-0.5">
                    <div className="flex items-baseline gap-2 text-xs">
                      <Link to={`/address/${m.author}`} className={`font-mono ${mine ? 'text-ergo-orange' : 'text-ergo-text'} hover:underline`}>
                        {nameOf(m.author)}
                      </Link>
                      <span className="text-ergo-muted text-[0.7rem]">{timeOf(m.createdAt)}</span>
                      <span className="ml-auto hidden group-hover:flex gap-2">
                        {(mine || session.admin) && (
                          <button onClick={() => void del(m)} className="text-ergo-muted hover:text-ergo-down" title="Delete">
                            <Trash2 size={12} />
                          </button>
                        )}
                        {session.admin && !mine && (
                          <button onClick={() => void banAuthor(m.author)} className="text-ergo-muted hover:text-ergo-down" title="Ban this address">
                            <Ban size={12} />
                          </button>
                        )}
                      </span>
                    </div>
                    <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
                  </div>
                )
              })}
            </div>
            <Composer thread={current} onError={setError} />
          </>
        )}
        {error && (
          <p className="text-ergo-down text-xs px-4 pb-2 flex items-center gap-2">
            {error}
            <button onClick={() => setError(null)} className="text-ergo-muted">
              <X size={12} />
            </button>
          </p>
        )}
      </section>

      {/* online */}
      <aside className="hidden xl:flex bg-ergo-panel border border-ergo-border rounded-lg flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-ergo-border text-[0.7rem] uppercase tracking-wider text-ergo-muted">Online · {online.length}</div>
        <div className="overflow-y-auto min-h-0 py-1">
          {online.map((a) => (
            <Link key={a} to={`/address/${a}`} className="flex items-center gap-2 px-3 py-1.5 text-xs font-mono hover:bg-ergo-border/30">
              <span className="w-1.5 h-1.5 rounded-full bg-ergo-up flex-none" />
              <span className={a === session.address ? 'text-ergo-orange' : ''}>{nameOf(a)}</span>
            </Link>
          ))}
        </div>
      </aside>
    </div>
  )
}

function Composer({ thread, onError }: { thread: number | null; onError: (e: string | null) => void }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const send = async (e?: FormEvent) => {
    e?.preventDefault()
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      await chatApi.send(thread, body)
      setText('')
      onError(null)
    } catch (err) {
      onError(errText(err, 'Could not send.'))
    } finally {
      setSending(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send()
    }
  }
  return (
    <form onSubmit={(e) => void send(e)} className="border-t border-ergo-border p-3 flex gap-2 items-end">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
        maxLength={2000}
        rows={Math.min(5, Math.max(1, text.split('\n').length))}
        placeholder="Message (Enter to send, Shift+Enter for a new line)"
        className="flex-1 resize-none bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/50"
      />
      <button disabled={sending || !text.trim()} className="text-sm font-semibold py-2 px-4 rounded-md border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange disabled:opacity-50">
        {sending ? <Loader2 size={14} className="animate-spin" /> : 'Send'}
      </button>
    </form>
  )
}

function NewThread({ onCancel, onCreated }: { onCancel: () => void; onCreated: (t: ChatThread) => void }) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await chatApi.newThread(title.trim(), body.trim())
      onCreated(r.thread)
    } catch (err) {
      setError(errText(err, 'Could not create the thread.'))
    } finally {
      setBusy(false)
    }
  }
  const field = 'bg-ergo-dark border border-ergo-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-ergo-orange/50'
  return (
    <form onSubmit={(e) => void submit(e)} className="p-4 flex flex-col gap-3">
      <h2 className="font-semibold text-sm">New thread</h2>
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Title" className={field} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={6} placeholder="First message" className={`${field} resize-y`} />
      {error && <p className="text-ergo-down text-sm">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy || !title.trim() || !body.trim()} className="text-sm font-semibold py-2 px-4 rounded-md border border-ergo-orange/35 bg-ergo-orange/10 text-ergo-orange disabled:opacity-50">
          {busy ? 'Creating…' : 'Create thread'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-ergo-muted hover:text-ergo-text px-3">
          Cancel
        </button>
      </div>
    </form>
  )
}
