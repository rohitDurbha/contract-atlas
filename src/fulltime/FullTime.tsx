import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { BriefcaseBusiness, Search, SlidersHorizontal, Wifi, X } from 'lucide-react';
import { RoleCard, type RoleTag } from '../RoleCard';
import { useAuth } from '../auth';
import { LockedRoles } from '../LockedRoles';
import { McpPill } from '../McpPill';
import { ATS_LABEL, DEFAULT_FILTERS, FAMILIES, WINDOWS, ago, familyCounts, filterRoles, searchRoles, type Filters, type FullTimeRole, type FullTimeSnapshot } from './data';
import { NavSlot, SPRING, cardMotion, useMedia, useStoredFlag, useTitle } from '../shell';
import { fulltimeQuery } from '../prefetch';
import { PillSelect } from '../components/PillSelect';
import { GlassInput } from '../components/liquid-glass/glass-input';
import { GlassButton } from '../components/liquid-glass';
import './fulltime.css';

const PAGE = 48;
// Filters live in the address, so refreshing or sharing the link keeps them.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const hours = Number(p.get('hours'));
  const families = (p.get('type') ?? '').split(',').filter(f => (FAMILIES as readonly string[]).includes(f)) as Filters['families'];
  return { hours: WINDOWS.some(w => w.hours === hours) ? hours : DEFAULT_FILTERS.hours, families, remote: p.get('remote') === '1', query: p.get('q') ?? '' };
}

// Full-time roles use the same card as contract roles.
function FullTimeCard({ role, index }: { role: FullTimeRole; index: number }) {
  const tags: RoleTag[] = [{ label: role.family }];
  if (role.remote) tags.unshift({ label: 'Remote', remote: true, icon: <Wifi size={11} /> });
  tags.push({ label: 'Full-time' });
  return <RoleCard index={index} title={role.title} company={role.company} source={`via ${ATS_LABEL[role.ats]}`} subtitle={role.team} location={role.location} tags={tags} pay={role.pay} postedAt={role.postedAt} seenAt={role.firstSeenAt} href={role.url} />;
}

export default function FullTime() {
  const auth = useAuth();
  const { data, isLoading: loadingData, isError } = useQuery({ ...fulltimeQuery, enabled: auth.ready && !auth.locked });
  const isLoading = loadingData || !auth.ready;
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  useTitle('Full-time roles');
  const isMobile = useMedia('(max-width:900px)');
  const [panel, setPanel] = useStoredFlag('atlas-ft-filters-shown', true);
  const [mobilePanel, setMobilePanel] = useState(false);
  const open = isMobile ? mobilePanel : panel;
  // On a phone the search and filters fold into small pills so the roles come first.
  const isPhone = useMedia('(max-width:767px)');
  const [phoneSearch, setPhoneSearch] = useState(false);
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
  const { roles, partial } = useMemo(() => searchRoles(data?.roles ?? [], filters), [data, filters]);
  const counts = familyCounts(inWindow);
  const toggleFamily = (f: Filters['families'][number]) => setFilters(s => ({ ...s, families: s.families.includes(f) ? s.families.filter(x => x !== f) : [...s.families, f] }));
  const applied = filters.families.length + Number(filters.remote) + Number(filters.hours !== DEFAULT_FILTERS.hours);
  const reset = () => setFilters(s => ({ ...DEFAULT_FILTERS, query: s.query }));

  return (
    <div className="ft-shell">
      <NavSlot side="trailing"><span className="freshness-indicator"><span className="live-dot"/>{data ? `Updated ${ago(data.updatedAt)}` : 'Loading'}</span></NavSlot>
      <main className="main-content ft-main">
        <section className="ft-head">
          <div>
            <h1>Full-time roles from company boards</h1>
            <p>Entry and mid-level roles in the US or remote, from Ashby, Greenhouse and Lever.</p>
          </div>
          <dl className="ft-stats">
            <div><dt>In this window</dt><dd>{data ? inWindow.length.toLocaleString() : '—'}</dd></div>
            <div><dt>Remote</dt><dd>{data ? inWindow.filter(r => r.remote).length.toLocaleString() : '—'}</dd></div>
            <div><dt>Companies</dt><dd>{data ? new Set(inWindow.map(r => r.company)).size.toLocaleString() : '—'}</dd></div>
          </dl>
        </section>

        {isPhone && <div className="phone-tools" aria-label="Search and filters">
          <GlassButton size="sm" className="phone-pill" aria-label="Search" iconPosition="start" icon={<Search size={14}/>} aria-expanded={phoneSearch} onClick={() => setPhoneSearch(v => !v)}>{filters.query.trim() ? <span className="phone-pill-text">{filters.query.trim()}</span> : <span className="phone-label">Search</span>}</GlassButton>
          <PillSelect label="Posted within" hideLabel className="phone-select" value={String(filters.hours)} onChange={v => setFilters(s => ({ ...s, hours: Number(v) }))} options={WINDOWS.map(w => ({ value: String(w.hours), label: w.label.replace(/^Last (\w)/, (_, c: string) => c.toUpperCase()) }))} />
          <GlassButton size="sm" className="phone-pill" iconPosition="start" icon={<SlidersHorizontal size={14}/>} aria-expanded={open} onClick={() => setMobilePanel(v => !v)}>Filters{applied > 0 && <span className="filters-count">{applied}</span>}</GlassButton>
          <McpPill page="fulltime" />
        </div>}
        <AnimatePresence initial={false}>
          {isPhone && phoneSearch && (
            <motion.div key="ft-search" className="phone-panel" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
              <div className="phone-panel-inner">
                <GlassInput size="sm" className="w-full" autoFocus start={<Search size={14} strokeWidth={1.75} aria-hidden="true"/>} value={filters.query} placeholder="Search title, team, company or place" aria-label="Search roles" clearLabel="Clear the search" onValueChange={v => setFilters(s => ({ ...s, query: v }))} onKeyDown={e => { if (e.key === 'Enter') setPhoneSearch(false); }}/>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className={`ft-layout ${open ? '' : 'filters-hidden'}`}>
          <AnimatePresence initial={false} mode="popLayout">
            {open && (
              <motion.aside key="ft-filters" layout="position" className="ft-filters" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.16 } }} transition={SPRING}>
                <div className="filter-heading"><h2>Filters</h2>{applied > 0 && <button onClick={reset}>Reset</button>}</div>
                <section className="filter-section"><h3>Posted</h3>
                  <PillSelect label="Posted within" hideLabel className="pill-select-block" value={String(filters.hours)} onChange={v => setFilters(s => ({ ...s, hours: Number(v) }))} options={WINDOWS.map(w => ({ value: String(w.hours), label: w.label }))} />
                </section>
                <section className="filter-section"><h3>Role type and work</h3>
                  <div className="pill-options">
                    {FAMILIES.filter(f => counts[f] || filters.families.includes(f)).map(f => <button type="button" key={f} className={`pill-toggle ${filters.families.includes(f) ? 'on' : ''}`} aria-pressed={filters.families.includes(f)} onClick={() => toggleFamily(f)}>{f}<small>{counts[f]}</small></button>)}
                    <button type="button" className={`pill-toggle ${filters.remote ? 'on' : ''}`} aria-pressed={filters.remote} onClick={() => setFilters(s => ({ ...s, remote: !s.remote }))}>Remote only</button>
                  </div>
                </section>
              </motion.aside>
            )}
          </AnimatePresence>

          <motion.section layout="position" transition={SPRING} className="ft-results">
            {isPhone ? (data ? <p className="phone-count">{`${roles.length.toLocaleString()} ${roles.length === 1 ? 'role' : 'roles'}`}</p> : null) : <div className="ft-toolbar">
              <GlassButton size="sm" className="filters-toggle" iconPosition="start" icon={<SlidersHorizontal size={14}/>} aria-expanded={open} onClick={() => isMobile ? setMobilePanel(v => !v) : setPanel(v => !v)}>{open ? 'Hide filters' : 'Filters'}{applied > 0 && <span className="filters-count">{applied}</span>}</GlassButton>
              <GlassInput size="sm" className="ft-search-field w-full" start={<Search size={14} strokeWidth={1.75} aria-hidden="true"/>} value={filters.query} placeholder="Search title, team, company or place" aria-label="Search roles" clearLabel="Clear the search" onValueChange={v => setFilters(s => ({ ...s, query: v }))}/>
              <McpPill page="fulltime" />
              <span className="ft-count">{data ? `${roles.length.toLocaleString()} ${roles.length === 1 ? 'role' : 'roles'}` : '—'}</span>
            </div>}

            {auth.locked && <LockedRoles section="fulltime" noun="full-time roles from the last day" />}
            {!auth.locked && isLoading && <div className="job-grid" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <div key={i} className="skeleton-card" />)}</div>}
            {isError && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>The roles could not load</h3><p>The full-time snapshot did not answer. It is rebuilt every few hours, so trying again later usually works.</p></div>}
            {data && !roles.length && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>No matching roles in this window</h3><p>{inWindow.length ? 'Clearing a filter or the search will bring roles back.' : 'Nothing new was posted in this window. A longer window shows the roles from earlier in the week.'}</p>{filters.hours < 168 && <button type="button" onClick={() => setFilters(s => ({ ...s, hours: 168 }))}>Show the last 7 days</button>}</div>}
            {data && partial && roles.length > 0 && <p className="search-note">No role matches every word, so these are the roles that match the most of them.</p>}
            {data && roles.length > 0 && <div className="job-grid">{roles.slice(0, shown).map((r, i) => <FullTimeCard key={r.id} role={r} index={i % PAGE}/>)}</div>}
            {data && roles.length > shown && <button type="button" className="ft-more" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, roles.length - shown)} more of {(roles.length - shown).toLocaleString()} remaining</button>}
            <p className="feed-footnote">Each role links to its posting on the company's own board. Roles stay for seven days and the list refreshes every eight hours.</p>
          </motion.section>
        </div>
      </main>
    </div>
  );
}
