import { useQuery } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { GlassButton } from './components/liquid-glass';
import { LockedCard } from './RoleCard';
import { navigate } from './shell';

// What a visitor sees in place of the roles before signing up: a few cards
// with only the place, kind and time of each role, the rest blurred, and a
// button to reveal them. The server sends nothing more than that.
interface Teaser { total: number; cards: { location: string | null; tags: string[]; pay: string | null; postedAt: string | null }[] }
const WIDTHS: [number, number, number][] = [[96, 86, 54], [120, 72, 40], [84, 92, 60], [108, 64, 0], [90, 80, 48], [128, 88, 36], [100, 70, 52], [76, 94, 44], [112, 68, 0]];

export function LockedRoles({ section, noun = 'roles' }: { section: 'contract' | 'fulltime' | 'startups'; noun?: string }) {
  const q = useQuery({ queryKey: ['teaser', section], queryFn: async (): Promise<Teaser> => { const r = await fetch(`/api/teaser?section=${section}`); return r.ok ? r.json() : { total: 0, cards: [] }; }, staleTime: 5 * 60_000 });
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  const cards = q.data?.cards.length ? q.data.cards : Array.from({ length: 6 }, () => ({ location: null, tags: [], pay: null, postedAt: null }));
  return (
    <div className="locked-roles">
      <div className="job-grid" aria-hidden="true">{cards.map((c, i) => <LockedCard key={i} index={i} widths={WIDTHS[i % WIDTHS.length]} location={c.location} tags={c.tags} pay={c.pay} postedAt={c.postedAt} />)}</div>
      <div className="locked-veil">
        <div className="locked-panel" role="region" aria-label="Sign up to see roles">
          <LockKeyhole size={20} strokeWidth={1.75} />
          <h3>{q.data?.total ? `${q.data.total.toLocaleString()} ${noun} are waiting` : `Sign up to see the ${noun}`}</h3>
          <p>Nautilus is free. Create an account to reveal every title, company and link. We keep only a fingerprint of your email, never your name.</p>
          <div className="locked-actions">
            <button className="view-pill" onClick={() => void navigate(`/signup?next=${next}`)}>Reveal roles</button>
            <GlassButton size="sm" onClick={() => void navigate(`/login?next=${next}`)}>Sign in</GlassButton>
          </div>
        </div>
      </div>
    </div>
  );
}
