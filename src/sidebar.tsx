import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bookmark, CircleHelp, FileText, Globe2, LockKeyhole, Mail, RefreshCw, ShieldCheck, TrendingUp } from 'lucide-react';
import { MENU_EVENT, SPRING, navigate, useMedia, usePath, type Section } from './shell';
import { queryClient } from './prefetch';
import { useSavedIds } from './saved';
import { refract } from './glass';
import { GlassButton } from './components/liquid-glass';
import { useAuth } from './auth';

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


// Counted the same way as the contract page's top bar, so both say the same time.
function ago(iso: string | null): string {
  if (!iso) return 'not yet';
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h ago` : `${Math.floor(minutes / 1440)}d ago`;
}

const getJson = async <T,>(path: string): Promise<T> => { const r = await fetch(path); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<T>; };

export function Sidebar({ section }: { section: Section }) {
  const path = usePath();
  const isMobile = useMedia('(max-width:900px)');
  // On a wide screen the sidebar rests as a rail of icons and widens while the
  // pointer or keyboard focus is inside it.
  const [hovered, setHovered] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const hover = (on: boolean) => {
    window.clearTimeout(timer.current);
    // A short wait before opening keeps a pointer that only sweeps past from
    // flashing the panel open.
    timer.current = window.setTimeout(() => setHovered(on), on ? 110 : 160);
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
  // While the phone menu is open the page underneath stays still, so the top
  // bar and the menu do not slide as the browser's own bars come and go.
  useEffect(() => {
    if (!open || !isMobile) return;
    const root = document.documentElement;
    root.classList.add('menu-open');
    return () => root.classList.remove('menu-open');
  }, [open, isMobile]);
  useEffect(() => { if (!isMobile) setOpen(false); }, [isMobile]);
  // On a wide screen the open sidebar floats over the page, so its glass bends
  // the roles underneath it the way the top bar does.
  const glass = useRef<HTMLDivElement>(null);
  useEffect(() => { if (isMobile || !glass.current) return; return refract(glass.current, 'glass-sidebar', { bezel: 16, lens: 0.25, scale: 18, blur: 7, saturate: 1.7 }); }, [isMobile]);

  // The "Checked" note reads the same cached overview the contract page uses.
  const overview = useQuery({ queryKey: ['overview'], queryFn: () => getJson<{ scheduleEnabled?: boolean; lastRun?: { startedAt: string; completedAt: string | null } | null }>('/api/overview'), enabled: onContract, refetchInterval: 60_000 });
  const lastChecked = overview.data?.lastRun?.completedAt ?? overview.data?.lastRun?.startedAt ?? null;
  // The tools are built on the roles, so they show only to a signed-in visitor.
  const auth = useAuth();
  const tools = auth.ready && !auth.locked;
  const signIn = () => { setOpen(false); void navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); };
  // For a visitor who has not signed in, the tools are drawn as blank
  // placeholder rows under a glass sign-in button, the same way the locked role
  // cards look on the feeds. Nothing of the real tools is in the page, so there
  // is nothing to uncover with the browser's developer tools.
  const locked = (rows: number[], small = false) => (
    <div className="side-locked">
      <div className="side-locked-items" aria-hidden="true">
        {rows.map((w, i) => <span key={i} className={`side-ghost ${small ? 'is-small' : ''}`}><i /><b className="nav-label" style={{ width: w }} /></span>)}
      </div>
      <div className="side-lock-overlay">
        <GlassButton size="sm" className="side-lock-button" icon={<LockKeyhole size={14} />} iconPosition="start" aria-label="Sign in to use these tools" onClick={signIn}>
          <span className="side-lock-text">Sign in</span>
        </GlassButton>
      </div>
    </div>
  );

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
      {/* The hover area is the rail plus, while open, the full width the panel
          grows to, so a pointer that races ahead of the opening panel keeps it open. */}
      <div className={`sidebar-rail ${slim ? '' : 'is-open'}`}
        onPointerEnter={e => { if (e.pointerType === 'mouse' && !isMobile) hover(true); }}
        onPointerLeave={e => { if (e.pointerType === 'mouse' && !isMobile) hover(false); }}>
      <div className="sidebar-hit" aria-hidden="true" />
      <aside className={`sidebar ${open ? 'open' : ''} ${slim ? 'slim' : 'is-open'}`} aria-label="Your tools"
        inert={isMobile && !open ? true : undefined}
        onFocus={() => { if (!isMobile) { window.clearTimeout(timer.current); setHovered(true); } }}
        onBlur={e => { if (!isMobile && !e.currentTarget.contains(e.relatedTarget as Node | null)) hover(false); }}
        onKeyDown={e => {
          if (e.key !== 'Escape') return;
          window.clearTimeout(timer.current);
          setHovered(false);
          // Focus stays on the item on a wide screen, and returns to the menu button on a phone.
          if (open) { setOpen(false); document.querySelector<HTMLElement>('.mobile-menu')?.focus(); }
        }}>
        <div className="sidebar-glass" ref={glass} aria-hidden="true" />
        <nav aria-label="Contract tools">
          {tools ? <>
            {item('saved', <Bookmark size={18} />, 'Saved roles', saved.length > 0 ? <span className="nav-count">{saved.length}</span> : null)}
            {item('resume', <FileText size={18} />, 'Match my resume')}
            {item('trends', <TrendingUp size={18} />, 'Market trends')}
          </> : auth.ready ? locked([78, 104, 92]) : null}
        </nav>
        <div className="sidebar-bottom">
          {tools ? <>
            {item('sources', <Globe2 size={15} />, 'Source directory', undefined, true)}
            {item('activity', <Activity size={15} />, 'Refresh activity', undefined, true)}
            <button className="side-small" disabled={refreshing} onClick={reload}><RefreshCw size={15} className={refreshing ? 'spin' : ''} /><span className="nav-label">{refreshing ? 'Loading feed…' : 'Reload feed'}</span></button>
          </> : auth.ready ? locked([96, 90, 72], true) : null}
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
