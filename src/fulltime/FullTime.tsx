import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, BriefcaseBusiness, Clock3, MapPin, PanelLeftClose, Search, SlidersHorizontal, X } from 'lucide-react';
import { ATS_LABEL, DEFAULT_FILTERS, FAMILIES, WINDOWS, ago, familyCounts, filterRoles, type Filters, type FullTimeRole, type FullTimeSnapshot } from './data';
import { useTheme } from '../theme';
import { SPRING, TopNav, useMedia, useStoredFlag } from '../shell';
import './fulltime.css';

const PAGE = 48;
// Filters live in the address, so refreshing or sharing the link keeps them.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const hours = Number(p.get('hours'));
  const families = (p.get('type') ?? '').split(',').filter(f => (FAMILIES as readonly string[]).includes(f)) as Filters['families'];
  return { hours: WINDOWS.some(w => w.hours === hours) ? hours : DEFAULT_FILTERS.hours, families, remote: p.get('remote') === '1', query: p.get('q') ?? '' };
}

const FAMILY_CLASS: Record<FullTimeRole['family'], string> = { Data: 'mint', Analyst: 'sky', Research: 'sand', 'AI/ML': 'coral', Software: 'sage' };

// A role card: what and where on a tinted top, who is hiring underneath.
function RoleCard({ role, index }: { role: FullTimeRole; index: number }) {
  return (
    <motion.li layout="position" transition={SPRING} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0, transition: { ...SPRING, delay: Math.min(index, 12) * 0.025 } }} whileHover={{ y: -3 }} className="ft-card">
      <div className={`ft-card-top ${FAMILY_CLASS[role.family]}`}>
        <div className="ft-card-where">
          <span className="ft-card-loc"><MapPin size={12}/>{role.location || 'Location not listed'}</span>
          <span className="ft-card-age"><Clock3 size={12}/>{ago(role.postedAt)}</span>
        </div>
        {role.pay && <span className="ft-card-pay">{role.pay}</span>}
        <h3><a href={role.url} target="_blank" rel="noopener noreferrer">{role.title}</a></h3>
        <div className="ft-card-tags">
          <span>{role.family}</span>
          {role.remote && <span>Remote</span>}
          {role.team && <span title={role.team}>{role.team}</span>}
        </div>
      </div>
      <div className="ft-card-bottom">
        <span className="ft-mark" aria-hidden="true">{role.company.slice(0, 1).toUpperCase()}</span>
        <span className="ft-card-company"><strong>{role.company}</strong><small>via {ATS_LABEL[role.ats]}</small></span>
        <a className="ft-apply" href={role.url} target="_blank" rel="noopener noreferrer" aria-label={`View ${role.title} at ${role.company}`}>View<ArrowUpRight size={13}/></a>
      </div>
    </motion.li>
  );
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
  const isMobile = useMedia('(max-width:900px)');
  const [panel, setPanel] = useStoredFlag('atlas-ft-filters-shown', true);
  const [mobilePanel, setMobilePanel] = useState(false);
  const open = isMobile ? mobilePanel : panel;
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
  const applied = filters.families.length + Number(filters.remote) + Number(filters.hours !== DEFAULT_FILTERS.hours);
  const reset = () => setFilters(s => ({ ...DEFAULT_FILTERS, query: s.query }));

  return (
    <div className="ft-shell">
      <TopNav current="fulltime" theme={theme} onToggleTheme={toggleTheme} trailing={<span className="freshness-indicator"><span className="live-dot"/>{data ? `Updated ${ago(data.updatedAt)}` : 'Loading'}</span>} />
      <main className="main-content ft-main">
        <section className="ft-head">
          <div>
            <h1>Full-time roles, <em>fresh from company boards.</em></h1>
            <p>Entry and mid-level roles in the US or remote, from Ashby, Greenhouse and Lever.</p>
          </div>
          <dl className="ft-stats">
            <div><dt>In this window</dt><dd>{data ? inWindow.length.toLocaleString() : '—'}</dd></div>
            <div><dt>Remote</dt><dd>{data ? inWindow.filter(r => r.remote).length.toLocaleString() : '—'}</dd></div>
            <div><dt>Companies</dt><dd>{data ? new Set(inWindow.map(r => r.company)).size.toLocaleString() : '—'}</dd></div>
          </dl>
        </section>

        <div className={`ft-layout ${open ? '' : 'filters-hidden'}`}>
          <AnimatePresence initial={false} mode="popLayout">
            {open && (
              <motion.aside key="ft-filters" layout="position" className="ft-filters" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.16 } }} transition={SPRING}>
                <div className="filter-heading"><h2>Filters</h2>{applied > 0 && <button onClick={reset}>Reset</button>}<button className="filter-close icon-button" aria-label="Hide filters" onClick={() => isMobile ? setMobilePanel(false) : setPanel(false)}>{isMobile ? <X size={18}/> : <PanelLeftClose size={16}/>}</button></div>
                <fieldset className="ft-group"><legend>Posted</legend>
                  {WINDOWS.map(w => <label key={w.hours} className="ft-option"><input type="radio" name="ft-window" checked={filters.hours === w.hours} onChange={() => setFilters(s => ({ ...s, hours: w.hours }))}/>{w.label}</label>)}
                </fieldset>
                <fieldset className="ft-group"><legend>Role type</legend>
                  {FAMILIES.map(f => <label key={f} className="ft-option"><input type="checkbox" checked={filters.families.includes(f)} onChange={() => toggleFamily(f)}/>{f}<span>{counts[f]}</span></label>)}
                </fieldset>
                <fieldset className="ft-group"><legend>Work arrangement</legend>
                  <label className="ft-option"><input type="checkbox" checked={filters.remote} onChange={() => setFilters(s => ({ ...s, remote: !s.remote }))}/>Remote only</label>
                </fieldset>
              </motion.aside>
            )}
          </AnimatePresence>

          <motion.section layout="position" transition={SPRING} className="ft-results">
            <div className="ft-toolbar">
              <button className={`filters-toggle ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => isMobile ? setMobilePanel(v => !v) : setPanel(v => !v)}><SlidersHorizontal size={15}/>{open ? 'Hide filters' : 'Filters'}{applied > 0 && <span className="filters-count">{applied}</span>}</button>
              <label className="ft-search"><Search size={15}/><input value={filters.query} placeholder="Search title, company or location" aria-label="Search roles" onChange={e => setFilters(s => ({ ...s, query: e.target.value }))}/>{filters.query && <button aria-label="Clear the search" onClick={() => setFilters(s => ({ ...s, query: '' }))}><X size={14}/></button>}</label>
              <span className="ft-count">{data ? `${roles.length.toLocaleString()} roles` : '—'}</span>
            </div>

            {isLoading && <ul className="ft-grid" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <li key={i} className="ft-card ft-skeleton"><div className="ft-card-top"><span/><span/><span/></div><div className="ft-card-bottom"><span/></div></li>)}</ul>}
            {isError && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>The roles could not load</h3><p>The full-time snapshot did not answer. It is rebuilt every few hours, so trying again later usually works.</p></div>}
            {data && !roles.length && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>No matching roles in this window</h3><p>{inWindow.length ? 'Clearing a filter or the search will bring roles back.' : 'Nothing new was posted in this window. A longer window shows the roles from earlier in the week.'}</p>{filters.hours < 168 && <button type="button" onClick={() => setFilters(s => ({ ...s, hours: 168 }))}>Show the last 7 days</button>}</div>}
            {data && roles.length > 0 && <ul className="ft-grid">{roles.slice(0, shown).map((r, i) => <RoleCard key={r.id} role={r} index={i % PAGE}/>)}</ul>}
            {data && roles.length > shown && <button type="button" className="ft-more" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, roles.length - shown)} more of {(roles.length - shown).toLocaleString()} remaining</button>}
            <p className="feed-footnote">Each role links to its posting on the company's own board. Roles stay for seven days and the list refreshes every eight hours.</p>
          </motion.section>
        </div>
      </main>
    </div>
  );
}
