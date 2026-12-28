import { useSyncExternalStore } from 'react';

// The saved roles list, kept in this browser and shared by the contract page
// and the sidebar, which shows how many are saved on every page.
const KEY = 'atlas-saved';
const listeners = new Set<() => void>();

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
}
let ids: string[] = typeof window === 'undefined' ? [] : read();

function emit() { for (const l of listeners) l(); }
function subscribe(l: () => void) {
  listeners.add(l);
  const fromOtherTab = (e: StorageEvent) => { if (e.key === KEY) { ids = read(); emit(); } };
  window.addEventListener('storage', fromOtherTab);
  return () => { listeners.delete(l); window.removeEventListener('storage', fromOtherTab); };
}

export function toggleSaved(id: string) {
  ids = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* private mode */ }
  emit();
}

export function useSavedIds(): readonly [string[], (id: string) => void] {
  return [useSyncExternalStore(subscribe, () => ids, () => ids), toggleSaved] as const;
}
