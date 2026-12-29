// The search card, category chips, filters panel parts and results toolbar
// that every feed shares, so Contract, Full-time and Startups look and behave
// the same and differ only in the filters each one offers.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { motion } from 'motion/react';
import { CircleHelp, MapPin, MessageSquareText, Search, SlidersHorizontal, X } from 'lucide-react';
import { GlassButton, GlassTabs } from './components/liquid-glass';
import type { SearchMode, SearchStatus } from './searchMode';
import { PillSelect } from './components/PillSelect';
import { McpPill } from './McpPill';
import { SPRING } from './shell';

export function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return <div className="filter-section"><h3>{title}</h3>{children}</div>;
}

export function CheckFilter({ label, checked, onChange, count }: { label: string; checked: boolean; onChange: () => void; count?: number }) {
  return <label className="check-filter"><input type="checkbox" checked={checked} onChange={onChange} /><span>{label}</span>{count !== undefined && <small>{count}</small>}</label>;
}

// A short company list with a search field, so the panel stays compact.
export function CompanyFilter({ options, selected, onToggle }: { options: { name: string; count: number }[]; selected: string[]; onToggle: (name: string) => void }) {
  const [q, setQ] = useState('');
  const shown = options.filter(c => selected.includes(c.name) || !q || c.name.toLowerCase().includes(q.toLowerCase()));
  if (!options.length) return <small>No connected listings yet.</small>;
  return <>
    <input className="filter-find" value={q} onChange={e => setQ(e.target.value)} placeholder={options.length === 1 ? 'Find a company' : `Find among ${options.length} companies`} aria-label="Find a company" />
    <div className="filter-options company-options">{shown.map(c => <CheckFilter key={c.name} label={c.name} count={c.count} checked={selected.includes(c.name)} onChange={() => onToggle(c.name)} />)}</div>
  </>;
}

/** Companies with their role counts, most roles first, for the Company filter. */
export function companyOptions<T>(items: T[], name: (item: T) => string): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) { const n = name(item); if (n) counts.set(n, (counts.get(n) ?? 0) + 1); }
  return [...counts.entries()].map(([n, count]) => ({ name: n, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Keywords match the words typed; Describe the role ranks roles by meaning. */
export function ModeTabs({ value, onChange }: { value: SearchMode; onChange: (mode: SearchMode) => void }) {
  return <div className="search-mode"><GlassTabs<SearchMode> size="sm" aria-label="Search mode" value={value} onValueChange={onChange} options={[{ value: 'keyword', label: 'Keywords', icon: <Search size={13} /> }, { value: 'describe', label: 'Describe the role', icon: <MessageSquareText size={13} /> }]} /></div>;
}

/** The line above the results that says how a described search ordered them. */
export function SearchStatusLine({ status }: { status: SearchStatus | null }) {
  if (!status) return null;
  return <p className={`search-status ${status.tone}`} role="status">{status.tone === 'semantic' ? null : <CircleHelp size={14} />}{status.text}</p>;
}

export function SearchBar({ keyword, onKeyword, place, onPlace, onSubmit, placeholder, keywordLabel, icon, inputRef, maxLength }: {
  keyword: string; onKeyword: (v: string) => void; place: string; onPlace: (v: string) => void; onSubmit: () => void;
  placeholder: string; keywordLabel: string; icon?: ReactNode; inputRef?: RefObject<HTMLInputElement | null>; maxLength?: number;
}) {
  return (
    <form className="search-bar" role="search" onSubmit={e => { e.preventDefault(); onSubmit(); }}>
      <label className="keyword-input">{icon ?? <Search size={18} />}<input ref={inputRef} aria-keyshortcuts="/" value={keyword} onChange={e => onKeyword(e.target.value)} maxLength={maxLength} placeholder={placeholder} aria-label={keywordLabel} /><kbd>/</kbd></label>
      <label className="location-input"><MapPin size={18} /><input value={place} onChange={e => onPlace(e.target.value)} placeholder="City, state, or country" aria-label="Search location" /></label>
      <button className="search-button search-go" type="submit" aria-label="Search roles"><Search size={17} /><span className="search-go-label">Search</span></button>
    </form>
  );
}

/**
 * Chips for the main categories and a menu for the rest. An empty value is
 * every role. The row sits beside the search bar, so it shows as many chips
 * as fit and moves the others into the More categories menu.
 */
export function CategoryChips({ value, onChange, chips, more }: { value: string; onChange: (v: string) => void; chips: string[]; more: string[] }) {
  const all = ['', ...chips];
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(all.length);
  useLayoutEffect(() => {
    const el = row.current, ruler = measure.current;
    if (!el || !ruler) return;
    const GAP = 7, MENU = 176;
    const place = () => {
      const widths = [...ruler.children].map(c => (c as HTMLElement).offsetWidth);
      const room = el.clientWidth - MENU;
      let used = 0, count = 0;
      for (const w of widths) { if (used + w + GAP > room && count > 0) break; used += w + GAP; count++; }
      setFit(Math.max(1, count));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    void document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [chips.join('|')]);
  const shown = all.slice(0, fit);
  const rest = [...all.slice(fit), ...more];
  return (
    <div className="category-chips" aria-label="Role category" ref={row}>
      {shown.map(c => (
        <button key={c || 'all'} type="button" aria-pressed={value === c} className={value === c ? 'chip selected' : 'chip'} onClick={() => onChange(c)}>
          {value === c && <motion.span layoutId="chip-pill" className="chip-pill" transition={SPRING} />}
          <span className="chip-label">{c || 'All roles'}</span>
        </button>
      ))}
      {rest.length > 0 && <PillSelect label="More role categories" hideLabel value={shown.includes(value) ? '' : value} onChange={onChange} options={[{ value: '', label: 'More categories' }, ...rest.map(c => ({ value: c, label: c }))]} />}
      <div className="chip-ruler" ref={measure} aria-hidden="true">{all.map(c => <span key={c || 'all'} className="chip"><span className="chip-label">{c || 'All roles'}</span></span>)}</div>
    </div>
  );
}

/** Phones: search, category, filters and MCP as small glass pills, so the roles come first. */
export function PhoneTools({ query, place = '', searchOpen, onToggleSearch, category, onCategory, categories, filtersOpen, onToggleFilters, applied, page }: {
  query: string; place?: string; searchOpen: boolean; onToggleSearch: () => void; category: string; onCategory: (v: string) => void; categories: string[];
  filtersOpen: boolean; onToggleFilters: () => void; applied: number; page: 'contract' | 'fulltime' | 'startups';
}) {
  return (
    <div className="phone-tools" aria-label="Search and filters">
      <GlassButton size="sm" className="phone-pill" aria-label="Search" iconPosition="start" icon={<Search size={14} />} aria-expanded={searchOpen} onClick={onToggleSearch}>{query.trim() || place.trim() ? <span className="phone-pill-text">{query.trim() || place.trim()}</span> : <span className="phone-label">Search</span>}</GlassButton>
      <PillSelect label="Role category" hideLabel className="phone-select" value={category} onChange={onCategory} options={[{ value: '', label: 'All roles' }, ...categories.map(c => ({ value: c, label: c }))]} />
      <GlassButton size="sm" className="phone-pill" iconPosition="start" icon={<SlidersHorizontal size={14} />} aria-expanded={filtersOpen} onClick={onToggleFilters}>Filters{applied > 0 && <span className="filters-count">{applied}</span>}</GlassButton>
      <McpPill page={page} />
    </div>
  );
}

/** Filters button and role count on the left, the page's own controls on the right. */
export function ResultsToolbar({ open, onToggle, applied, title, count, children }: { open: boolean; onToggle: () => void; applied: number; title: string; count: string; children: ReactNode }) {
  return (
    <div className="results-toolbar">
      <div className="results-title">
        <GlassButton size="sm" className="filters-toggle" iconPosition="start" icon={<SlidersHorizontal size={14} />} aria-expanded={open} onClick={onToggle}>{open ? 'Hide filters' : 'Filters'}{applied > 0 && <span className="filters-count">{applied}</span>}</GlassButton>
        <h2>{title}<span>{count}</span></h2>
      </div>
      <div className="result-controls">{children}</div>
    </div>
  );
}

/** The filters in use, each removable, with a way to clear them all. */
export function ActiveFilters({ items, onClearAll }: { items: { key: string; label: string; clear: () => void }[]; onClearAll: () => void }) {
  if (!items.length) return null;
  return (
    <div className="active-filters">
      {items.map(f => <button key={f.key} type="button" onClick={f.clear}>{f.label}<X size={12} /></button>)}
      <button type="button" className="clear-all" onClick={onClearAll}>Clear all filters</button>
    </div>
  );
}
