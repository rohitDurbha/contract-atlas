import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bookmark, CircleHelp, FileText, Globe2, Mail, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import { MENU_EVENT, SPRING, navigate, useMedia, usePath, type Section } from './shell';
import { queryClient } from './prefetch';
import { useSavedIds } from './saved';

// The sidebar, rendered once beside every page. Its tools belong to the
// contract feed, so on the contract page they change the view in place and on
// the other pages they open the contract page at that view.

export type ContractView = 'explore' | 'saved' | 'resume' | 'trends' | 'sources' | 'activity';
export const VIEW_PATH: Record<ContractView, string> = { explore: '/', saved: '/saved', resume: '/resume', trends: '/trends', sources: '/sources', activity: '/activity' };
export function viewOf(path: string): ContractView {
  const clean = path.replace(/\/+$/, '') || '/';
  return (Object.entries(VIEW_PATH) as [ContractView, string][]).find(([, p]) => p === clean)?.[0] ?? 'explore';
}

// The contract page hands the sidebar its own actions while it is mounted.
interface ContractActions { changeView: (v: ContractView) => void; refresh: () => Promise<void>; openInfo: () => void }
let actions: ContractActions | null = null;
let pendingInfo = false;
export function registerContractPage(a: ContractActions): () => void {
  actions = a;
  if (pendingInfo) { pendingInfo = false; a.openInfo(); }
  return () => { if (actions === a) actions = null; };
}


function ago(iso: string | null): string {
  if (!iso) return 'not yet';
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

const getJson = async <T,>(path: string): Promise<T> => { const r = await fetch(path); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T>; };

export function Sidebar({ section }: { section: Section }) {
  const path = usePath();
  const isMobile = useMedia('(max-width:900px)');
  // On a wide screen the sidebar rests as a rail of icons and opens over the
  // page while the pointer or keyboard focus is inside it.
  const [hovered, setHovered] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const hover = (on: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHovered(on), on ? 70 : 160);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saved] = useSavedIds();
  const slim = !hovered && !isMobile;
  const onContract = section === 'contract';
  const current: ContractView | null = onContract ? viewOf(path) : null;

  useEffect(() => { const on = () => setOpen(o => !o); window.addEventListener(MENU_EVENT, on); return () => window.removeEventListener(MENU_EVENT, on); }, []);
  useEffect(() => { setOpen(false); window.clearTimeout(timer.current); setHovered(false); }, [path]);

  // The "Checked" note reads the same cached data the contract page uses.
  const sources = useQuery({ queryKey: ['sources'], queryFn: () => getJson<{ lastCheckedAt?: string | null }[]>('/api/sources'), enabled: onContract, refetchInterval: 60_000 });
  const overview = useQuery({ queryKey: ['overview'], queryFn: () => getJson<{ scheduleEnabled?: boolean }>('/api/overview'), enabled: onContract, refetchInterval: 60_000 });
  const lastChecked = (sources.data ?? []).map(s => s.lastCheckedAt).filter((x): x is string => !!x).sort().at(-1) ?? null;

  const go = (view: ContractView) => {
    setOpen(false);
    if (onContract && actions) actions.changeView(view);
    else void navigate(VIEW_PATH[view]);
  };
  const reload = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try { await (onContract && actions ? actions.refresh() : queryClient.invalidateQueries()); } finally { setRefreshing(false); }
  };
  const info = () => {
    setOpen(false);
    if (onContract && actions) actions.openInfo();
    else { pendingInfo = true; void navigate('/'); }
  };

  const item = (view: ContractView, icon: ReactNode, label: string, extra?: ReactNode, small = false) => (
    <button key={view} className={`${small ? 'side-small' : 'nav-item'} ${current === view ? 'active' : ''}`} aria-current={current === view ? 'page' : undefined} onClick={() => go(view)}>
      {current === view && !small && <motion.span layoutId="side-pill" className="side-pill" transition={SPRING} />}
      {icon}<span className="nav-label">{label}</span>{extra}
    </button>
  );

  return (
    <>
      {open && isMobile && <div className="mobile-backdrop" onClick={() => setOpen(false)} />}
      <div className="sidebar-rail">
      <aside className={`sidebar ${open ? 'open' : ''} ${slim ? 'slim' : 'is-open'}`} aria-label="Your tools"
        onPointerEnter={e => { if (e.pointerType === 'mouse' && !isMobile) hover(true); }}
        onPointerLeave={e => { if (e.pointerType === 'mouse' && !isMobile) hover(false); }}
        onFocus={() => { if (!isMobile) { window.clearTimeout(timer.current); setHovered(true); } }}
        onBlur={e => { if (!isMobile && !e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false); }}
        onKeyDown={e => { if (e.key === 'Escape') { (document.activeElement as HTMLElement | null)?.blur(); setHovered(false); } }}>
        <nav aria-label="Contract tools">
          {item('saved', <Bookmark size={18} />, 'Saved roles', saved.length > 0 ? <span className="nav-count">{saved.length}</span> : null)}
          {item('resume', <FileText size={18} />, 'Match my resume')}
          {item('trends', <TrendingUp size={18} />, 'Market trends')}
        </nav>
        <div className="sidebar-bottom">
          {item('sources', <Globe2 size={15} />, 'Source directory', undefined, true)}
          {item('activity', <Activity size={15} />, 'Refresh activity', undefined, true)}
          <button className="side-small" disabled={refreshing} onClick={reload}><RefreshCw size={15} className={refreshing ? 'spin' : ''} /><span className="nav-label">{refreshing ? 'Loading feed…' : 'Reload feed'}</span></button>
          <button className="side-small" onClick={info}><CircleHelp size={15} /><span className="nav-label">How Nautilus works</span></button>
          {onContract && <p className="side-note nav-label"><span className={overview.data?.scheduleEnabled ? 'live-dot' : 'neutral-dot'} />Checked {ago(lastChecked)}</p>}
          <div className="side-about">
            {([['/privacy', <ShieldCheck size={15} key="p" />, 'Privacy'], ['/contact', <Mail size={15} key="c" />, 'Contact']] as const).map(([href, icon, label]) => (
              <button key={href} className={`side-small ${path === href ? 'active' : ''}`} aria-current={path === href ? 'page' : undefined} onClick={() => { setOpen(false); void navigate(href); }}>{icon}<span className="nav-label">{label}</span></button>
            ))}
          </div>
        </div>
      </aside>
      </div>
    </>
  );
}
