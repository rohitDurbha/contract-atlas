import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, Clock3, MapPin, Search, Wifi } from 'lucide-react';
import { ATS_LABEL, DEFAULT_FILTERS, FAMILIES, WINDOWS, ago, familyCounts, filterRoles, type Filters, type FullTimeSnapshot } from './data';
import { ThemeToggle, useTheme } from '../theme';
import './fulltime.css';

const PAGE = 50;
// Filters live in the address, so refreshing or sharing the link keeps them.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const hours = Number(p.get('hours'));
  const families = (p.get('type') ?? '').split(',').filter(f => (FAMILIES as readonly string[]).includes(f)) as Filters['families'];
  return { hours: WINDOWS.some(w => w.hours === hours) ? hours : DEFAULT_FILTERS.hours, families, remote: p.get('remote') === '1', query: p.get('q') ?? '' };
}

// The Full-time tab. It lists entry and mid-level data, analyst, research,
// AI and ML, and software engineering roles in the United States or remote,
// read every few hours from Ashby, Greenhouse and Lever boards. It is
// separate from the contract feed, which stays contract-only.
export default function FullTime() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['fulltime'],
    queryFn: async () => {
      const r = await fetch('/fulltime.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json() as FullTimeSnapshot;
    },
  });
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  const [theme, toggleTheme] = useTheme();
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    setShown(PAGE);
    const u = new URL(window.location.href);
    const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
    set('q', filters.query.trim() || null);
    set('hours', filters.hours === DEFAULT_FILTERS.hours ? null : String(filters.hours));
    set('type', filters.families.join(',') || null);
    set('remote', filters.remote ? '1' : null);
    history.replaceState(null, '', u);
  }, [filters]);
  const inWindow = useMemo(() => filterRoles(data?.roles ?? [], { ...DEFAULT_FILTERS, hours: filters.hours }), [data, filters.hours]);
  const roles = useMemo(() => filterRoles(data?.roles ?? [], filters), [data, filters]);
  const counts = familyCounts(inWindow);
  const toggleFamily = (f: Filters['families'][number]) => setFilters(s => ({ ...s, families: s.families.includes(f) ? s.families.filter(x => x !== f) : [...s.families, f] }));

  return (
    <div className="ft-shell">
      <header className="topbar">
        <a className="ft-back" href="/"><ArrowLeft size={15}/>Contract roles</a>
        <div className="topbar-actions"><div className="freshness-indicator"><span className="live-dot"/>{data ? `Updated ${ago(data.updatedAt)}` : 'Loading roles'}</div><ThemeToggle theme={theme} onToggle={toggleTheme}/></div>
      </header>
      <main className="main-content ft-main">
        <section className="page-heading">
          <div className="eyebrow"><span className="eyebrow-line"/>FULL-TIME ROLES</div>
          <h1>New full-time roles, <em>straight from company job boards.</em></h1>
          <p>Entry and mid-level data, analyst, research, AI and ML, and software engineering roles in the United States or remote. Job Atlas reads thousands of Ashby, Greenhouse and Lever boards every few hours and leaves out senior, staff, principal, lead, manager, director and intern roles.</p>
        </section>

        <section className="source-summary ft-summary">
          <div><strong>{inWindow.length}</strong><span>Roles in this window</span></div>
          <div><strong>{counts.Data + counts['AI/ML']}</strong><span>Data and AI roles</span></div>
          <div><strong>{inWindow.filter(r => r.remote).length}</strong><span>Remote roles</span></div>
          <div><strong>{data?.boardsAnswered.toLocaleString() ?? '–'}</strong><span>Boards read</span></div>
          <div><strong>{new Set(inWindow.map(r => r.company)).size}</strong><span>Companies hiring</span></div>
        </section>

        <div className="ft-toolbar">
          <label className="ft-search"><Search size={15}/><input value={filters.query} placeholder="Search title, company or location" onChange={e => setFilters(s => ({ ...s, query: e.target.value }))}/></label>
          <div className="ft-windows" role="radiogroup" aria-label="Posted within">
            {WINDOWS.map(w => <button key={w.hours} type="button" role="radio" aria-checked={filters.hours === w.hours} className={filters.hours === w.hours ? 'chip selected' : 'chip'} onClick={() => setFilters(s => ({ ...s, hours: w.hours }))}><Clock3 size={12}/>{w.label}</button>)}
          </div>
        </div>
        <div className="category-chips">
          <span>Role type</span>
          {FAMILIES.map(f => <button key={f} type="button" aria-pressed={filters.families.includes(f)} className={filters.families.includes(f) ? 'chip selected' : 'chip'} onClick={() => toggleFamily(f)}>{f}<small>{counts[f]}</small></button>)}
          <button type="button" aria-pressed={filters.remote} className={filters.remote ? 'chip selected' : 'chip'} onClick={() => setFilters(s => ({ ...s, remote: !s.remote }))}><Wifi size={12}/>Remote only</button>
        </div>

        {isLoading && <ul className="ft-list" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <li key={i} className="ft-row ft-skeleton"><div/><div/></li>)}</ul>}
        {isError && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>The roles could not load</h3><p>The full-time snapshot did not answer. It is rebuilt every few hours, so trying again later usually works.</p></div>}
        {data && !roles.length && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>No matching roles in this window</h3><p>{inWindow.length ? 'Clearing a filter or the search will bring roles back.' : 'Nothing new was posted in this window. A longer window shows the roles from earlier in the week.'}</p>{filters.hours < 168 && <button type="button" onClick={() => setFilters(s => ({ ...s, hours: 168 }))}>Show the last 7 days</button>}</div>}
        {data && roles.length > 0 && (
          <ul className="ft-list">
            {roles.slice(0, shown).map(r => (
              <li key={r.id} className="ft-row">
                <div className="ft-row-main">
                  <div className="ft-company">{r.company}<span>{ATS_LABEL[r.ats]}</span></div>
                  <h3><a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a></h3>
                  <div className="ft-meta">
                    <span className="job-location"><MapPin size={11}/><span>{r.location || 'Location not listed'}</span></span>
                    {r.remote && <span className="tag remote"><Wifi size={10}/>Remote</span>}
                    <span className="tag">{r.family}</span>
                    {r.team && <span className="tag">{r.team}</span>}
                  </div>
                </div>
                <div className="ft-row-side">
                  {r.pay && <strong>{r.pay}</strong>}
                  <span><Clock3 size={11}/>{ago(r.postedAt)}</span>
                  <a className="details-button" href={r.url} target="_blank" rel="noopener noreferrer">View role<ArrowUpRight size={12}/></a>
                </div>
              </li>
            ))}
          </ul>
        )}
        {data && roles.length > shown && <button type="button" className="ft-more" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, roles.length - shown)} more of {(roles.length - shown).toLocaleString()} remaining</button>}
        <p className="feed-footnote">Each role links to its posting on the company's own board. Roles are kept for seven days, and the list refreshes every eight hours.</p>
      </main>
    </div>
  );
}
