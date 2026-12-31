import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { GlassButton } from './components/liquid-glass';
import { LockedCard, RoleCard } from './RoleCard';
import { navigate } from './shell';

// What a visitor sees before signing up: the newest few roles in full, one row
// of cards that show only the company, place, kind and time, and blank cards
// under them, with a button to reveal the rest. The page first measures how
// many cards fit in a row and asks the server for exactly that much, so
// nothing it hides is ever downloaded.
interface Card { company: string; location: string | null; tags: string[]; pay: string | null; postedAt: string | null }
interface Teaser { total: number; shown: (Card & { title: string; source: string | null; href: string })[]; cards: Card[]; blank?: number }
const WIDTHS: [number, number, number][] = [[96, 86, 54], [120, 72, 40], [84, 92, 60], [108, 64, 36], [90, 80, 48], [128, 88, 36], [100, 70, 52], [76, 94, 44], [112, 68, 40]];

export function LockedRoles({ section, noun = 'roles' }: { section: 'contract' | 'fulltime' | 'startups'; noun?: string }) {
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState<number | null>(null);
  // Whole rows of open roles: two rows of three on a wide screen, and four
  // roles when the grid has one, two or four columns.
  const open = cols ? cols * Math.ceil(4 / cols) : 0;
  const q = useQuery({
    queryKey: ['teaser', section, open, cols],
    queryFn: async (): Promise<Teaser> => { const r = await fetch(`/api/teaser?section=${section}&open=${open}&cols=${cols}`); return r.ok ? r.json() : { total: 0, shown: [], cards: [] }; },
    enabled: cols !== null,
    staleTime: 5 * 60_000,
    placeholderData: prev => prev,
  });
  const shown = (q.data?.shown ?? []).slice(0, open);
  const cards: (Card | null)[] = [...(q.data?.cards ?? []), ...Array.from({ length: q.data?.blank ?? 0 }, () => null)];
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => setCols(Math.max(1, getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="locked-roles">
      <div className="job-grid" ref={grid} data-open>
        {shown.map((r, i) => <RoleCard key={`s${i}`} index={i} title={r.title} company={r.company} source={r.source} location={r.location} tags={r.tags.map(t => ({ label: t, remote: t === 'Remote' }))} pay={r.pay} postedAt={r.postedAt} href={r.href} />)}
      </div>
      {q.data && (
        // The hidden cards fade out inside their own box, so nothing of them
        // shows past its bottom edge whatever the background behind it.
        <div className="locked-rest">
          <div className="job-grid locked-grid" aria-hidden="true">
            {cards.map((c, i) => <LockedCard key={`h${i}`} index={shown.length + i} widths={WIDTHS[i % WIDTHS.length]} company={c?.company} location={c?.location} tags={c?.tags} pay={c?.pay} postedAt={c?.postedAt} />)}
          </div>
          <div className="locked-veil">
            <div className="locked-panel" role="region" aria-label="Sign up to see every role" data-open>
              <LockKeyhole size={20} strokeWidth={1.75} />
              <h3>{q.data.total > shown.length ? `${(q.data.total - shown.length).toLocaleString()} more ${noun} are waiting` : `Sign up to see the ${noun}`}</h3>
              <p>Nautilus is free. Create an account to reveal every title and link, and to connect your AI agent.</p>
              <div className="locked-actions">
                <button className="view-pill" onClick={() => void navigate(`/signup?next=${next}`)}>Reveal roles</button>
                <GlassButton size="sm" onClick={() => void navigate(`/login?next=${next}`)}>Sign in</GlassButton>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
