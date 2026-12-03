// Every /api read goes through this: a non-2xx (e.g. Caddy/Vite's 502
// while the backend restarts) rejects instead of resolving to an
// `{ error }` body that callers would store as if it were real data.
export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return (await res.json()) as T
}
