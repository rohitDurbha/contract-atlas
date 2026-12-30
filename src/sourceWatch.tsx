import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { SPRING } from './shell';
import { useAuth } from './auth';
import { SOURCE_REQUESTS_EVENT as EVENT, readSourceRequests as read, writeSourceRequests as write, type SourceRequest as Watch } from './sourceRequests';

// Follows a source someone asked to add and tells them how it went, in a
// small glass pop-up, wherever they are on the site. Requests are kept in this
// browser only, by their random id, and only a signed-in visitor sees them.

export function watchSource(id: string, label: string, message: string) {
  write([...read().filter(w => w.id !== id), { id, label, state: 'waiting', message }]);
}

export function SourceWatcher() {
  const auth = useAuth();
  const hidden = !auth.ready || auth.locked;
  const [list, setList] = useState<Watch[]>(read);
  useEffect(() => { const on = () => setList(read()); window.addEventListener(EVENT, on); window.addEventListener('storage', on); return () => { window.removeEventListener(EVENT, on); window.removeEventListener('storage', on); }; }, []);
  const pending = list.filter(w => w.state === 'waiting' || w.state === 'running');
  useEffect(() => {
    if (hidden || !pending.length) return;
    let stop = false;
    const tick = async () => {
      for (const w of pending) {
        try {
          const r = await fetch(`/api/sources/status?id=${encodeURIComponent(w.id)}`, { credentials: 'same-origin' });
          if (!r.ok) continue;
          const s = await r.json() as Pick<Watch, 'state' | 'message'>;
          if (!stop) write(read().map(x => (x.id === w.id ? { ...x, ...s } : x)));
        } catch { /* try again on the next tick */ }
      }
    };
    void tick();
    const id = window.setInterval(tick, 15_000);
    return () => { stop = true; window.clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, pending.map(p => p.id).join()]);
  const shown = hidden ? [] : list.filter(w => !w.seen);
  const dismiss = (id: string) => write(read().map(x => (x.id === id ? { ...x, seen: true } : x)).filter(x => !(x.seen && (x.state === 'added' || x.state === 'failed'))));
  return (
    <div className="source-toasts" aria-live="polite">
      <AnimatePresence>
        {shown.map(w => (
          <motion.div key={w.id} className={`source-toast ${w.state}`} layout initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }} transition={SPRING} role="status">
            <span className="source-toast-icon">{w.state === 'added' ? <CheckCircle2 size={18} /> : w.state === 'failed' ? <XCircle size={18} /> : <Loader2 size={18} className="spin" />}</span>
            <div><strong>{w.state === 'added' ? `${w.label} was added` : w.state === 'failed' ? `${w.label} was not added` : `Checking ${w.label}`}</strong><p>{w.message}</p></div>
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(w.id)}><X size={14} /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
