import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { GlassButton } from './components/liquid-glass';
import { LockedCard, RoleCard } from './RoleCard';
import { navigate } from './shell';

// What a visitor sees before signing up: the newest few roles in full, then
// cards that show only the company, place, kind and time, with a button to
// reveal the rest. The server sends nothing more than that.
interface Card { company: string; location: string | null; tags: string[]; pay: string | null; postedAt: string | null }
interface Teaser { total: number; shown: (Card & { title: string; source: string | null; href: string })[]; cards: Card[] }
const WIDTHS: [number, number, number][] = [[96, 86, 54], [120, 72, 40], [84, 92, 60], [108, 64, 36], [90, 80, 48], [128, 88, 36], [100, 70, 52], [76, 94, 44], [112, 68, 40]];

export function LockedRoles({ section, noun = 'roles' }: { section: 'contract' | 'fulltime' | 'startups'; noun?: string }) {
  const q = useQuery({ queryKey: ['teaser', section], queryFn: async (): Promise<Teaser> => { const r = await fetch(`/api/teaser?section=${section}`); return r.ok ? r.json() : { total: 0, shown: [], cards: [] }; }, staleTime: 5 * 60_000 });
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  const grid = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  const [veilTop, setVeilTop] = useState(0);
  const [size, setSize] = useState(0);
  // Whole rows of open roles: two rows of three on a wide screen, and four
  // roles when the grid has one or two columns.
  const open = Math.min(q.data?.shown.length ?? 0, cols * Math.ceil(4 / cols));
  const shown = (q.data?.shown ?? []).slice(0, open);
  const cards = [...(q.data?.shown ?? []).slice(open).map(({ company, location, tags, pay, postedAt }) => ({ company, location, tags, pay, postedAt })), ...(q.data?.cards ?? [])];
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const measure = () => { setCols(Math.max(1, getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length)); setSize(el.offsetWidth); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [q.data]);
  // The veil starts at the first row of hidden cards, so the open roles stay clear.
  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    const first = el.children[shown.length] as HTMLElement | undefined;
    setVeilTop(first ? first.offsetTop : 0);
  }, [shown.length, cards.length, cols, size]);
  return (
    <div className="locked-roles">
      <div className="job-grid" ref={grid}>
        {shown.map((r, i) => <RoleCard key={`s${i}`} index={i} title={r.title} company={r.company} source={r.source} location={r.location} tags={r.tags.map(t => ({ label: t, remote: t === 'Remote' }))} pay={r.pay} postedAt={r.postedAt} href={r.href} />)}
        {cards.map((c, i) => <LockedCard key={`h${i}`} index={shown.length + i} widths={WIDTHS[i % WIDTHS.length]} company={c.company} location={c.location} tags={c.tags} pay={c.pay} postedAt={c.postedAt} />)}
      </div>
      {q.data && (
        <div className="locked-veil" style={{ top: veilTop }}>
          <div className="locked-panel" role="region" aria-label="Sign up to see every role">
            <LockKeyhole size={20} strokeWidth={1.75} />
            <h3>{q.data.total > shown.length ? `${(q.data.total - shown.length).toLocaleString()} more ${noun} are waiting` : `Sign up to see the ${noun}`}</h3>
            <p>Nautilus is free. Create an account to reveal every title and link, and to connect your AI agent.</p>
            <div className="locked-actions">
              <button className="view-pill" onClick={() => void navigate(`/signup?next=${next}`)}>Reveal roles</button>
              <GlassButton size="sm" onClick={() => void navigate(`/login?next=${next}`)}>Sign in</GlassButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
