// The Add a source requests this browser is following, kept in local storage
// by their random id. Kept apart from the pop-ups so signing out can clear
// them without loading the pop-up code.
export interface SourceRequest { id: string; label: string; state: 'waiting' | 'running' | 'added' | 'failed'; message: string; seen?: boolean }
const KEY = 'nautilus-source-requests';
export const SOURCE_REQUESTS_EVENT = 'nautilus:source-watch';

export const readSourceRequests = (): SourceRequest[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export const writeSourceRequests = (list: SourceRequest[]) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-5))); } catch { /* not kept */ } window.dispatchEvent(new Event(SOURCE_REQUESTS_EVENT)); };

/** Forgets every request, so the next person on this browser sees none of them. */
export function clearSourceRequests() {
  try { localStorage.removeItem(KEY); } catch { /* nothing kept */ }
  window.dispatchEvent(new Event(SOURCE_REQUESTS_EVENT));
}
