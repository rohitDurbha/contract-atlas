import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, Building2, Command, MapPin, Moon, Search, Sun, X } from 'lucide-react';
import {
  EMPTY_FILTERS, FAMILIES, SEGMENTS, family, filterJobs, fuzzy, inSegment, payLabel, relative,
  type Family, type Filters, type StartupCompany, type StartupJob, type StartupOverview,
} from './data';
import { useTheme, type Theme } from '../theme';
import './startup.css';

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`The StartupAtlas service answered with HTTP ${response.status}.`);
  return response.json() as Promise<T>;
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const TIER_ORDER = ['1-10', '11-25', '26-50', '51-100', '101-250', '250+'];

// Filters live in the address, so refreshing or sharing the link keeps the view.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const segment = SEGMENTS.find(s => s.id === p.get('group'))?.id ?? EMPTY_FILTERS.segment;
  const fam = (FAMILIES as readonly string[]).includes(p.get('team') ?? '') ? (p.get('team') as Family) : null;
  return { segment, company: p.get('company'), remote: p.get('remote') === '1', withPay: p.get('pay') === '1', family: fam, query: p.get('q') ?? '' };
}
function filtersToUrl(f: Filters) {
  const u = new URL(window.location.href);
  const set = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
  set('group', f.segment === EMPTY_FILTERS.segment ? null : f.segment);
  set('company', f.company);
  set('remote', f.remote ? '1' : null);
  set('pay', f.withPay ? '1' : null);
  set('team', f.family);
  set('q', f.query.trim() || null);
  history.replaceState(null, '', u);
}

function Topbar({ theme, toggleTheme, openPalette }: { theme: Theme; toggleTheme: () => void; openPalette: () => void }) {
  return (
    <header className="sa-top">
      <a className="sa-wordmark" href="/" aria-label="Job Atlas home">Job <em>Atlas</em></a>
      <nav className="sa-switch" aria-label="Atlas sections">
        <a href="/">Contract</a>
        <a href="/fulltime">Full-time</a>
        <a href="/startups" aria-current="page">Startups</a>
      </nav>
      <div className="sa-top-actions">
        <button className="sa-search-trigger" onClick={openPalette} aria-label="Search companies and roles">
          <Search size={15} strokeWidth={1.5} /><span>Search</span><kbd><Command size={11} strokeWidth={1.5} />K</kbd>
        </button>
        <button className="sa-icon" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
          {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
        </button>
      </div>
    </header>
  );
}

function Hero({ overview, hiring, loading }: { overview?: StartupOverview; hiring: number; loading: boolean }) {
  const month = new Date().toLocaleString('en-US', { month: 'short', year: 'numeric' }).toUpperCase();
  const remoteShare = overview && overview.roles ? Math.round((overview.remoteRoles / overview.roles) * 100) : 0;
  // Numbers stay blank until they arrive, so nothing reads as zero while loading.
  const value = (n: number, suffix = '') => (overview && !loading ? `${n.toLocaleString()}${suffix}` : '—');
  return (
    <section className="sa-hero">
      <div className="sa-hero-copy">
        <p className="sa-eyebrow">Startups · {month}</p>
        <h1>Open roles at the startups growing <em>fastest.</em></h1>
        <p className="sa-lede">
          {overview
            ? <>Read straight from each company’s public job board. {overview.updatedAt ? <>Checked {relative(overview.updatedAt)} ago.</> : <>The first check is still on its way.</>}</>
            : <>Reading each company’s public job board.</>}
        </p>
      </div>
      <dl className="sa-stats">
        <div><dt>Open roles</dt><dd className="sa-num">{value(overview?.roles ?? 0)}</dd></div>
        <div><dt>Companies hiring</dt><dd className="sa-num">{value(hiring)}{overview && !loading && <span className="sa-of">/{overview.companies}</span>}</dd></div>
        <div><dt>Remote friendly</dt><dd className="sa-num">{value(remoteShare, '%')}</dd></div>
      </dl>
    </section>
  );
}

function FilterBar({ filters, setFilters, count, families, loading }: { filters: Filters; setFilters: (f: Filters) => void; count: number; families: [Family, number][]; loading: boolean }) {
  const set = (patch: Partial<Filters>) => setFilters({ ...filters, ...patch });
  return (
    <div className="sa-filters" role="region" aria-label="Filters">
      <div className="sa-tabs" role="tablist" aria-label="Company group">
        {SEGMENTS.map(s => (
          <button key={s.id} role="tab" aria-selected={filters.segment === s.id} className={filters.segment === s.id ? 'on' : ''} onClick={() => set({ segment: s.id, company: null })}>{s.label}</button>
        ))}
      </div>
      <div className="sa-filter-row">
        <label className="sa-inline-search">
          <Search size={15} strokeWidth={1.5} aria-hidden="true" />
          <input value={filters.query} onChange={e => set({ query: e.target.value })} placeholder="Filter by title, team, place or company" aria-label="Filter roles" />
          {filters.query && <button onClick={() => set({ query: '' })} aria-label="Clear the text filter"><X size={14} strokeWidth={1.5} /></button>}
        </label>
        <div className="sa-chips">
          <button className={filters.remote ? 'sa-chip on' : 'sa-chip'} aria-pressed={filters.remote} onClick={() => set({ remote: !filters.remote })}>Remote</button>
          <button className={filters.withPay ? 'sa-chip on' : 'sa-chip'} aria-pressed={filters.withPay} onClick={() => set({ withPay: !filters.withPay })}>Pay listed</button>
          <label className={filters.family ? 'sa-chip sa-select on' : 'sa-chip sa-select'}>
            <span className="sr-only">Role family</span>
            <select value={filters.family ?? ''} onChange={e => set({ family: (e.target.value || null) as Family | null })}>
              <option value="">Any team</option>
              {families.map(([f, n]) => <option key={f} value={f}>{f} ({n})</option>)}
            </select>
          </label>
        </div>
        <p className="sa-count sa-num" aria-live="polite">{loading ? '—' : `${count.toLocaleString()} ${count === 1 ? 'role' : 'roles'}`}</p>
      </div>
    </div>
  );
}

function Directory({ companies, selected, onSelect, segment, loading }: { companies: StartupCompany[]; selected: string | null; onSelect: (id: string | null) => void; segment: Filters['segment']; loading: boolean }) {
  const visible = companies.filter(c => inSegment(c, segment));
  const groups = segment === 'fastest'
    ? [['Fastest 32', [...visible].sort((a, b) => a.fastestRank! - b.fastestRank!)] as const]
    : [...TIER_ORDER.map(t => [`${t} people`, visible.filter(c => c.tier === t).sort((a, b) => b.roleCount - a.roleCount || a.name.localeCompare(b.name))] as const),
       ['Fastest 32 only', visible.filter(c => !c.tier).sort((a, b) => b.roleCount - a.roleCount)] as const].filter(([, list]) => list.length);
  return (
    <aside className="sa-directory" aria-label="Companies">
      <div className="sa-dir-head">
        <span className="sa-label">Companies{loading ? '' : ` · ${visible.length}`}</span>
        {selected && <button className="sa-link" onClick={() => onSelect(null)}>Show all</button>}
      </div>
      <div className="sa-dir-scroll">
        {loading && <ul className="sa-dir-skeleton" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <li key={i}><span /><span /></li>)}</ul>}
        {groups.map(([label, list]) => (
          <section key={label}>
            <h3 className="sa-label">{label}<span className="sa-num">{list.length}</span></h3>
            <ul>
              {list.map(c => (
                <li key={c.id}>
                  <button className={selected === c.id ? 'sa-co on' : 'sa-co'} aria-pressed={selected === c.id} onClick={() => onSelect(selected === c.id ? null : c.id)}>
                    <span className="sa-co-name">{c.fastestRank && segment !== 'fastest' && <span className="sa-co-rank sa-num">#{c.fastestRank}</span>}{c.name}</span>
                    <span className="sa-co-focus">{c.focus}</span>
                    <span className={c.roleCount ? 'sa-co-count sa-num' : 'sa-co-count sa-num muted'}>{c.roleCount || (c.status === 'pending' ? '…' : '0')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  );
}

function CompanyChips({ companies, selected, onSelect, segment }: { companies: StartupCompany[]; selected: string | null; onSelect: (id: string | null) => void; segment: Filters['segment'] }) {
  const list = companies.filter(c => inSegment(c, segment) && c.roleCount > 0).sort((a, b) => b.roleCount - a.roleCount);
  return (
    <div className="sa-co-chips" aria-label="Companies">
      <button className={!selected ? 'sa-chip on' : 'sa-chip'} onClick={() => onSelect(null)}>All</button>
      {list.map(c => <button key={c.id} className={selected === c.id ? 'sa-chip on' : 'sa-chip'} onClick={() => onSelect(c.id)}>{c.name}<span className="sa-num">{c.roleCount}</span></button>)}
    </div>
  );
}

function CompanyCard({ company, onClear }: { company: StartupCompany; onClear: () => void }) {
  return (
    <div className="sa-company-card">
      <div>
        <p className="sa-label sa-company-kicker">{company.fastestRank ? `#${company.fastestRank} fastest growing` : ''}{company.fastestRank && company.tier ? ' · ' : ''}{company.tier ? `${company.tier} people` : ''}</p>
        <h2>{company.name}</h2>
        <p>{company.breakoutFocus ?? company.focus}</p>
        <p className="sa-company-meta"><MapPin size={12} strokeWidth={1.5} />{company.location}{company.ats ? ` · via ${company.ats}` : ''}</p>
        {company.roleCount === 0 && company.message && <p className="sa-company-note">{company.message}</p>}
      </div>
      <div className="sa-company-actions">
        {(company.boardUrl || company.careersUrl) && <a className="sa-button" href={company.boardUrl ?? company.careersUrl!} target="_blank" rel="noreferrer">{company.boardUrl ? 'Job board' : 'Careers page'}<ArrowUpRight size={14} strokeWidth={1.5} /></a>}
        <button className="sa-link" onClick={onClear}><ArrowLeft size={14} strokeWidth={1.5} />All companies</button>
      </div>
    </div>
  );
}

function JobRow({ job, company, showCompany }: { job: StartupJob; company?: StartupCompany; showCompany: boolean }) {
  return (
    <li>
      <a className="sa-row" href={job.url} target="_blank" rel="noreferrer">
        <span className="sa-row-title">
          <strong>{job.title}</strong>
          <span>{showCompany && company ? <>{company.name}{job.team ? ' · ' : ''}</> : null}{job.team}</span>
        </span>
        <span className="sa-row-place">{job.remote && <span className="sa-pill">Remote</span>}<span className="sa-row-loc">{job.location}</span></span>
        <span className="sa-row-type">{job.employmentType ?? '—'}</span>
        <span className="sa-row-pay sa-num">{payLabel(job)}</span>
        <span className="sa-row-age sa-num" title={job.postedAt ? new Date(job.postedAt).toLocaleDateString() : 'Posting date not listed'}>{relative(job.postedAt ?? job.firstSeenAt)}</span>
        <span className="sa-row-go" aria-hidden="true"><ArrowUpRight size={16} strokeWidth={1.5} /></span>
        <span className="sr-only">(opens the application page)</span>
      </a>
    </li>
  );
}

function JobList({ jobs, companies, selected, onSelect }: { jobs: StartupJob[]; companies: Map<string, StartupCompany>; selected: string | null; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(30);
  useEffect(() => setLimit(30), [jobs]);
  if (selected) {
    return <ul className="sa-rows">{jobs.map(j => <JobRow key={j.id} job={j} company={companies.get(j.companyId)} showCompany={false} />)}</ul>;
  }
  const groups = new Map<string, StartupJob[]>();
  for (const j of jobs) groups.set(j.companyId, [...(groups.get(j.companyId) ?? []), j]);
  const ordered = [...groups.entries()];
  return (
    <div className="sa-groups">
      {ordered.slice(0, limit).map(([id, list]) => {
        const c = companies.get(id);
        const expanded = open.has(id);
        const shown = expanded ? list : list.slice(0, 3);
        return (
          <section key={id} className="sa-group">
            <header>
              <button className="sa-group-name" onClick={() => onSelect(id)}>{c?.name ?? id}<span className="sa-num">{list.length}</span></button>
              <span className="sa-group-focus">{c?.focus}</span>
            </header>
            <ul className="sa-rows">{shown.map(j => <JobRow key={j.id} job={j} company={c} showCompany={false} />)}</ul>
            {list.length > 3 && (
              <button className="sa-more" onClick={() => setOpen(prev => { const next = new Set(prev); if (expanded) next.delete(id); else next.add(id); return next; })}>
                {expanded ? 'Show fewer' : `+${list.length - 3} more ${list.length - 3 === 1 ? 'role' : 'roles'}`}
              </button>
            )}
          </section>
        );
      })}
      {ordered.length > limit && <button className="sa-button sa-load" onClick={() => setLimit(limit + 30)}>Show {Math.min(30, ordered.length - limit)} more companies</button>}
    </div>
  );
}

// Matches the grouped list it stands in for, so nothing jumps when roles arrive.
function Skeleton() {
  return (
    <div className="sa-groups sa-skeleton" aria-label="Loading roles">
      {Array.from({ length: 3 }, (_, g) => (
        <section key={g} className="sa-group">
          <header><span className="sa-skel-name" /></header>
          <ul className="sa-rows">{Array.from({ length: 3 }, (_, i) => <li key={i}><div className="sa-row"><span /><span /><span /></div></li>)}</ul>
        </section>
      ))}
    </div>
  );
}

function Empty({ filters, clear, clearLast }: { filters: Filters; clear: () => void; clearLast: () => void }) {
  const active = [filters.query && `“${filters.query}”`, filters.remote && 'Remote', filters.withPay && 'Pay listed', filters.family, filters.segment !== 'all' && SEGMENTS.find(s => s.id === filters.segment)?.label].filter(Boolean);
  return (
    <div className="sa-empty">
      <p>No roles match {active.length ? active.join(' + ') : 'this view'}.</p>
      <div>
        {active.length > 1 && <button className="sa-button" onClick={clearLast}>Remove the last filter</button>}
        <button className="sa-link" onClick={clear}>Clear every filter</button>
      </div>
    </div>
  );
}

interface PaletteItem { kind: 'company' | 'role'; id: string; label: string; sub: string; score: number; href?: string }

function Palette({ open, onClose, companies, jobs, onPickCompany }: { open: boolean; onClose: () => void; companies: StartupCompany[]; jobs: StartupJob[]; onPickCompany: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const byId = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) { d.showModal?.(); setQuery(''); setActive(0); setTimeout(() => input.current?.focus(), 0); }
    if (!open && d.open) d.close();
  }, [open]);
  const results = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    if (!q) return companies.filter(c => c.fastestRank).sort((a, b) => a.fastestRank! - b.fastestRank!).slice(0, 6).map(c => ({ kind: 'company', id: c.id, label: c.name, sub: c.focus, score: 0 }));
    const cs = companies.map(c => ({ kind: 'company' as const, id: c.id, label: c.name, sub: c.focus, score: fuzzy(c.name, q) * 1.5 })).filter(r => r.score > 0);
    const rs = jobs.map(j => {
      const c = byId.get(j.companyId);
      return { kind: 'role' as const, id: j.id, label: j.title, sub: `${c?.name ?? ''} · ${j.location}`, href: j.url, score: Math.max(fuzzy(j.title, q), fuzzy(`${j.title} ${c?.name ?? ''}`, q) - 2) };
    }).filter(r => r.score >= q.replace(/\s+/g, '').length * 2.5);
    return [...cs.sort((a, b) => b.score - a.score).slice(0, 4), ...rs.sort((a, b) => b.score - a.score).slice(0, 8)];
  }, [query, companies, jobs, byId]);
  const choose = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.kind === 'company') { onPickCompany(item.id); onClose(); }
    else if (item.href) { window.open(item.href, '_blank', 'noopener'); onClose(); }
  };
  return (
    <dialog ref={dialog} className="sa-palette" onClose={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }} aria-label="Search startups">
      <div className="sa-palette-box">
        <label className="sa-palette-input">
          <Search size={17} strokeWidth={1.5} aria-hidden="true" />
          <input ref={input} value={query} placeholder="Jump to a company or role" aria-label="Search companies and roles" role="combobox" aria-expanded="true" aria-controls="sa-palette-list" aria-activedescendant={results[active] ? `sa-opt-${active}` : undefined}
            onChange={e => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
              if (e.key === 'Enter') { e.preventDefault(); choose(results[active]); }
            }} />
          <kbd>esc</kbd>
        </label>
        <ul id="sa-palette-list" role="listbox">
          {!query.trim() && <li className="sa-palette-label sa-label" role="presentation">Fastest growing</li>}
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.id}`} id={`sa-opt-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => choose(r)}>
              <span className="sa-palette-kind" aria-hidden="true">{r.kind === 'company' ? <Building2 size={14} strokeWidth={1.5} /> : <ArrowUpRight size={14} strokeWidth={1.5} />}</span>
              <span className="sa-palette-text"><strong>{r.label}</strong><span>{r.sub}</span></span>
            </li>
          ))}
          {query.trim() && !results.length && <li className="sa-palette-none" role="presentation">Nothing matches “{query}”.</li>}
        </ul>
      </div>
    </dialog>
  );
}

export default function StartupAtlas() {
  const [theme, toggleTheme] = useTheme();
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  useEffect(() => filtersToUrl(filters), [filters]);
  const [history, setHistory] = useState<Filters[]>([]);
  const [palette, setPalette] = useState(false);
  const listTop = useRef<HTMLDivElement>(null);

  const overview = useQuery({ queryKey: ['startups', 'overview'], queryFn: () => get<StartupOverview>('/api/startups/overview') });
  const companiesQuery = useQuery({ queryKey: ['startups', 'companies'], queryFn: () => get<StartupCompany[]>('/api/startups/companies') });
  const jobsQuery = useQuery({ queryKey: ['startups', 'jobs'], queryFn: () => get<StartupJob[]>('/api/startups/jobs') });

  const companies = companiesQuery.data ?? [];
  const jobs = jobsQuery.data ?? [];
  const byId = useMemo(() => new Map(companies.map(c => [c.id, c])), [companies]);
  const filtered = useMemo(() => filterJobs(jobs, byId, filters), [jobs, byId, filters]);
  const families = useMemo(() => {
    const counts = new Map<Family, number>();
    for (const j of filterJobs(jobs, byId, { ...filters, family: null })) counts.set(family(j), (counts.get(family(j)) ?? 0) + 1);
    return FAMILIES.filter(f => counts.get(f)).map(f => [f, counts.get(f)!] as [Family, number]);
  }, [jobs, byId, filters]);
  const hiring = companies.filter(c => c.roleCount > 0).length;
  const selected = filters.company ? byId.get(filters.company) : undefined;

  const update = (next: Filters) => { setHistory(h => [...h.slice(-20), filters]); setFilters(next); };
  const pickCompany = (id: string | null) => {
    update({ ...filters, company: id, segment: id && !inSegment(byId.get(id)!, filters.segment) ? 'all' : filters.segment });
    if (id) requestAnimationFrame(() => listTop.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));
  };

  useEffect(() => {
    document.title = 'Startups · Job Atlas';
    const meta = document.querySelector('meta[name="theme-color"]');
    const previous = meta?.getAttribute('content');
    meta?.setAttribute('content', theme === 'dark' ? '#0a0a0a' : '#fafafa');
    return () => { if (previous) meta?.setAttribute('content', previous); };
  }, [theme]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /input|textarea|select/i.test(e.target.tagName);
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loading = companiesQuery.isLoading || jobsQuery.isLoading;
  const error = companiesQuery.error || jobsQuery.error;
  let body: ReactNode;
  if (error) body = <div className="sa-error"><p className="sa-mono">{(error as Error).message}</p><button className="sa-button" onClick={() => { companiesQuery.refetch(); jobsQuery.refetch(); }}>Retry</button></div>;
  else if (loading) body = <Skeleton />;
  else if (!jobs.length) body = <div className="sa-empty"><p>No startup roles have been collected yet. The next refresh reads every company's public job board, so check back within two hours.</p></div>;
  else if (!filtered.length) body = <Empty filters={filters} clear={() => update(EMPTY_FILTERS)} clearLast={() => { const prev = history[history.length - 1]; if (prev) { setHistory(h => h.slice(0, -1)); setFilters(prev); } }} />;
  else body = <JobList jobs={filtered} companies={byId} selected={filters.company} onSelect={id => pickCompany(id)} />;

  return (
    <div className="sa-root" data-theme={theme}>
      <a className="sa-skip" href="#sa-roles">Skip to roles</a>
      <Topbar theme={theme} toggleTheme={toggleTheme} openPalette={() => setPalette(true)} />
      <main>
        <Hero overview={overview.data} hiring={hiring} loading={loading} />
        <div ref={listTop} className="sa-anchor" />
        <FilterBar filters={filters} setFilters={update} count={filtered.length} families={families} loading={loading} />
        <CompanyChips companies={companies} selected={filters.company} onSelect={pickCompany} segment={filters.segment} />
        <div className="sa-body">
          <Directory companies={companies} selected={filters.company} onSelect={pickCompany} segment={filters.segment} loading={loading} />
          <div className="sa-results" id="sa-roles">
            {selected && <CompanyCard company={selected} onClear={() => pickCompany(null)} />}
            {!selected || filtered.length ? body : <div className="sa-empty"><p>{selected.roleCount ? 'None of this company’s roles match the current filters.' : 'This company has no open roles on a public board right now.'}</p></div>}
          </div>
        </div>
      </main>
      <footer className="sa-footer">
        <p>Roles come from each company’s public job board and link straight to the original posting. Job Atlas never edits a listing.</p>
        <p>Company list from the Breakout List and the 32 fastest-growing startups of the past 30 days{overview.data?.updatedAt ? ` · checked ${new Date(overview.data.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</p>
      </footer>
      <Palette open={palette} onClose={() => setPalette(false)} companies={companies} jobs={jobs} onPickCompany={id => pickCompany(id)} />
    </div>
  );
}
