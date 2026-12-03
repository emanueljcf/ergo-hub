import { getNodeHealth, type NodeHealth, type NodeState } from './ergo/nodeHealth.js'

// Probes node health on a timer, so a stuck node is noticed even when no
// one is visiting the site, and reports confirmed state changes to the
// journal and — if STATUS_ALERT_URL is set — to a push endpoint (built for
// ntfy.sh: a plain-text POST with a Title header; any webhook that accepts
// a text body works). Nothing is sent anywhere unless that variable is set.
const PROBE_MS = 60_000
// A state must hold for this many consecutive probes before it's reported,
// so a node briefly falling a few blocks behind doesn't page anyone.
const CONFIRM_PROBES = 2

const ALERT_URL = process.env.STATUS_ALERT_URL || null

const SEVERITY: Record<NodeState, 'good' | 'warn' | 'bad'> = {
  ok: 'good',
  indexing: 'warn',
  syncing: 'warn',
  stalled: 'bad',
  down: 'bad',
}

function describe(h: NodeHealth): string {
  const heights = h.fullHeight != null ? ` — height ${h.fullHeight}${h.networkHeight ? ` / network ${h.networkHeight}` : ''}` : ''
  return `${h.reason}${heights}`
}

async function sendAlert(title: string, body: string): Promise<void> {
  if (!ALERT_URL) return
  try {
    await fetch(ALERT_URL, {
      method: 'POST',
      headers: { Title: title, 'Content-Type': 'text/plain' },
      body,
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    console.warn('[status] alert delivery failed', err)
  }
}

export async function statusMonitorLoop(): Promise<void> {
  let reported: NodeState | null = null
  let candidate: NodeState | null = null
  let seen = 0
  for (;;) {
    try {
      const h = await getNodeHealth()
      if (h.state === candidate) seen++
      else {
        candidate = h.state
        seen = 1
      }
      if (seen >= CONFIRM_PROBES && h.state !== reported) {
        const first = reported === null
        reported = h.state
        const line = `[status] node ${h.state}: ${describe(h)}`
        if (SEVERITY[h.state] === 'good') console.log(line)
        else console.warn(line)
        // No alert for the initial "all fine" at startup — only for trouble,
        // and for recovery from it.
        if (!(first && SEVERITY[h.state] === 'good')) {
          const title = SEVERITY[h.state] === 'good' ? 'Ergo node recovered' : `Ergo node ${h.state}`
          void sendAlert(title, `${describe(h)}. The site ${SEVERITY[h.state] === 'good' ? 'is back on the node' : 'is serving chain data from the public Explorer'}.`)
        }
      }
    } catch (err) {
      console.error('[status] probe failed', err)
    }
    await new Promise((resolve) => setTimeout(resolve, PROBE_MS))
  }
}
