import { SignInGate } from '../SignInGate';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { BriefcaseBusiness, LayoutGrid, List, MessageSquareText, Search, Wifi } from 'lucide-react';
import { RoleCard, type RoleTag } from '../RoleCard';
import { useAuth } from '../auth';
import { LockedRoles } from '../LockedRoles';
import { McpPill } from '../McpPill';
import { ATS_LABEL, CHIP_FAMILIES, DEFAULT_FILTERS, FAMILIES, WINDOWS, ago, filterRoles, searchRoles, sortRoles, type Filters, type FullTimeRole, type RoleFamily, type Sort } from './data';
import { NavSlot, SPRING, useMedia, useStoredFlag, useTitle } from '../shell';
import { fulltimeQuery } from '../prefetch';
import { PillSelect } from '../components/PillSelect';
import { GlassTabs } from '../components/liquid-glass';
import { ActiveFilters, CategoryChips, CompanyFilter, FilterSection, ModeTabs, PhoneTools, ResultsToolbar, SearchBar, SearchStatusLine, companyOptions } from '../FeedControls';
import { DESCRIBE_MAX_CHARS, SEARCH_PLACEHOLDER, matchLabel, searchStatus } from '../searchMode';
import { rankDescribed, useDescribed } from '../described';
import './fulltime.css';

const PAGE = 48;
// Filters live in the address, so refreshing or sharing the link keeps them.
function filtersFromUrl(): Filters {
  const p = new URLSearchParams(window.location.search);
  const hours = Number(p.get('hours'));
  const family = (p.get('type') ?? '').split(',').find(f => (FAMILIES as readonly string[]).includes(f)) as RoleFamily | undefined;
  return {
    hours: WINDOWS.some(w => w.hours === hours) ? hours : DEFAULT_FILTERS.hours,
    families: family ? [family] : [],
    remote: p.get('remote') === '1',
    withPay: p.get('pay') === '1',
    query: p.get('q') ?? '',
    place: p.get('location') ?? '',
    companies: p.getAll('company'),
  };
}

// Full-time roles use the same card as contract roles.
function FullTimeCard({ role, index, similarity }: { role: FullTimeRole; index: number; similarity?: number }) {
  const tags: RoleTag[] = [{ label: role.family }];
  if (role.remote) tags.unshift({ label: 'Remote', remote: true, icon: <Wifi size={11} /> });
  tags.push({ label: 'Full-time' });
  const match = matchLabel(similarity);
  if (match) tags.push({ label: match, className: 'match', title: `Similarity ${similarity}` });
  return <RoleCard index={index} title={role.title} company={role.company} source={`via ${ATS_LABEL[role.ats]}`} subtitle={role.team} location={role.location} tags={tags} pay={role.pay} postedAt={role.postedAt} seenAt={role.firstSeenAt} href={role.url} />;
}

export default function FullTime() {
  const auth = useAuth();
  const { data, isLoading: loadingData, isError } = useQuery({ ...fulltimeQuery, enabled: auth.ready && !auth.locked });
  const isLoading = loadingData || !auth.ready;
  const [filters, setFilters] = useState<Filters>(filtersFromUrl);
  const set = (patch: Partial<Filters>) => setFilters(s => ({ ...s, ...patch }));
  useTitle('Full-time roles');
  const isMobile = useMedia('(max-width:900px)');
  // On a phone the search, category and filters fold into small pills so the roles come first.
  const isPhone = useMedia('(max-width:767px)');
  // The filters panel shows or hides on every feed at once, and on a phone or
  // tablet it opens over the roles only when asked for.
  const [filtersShown, setFiltersShown] = useStoredFlag('atlas-filters-shown', true);
  const [filterOpen, setFilterOpen] = useState(false);
  const [phoneSearch, setPhoneSearch] = useState(false);
  const [sort, setSort] = useState<Sort>('best');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [shown, setShown] = useState(PAGE);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setShown(PAGE);
    const u = new URL(window.location.href);
    const put = (k: string, v: string | null) => (v ? u.searchParams.set(k, v) : u.searchParams.delete(k));
    put('q', filters.query.trim() || null);
    put('location', filters.place.trim() || null);
    put('hours', filters.hours === DEFAULT_FILTERS.hours ? null : String(filters.hours));
    put('type', filters.families.join(',') || null);
    put('remote', filters.remote ? '1' : null);
    put('pay', filters.withPay ? '1' : null);
    u.searchParams.delete('company');
    filters.companies.forEach(c => u.searchParams.append('company', c));
    history.replaceState(null, '', u);
  }, [filters]);
  useEffect(() => { setShown(PAGE); }, [sort]);
  useEffect(() => { if (phoneSearch) { const t = window.setTimeout(() => searchRef.current?.focus(), 80); return () => window.clearTimeout(t); } }, [phoneSearch]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) { e.preventDefault(); if (isPhone) setPhoneSearch(true); else searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPhone]);

  // Keywords filter as you type; a description is ranked by meaning when submitted.
  const { mode, setMode, described, run: describe, clear: clearDescribed } = useDescribed('fulltime');
  const [draft, setDraft] = useState('');
  const semantic = described?.answer?.mode === 'semantic';
  const all = data?.roles ?? [];
  const inWindow = useMemo(() => filterRoles(all, { ...DEFAULT_FILTERS, hours: filters.hours }), [all, filters.hours]);
  const searched = useMemo(() => searchRoles(all, described ? { ...filters, query: described.answer?.mode === 'keyword' ? described.text : '' } : filters), [all, filters, described]);
  const searching = !!filters.query.trim() || described?.answer?.mode === 'keyword';
  const sortBy: Sort = sort === 'best' && !searching ? 'newest' : sort;
  const ranked = useMemo(() => rankDescribed(searched.roles, semantic ? described!.answer : null), [searched.roles, semantic, described]);
  const roles = useMemo(() => (semantic ? ranked.roles : sortRoles(searched.roles, sortBy)), [semantic, ranked.roles, searched.roles, sortBy]);
  const status = described ? (described.loading ? { tone: 'semantic' as const, text: 'Ranking roles by how closely they match your description…' } : searchStatus('describe', described.text, described.answer?.mode === 'semantic' ? ranked.search : { mode: 'keyword', fallback: described.answer?.mode === 'keyword' ? described.answer.fallback : undefined, partial: searched.partial })) : null;
  // Company counts follow every filter except the company pick itself.
  const companies = useMemo(() => {
    const list = companyOptions(searchRoles(all, { ...filters, companies: [] }).roles, r => r.company);
    return [...filters.companies.filter(c => !list.some(o => o.name === c)).map(name => ({ name, count: 0 })), ...list];
  }, [all, filters]);
  const category = filters.families[0] ?? '';
  const windowLabel = WINDOWS.find(w => w.hours === filters.hours)?.label ?? '';
  // The Filters button counts only what is set inside the filters panel; the search and category show for themselves.
  const applied = filters.companies.length + Number(filters.remote) + Number(filters.withPay) + Number(filters.hours !== DEFAULT_FILTERS.hours);
  const clear = () => { setFilters({ ...DEFAULT_FILTERS }); clearDescribed(); setDraft(''); };
  const resetPanel = () => set({ remote: false, withPay: false, hours: DEFAULT_FILTERS.hours, companies: [] });
  const open = isMobile ? filterOpen : filtersShown;
  const sortOptions = [...(semantic ? [{ value: 'closest', label: 'Closest match' }] : searching ? [{ value: 'best', label: 'Best match' }] : []), { value: 'newest', label: 'Newest posted' }, { value: 'company', label: 'Company name' }];
  const sortPicker = (block: boolean) => <PillSelect label="Sort by" hideLabel={block} className={block ? 'pill-select-block' : 'sort-pill'} disabled={semantic} value={semantic ? 'closest' : sortBy} onChange={v => setSort(v as Sort)} options={sortOptions} />;
  const submit = () => {
    if (isPhone) setPhoneSearch(false);
    if (mode === 'describe') { set({ query: '' }); void describe(draft); }
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const countText = data ? roles.length.toLocaleString() : '…';

  return (
    <div className="ft-shell">
      <NavSlot side="trailing"><span className="freshness-indicator"><span className="live-dot"/>{data ? `Updated ${ago(data.updatedAt)}` : 'Loading'}</span></NavSlot>
      <main className="main-content ft-main">
        <SignInGate>
        <section className="ft-head">
          <div>
            <h1>Full-time roles from company boards</h1>
            <p>Entry and mid-level roles in the US or remote, from Ashby, Greenhouse, Lever, Rippling and Workday.</p>
          </div>
          <dl className="ft-stats">
            <div><dt>In this window</dt><dd>{data ? inWindow.length.toLocaleString() : '—'}</dd></div>
            <div><dt>Remote</dt><dd>{data ? inWindow.filter(r => r.remote).length.toLocaleString() : '—'}</dd></div>
            <div><dt>Companies</dt><dd>{data ? new Set(inWindow.map(r => r.company)).size.toLocaleString() : '—'}</dd></div>
          </dl>
        </section>

        {isPhone && <PhoneTools page="fulltime" query={described?.text || filters.query} place={filters.place} searchOpen={phoneSearch} onToggleSearch={() => setPhoneSearch(v => !v)} category={category} onCategory={v => set({ families: v ? [v as RoleFamily] : [] })} categories={FAMILIES} filtersOpen={filterOpen} onToggleFilters={() => setFilterOpen(v => !v)} applied={applied} />}
        <AnimatePresence initial={false}>
          {(!isPhone || phoneSearch) && (
            <motion.div key="search" className={isPhone ? 'phone-panel' : 'search-block'} initial={isPhone ? { opacity: 0, height: 0 } : false} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}>
              <ModeTabs value={mode} onChange={m => { setMode(m); if (m === 'describe' && !draft) setDraft(filters.query); }} />
              <SearchBar inputRef={searchRef} keyword={mode === 'describe' ? draft : filters.query} onKeyword={v => { if (mode === 'describe') setDraft(v); else { set({ query: v }); if (described) clearDescribed(); } }} place={filters.place} onPlace={v => set({ place: v })} onSubmit={submit} icon={mode === 'describe' ? <MessageSquareText size={18} /> : <Search size={18} />} maxLength={mode === 'describe' ? DESCRIBE_MAX_CHARS : undefined} placeholder={SEARCH_PLACEHOLDER[mode]} keywordLabel={mode === 'describe' ? 'Describe the role you want' : 'Search job title, skill, or company'} />
              {!isPhone && <CategoryChips value={category} onChange={v => set({ families: v ? [v as RoleFamily] : [] })} chips={CHIP_FAMILIES} more={FAMILIES.filter(f => !CHIP_FAMILIES.includes(f))} />}
            </motion.div>
          )}
        </AnimatePresence>

        <div className={`feed-layout ${open || isMobile ? '' : 'filters-hidden'}`}>
          <AnimatePresence initial={false} mode="popLayout">
            {(filtersShown || isMobile) && (
              <motion.aside key="filters" layout="position" className={`filters ${filterOpen ? 'filters-open' : ''}`} initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24, transition: { duration: 0.16 } }} transition={SPRING}>
                <div className="filter-heading"><h2>Filters{applied > 0 && <span>{applied}</span>}</h2><button type="button" onClick={resetPanel}>Reset</button></div>
                {isPhone && <FilterSection title="Sort by">{sortPicker(true)}</FilterSection>}
                <FilterSection title="Work and pay">
                  <div className="pill-options">
                    <button type="button" className={`pill-toggle ${filters.remote ? 'on' : ''}`} aria-pressed={filters.remote} onClick={() => set({ remote: !filters.remote })}>Remote</button>
                    <button type="button" className={`pill-toggle ${filters.withPay ? 'on' : ''}`} aria-pressed={filters.withPay} onClick={() => set({ withPay: !filters.withPay })}>Pay listed</button>
                  </div>
                </FilterSection>
                <FilterSection title="When">
                  <PillSelect label="Posted within" hideLabel className="pill-select-block" value={String(filters.hours)} onChange={v => set({ hours: Number(v) })} options={WINDOWS.map(w => ({ value: String(w.hours), label: w.label }))} />
                </FilterSection>
                <FilterSection title="Company">
                  <CompanyFilter options={companies} selected={filters.companies} onToggle={name => set({ companies: filters.companies.includes(name) ? filters.companies.filter(c => c !== name) : [...filters.companies, name] })} />
                </FilterSection>
              </motion.aside>
            )}
          </AnimatePresence>

          <motion.section layout="position" transition={SPRING} className="results">
            <ResultsToolbar open={open} onToggle={() => isMobile ? setFilterOpen(v => !v) : setFiltersShown(v => !v)} applied={applied} title="Open roles" count={countText}>
              <McpPill page="fulltime" />
              {sortPicker(false)}
              <GlassTabs<'grid' | 'list'> size="sm" aria-label="Layout" value={layout} onValueChange={setLayout} options={[{ value: 'grid', label: '', icon: <LayoutGrid size={14} />, 'aria-label': 'Grid view' }, { value: 'list', label: '', icon: <List size={15} />, 'aria-label': 'List view' }]} />
            </ResultsToolbar>
            <ActiveFilters onClearAll={clear} items={[
              ...(described ? [{ key: 'described', label: described.text, clear: () => { clearDescribed(); setDraft(''); } }] : []),
              ...(filters.query.trim() ? [{ key: 'q', label: filters.query.trim(), clear: () => set({ query: '' }) }] : []),
              ...(filters.place.trim() ? [{ key: 'place', label: filters.place.trim(), clear: () => set({ place: '' }) }] : []),
              ...filters.families.map(f => ({ key: `f-${f}`, label: f, clear: () => set({ families: [] }) })),
              ...(filters.remote ? [{ key: 'remote', label: 'Remote', clear: () => set({ remote: false }) }] : []),
              ...(filters.withPay ? [{ key: 'pay', label: 'Pay listed', clear: () => set({ withPay: false }) }] : []),
              ...(filters.hours !== DEFAULT_FILTERS.hours ? [{ key: 'hours', label: windowLabel, clear: () => set({ hours: DEFAULT_FILTERS.hours }) }] : []),
              ...filters.companies.map(c => ({ key: `c-${c}`, label: c, clear: () => set({ companies: filters.companies.filter(x => x !== c) }) })),
            ]} />

            {auth.locked && <LockedRoles section="fulltime" noun="full-time roles from the last day" />}
            {!auth.locked && isLoading && <div className="job-grid" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <div key={i} className="skeleton-card" />)}</div>}
            {isError && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>The roles could not load</h3><p>The full-time snapshot did not answer. It is rebuilt every few hours, so trying again later usually works.</p></div>}
            {data && !roles.length && <div className="empty"><span><BriefcaseBusiness size={26}/></span><h3>No matching roles in this window</h3><p>{inWindow.length ? 'Clearing a filter or the search will bring roles back.' : 'Nothing new was posted in this window. A longer window shows the roles from earlier in the week.'}</p>{filters.hours < 168 && <button type="button" onClick={() => set({ hours: 168 })}>Show the last 7 days</button>}</div>}
            <SearchStatusLine status={status} />
            {data && !described && searched.partial && roles.length > 0 && <p className="search-note">No role matches every word, so these are the roles that match the most of them.</p>}
            {data && roles.length > 0 && <div className={`job-grid ${layout === 'list' ? 'list-view' : ''}`}>{roles.slice(0, shown).map((r, i) => <FullTimeCard key={r.id} role={r} index={i % PAGE} similarity={ranked.similarity.get(r.id)}/>)}</div>}
            {data && roles.length > shown && <button type="button" className="ft-more" onClick={() => setShown(n => n + PAGE)}>Show {Math.min(PAGE, roles.length - shown)} more of {(roles.length - shown).toLocaleString()} remaining</button>}
            <p className="feed-footnote">Each role links to its posting on the company's own board. Roles stay for seven days and the list refreshes every eight hours.</p>
          </motion.section>
        </div>
        </SignInGate>
      </main>
    </div>
  );
}
