// localStorage throws (not just returns null) when storage is blocked —
// Safari private mode, disabled site data, some embedded webviews. Every
// read/write here is a per-visitor convenience, so failing quietly is right.
export function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // not persisted — fine
  }
}
