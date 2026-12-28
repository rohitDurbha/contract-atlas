import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { LogIn, LogOut, Menu, Moon, Sun, UserRound } from 'lucide-react';
import { signOut, useAuth } from './auth';
import { GlassButton, GlassTabs } from './components/liquid-glass';
import type { Theme } from './theme';
import { refract, startGlassLight } from './glass';

// One spring for panels and layout changes across the site, so sidebars,
// filters and cards all settle with the same feel.
export const SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 0.9 } as const;
export const SOFT = { type: 'spring', stiffness: 260, damping: 30 } as const;
// Every card on the site moves the same way: it glides to its new place when
// the grid around it changes, and arrives with a short stagger.
export const cardMotion = (index: number) => ({
  layout: 'position' as const,
  transition: SPRING,
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { ...SPRING, delay: Math.min(index, 12) * 0.025 } },
  whileHover: { y: -3 },
});

// Remembers a panel's open or closed state on this device.
export function useStoredFlag(key: string, initial: boolean): [boolean, (v: boolean | ((p: boolean) => boolean)) => void] {
  const [value, setValue] = useState<boolean>(() => {
    try { const v = localStorage.getItem(key); return v === null ? initial : v === '1'; } catch { return initial; }
  });
  useEffect(() => { try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* private mode */ } }, [key, value]);
  return [value, setValue];
}

export function useMedia(query: string): boolean {
  const [hit, setHit] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setHit(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return hit;
}

// The browser tab always carries the name and the tagline.
export function useTitle(section?: string) {
  useEffect(() => { document.title = section ? `${section} · Nautilus · Your job navigator` : 'Nautilus · Your job navigator'; }, [section]);
}

// The logo's animation, cut from the brand video into two frame sheets: the
// line art, drawn in the text colour through a mask, and the warm light.
const LOGO = { frames: 66, fps: 18, cols: 8, rows: 9 };
const SHEETS = ['/brand/nautilus-ink.webp', '/brand/nautilus-beam.webp'];
let introPlayed = false;
// Both frame sheets, decoded once, so the first play never runs on images
// that are still loading.
let sheetsReady: Promise<unknown> | null = null;
// A CSS mask is fetched in CORS mode and a background image is not, so each
// sheet is loaded the way the stylesheet will ask for it and the cache serves both.
const loadSheets = () => (sheetsReady ??= Promise.all(SHEETS.map((src, i) => { const img = new Image(); if (i === 0) img.crossOrigin = 'anonymous'; img.src = src; return img.decode().catch(() => undefined); })));
export function Brand({ autoplay = false }: { autoplay?: boolean }) {
  const ink = useRef<HTMLSpanElement>(null);
  const beam = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const playing = useRef(false);
  const show = (i: number) => {
    const c = i % LOGO.cols, r = Math.floor(i / LOGO.cols);
    const pos = `${(c / (LOGO.cols - 1)) * 100}% ${(r / (LOGO.rows - 1)) * 100}%`;
    if (ink.current) { ink.current.style.maskPosition = pos; ink.current.style.webkitMaskPosition = pos; }
    if (beam.current) beam.current.style.backgroundPosition = pos;
  };
  // Steps through every frame in order at up to 18 a second. A busy moment
  // on the page slows the film down for a beat; it never skips to the end.
  const play = useCallback(() => {
    if (playing.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    playing.current = true;
    void loadSheets().then(() => {
      let frame = 0, last = 0;
      if (beam.current) beam.current.style.opacity = '1';
      const tick = (t: number) => {
        if (!last || t - last >= 1000 / LOGO.fps - 2) {
          last = t;
          if (frame >= LOGO.frames) {
            if (beam.current) beam.current.style.opacity = '0';
            window.setTimeout(() => { show(0); playing.current = false; }, 280);
            return;
          }
          show(frame++);
        }
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    });
  }, []);
  useEffect(() => {
    show(0);
    void loadSheets();
    let id = 0;
    if (autoplay && !introPlayed) {
      // The intro waits for the page to settle, then plays once per visit.
      const start = () => { introPlayed = true; play(); };
      const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
      id = window.setTimeout(() => (w.requestIdleCallback ? w.requestIdleCallback(start, { timeout: 1200 }) : start()), 500);
    }
    return () => { window.clearTimeout(id); cancelAnimationFrame(raf.current); playing.current = false; };
  }, [autoplay, play]);
  return (
    <a className="brand" href="/" aria-label="Nautilus, your job navigator" onPointerEnter={play} onFocus={play} onClick={e => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); void navigate('/'); } }}>
      <span className="brand-mark" aria-hidden="true"><span ref={ink} className="brand-ink" /><span ref={beam} className="brand-beam" /></span>
      <span className="brand-name">Nautilus</span>
    </a>
  );
}

export // Sign in, or the account and sign-out buttons once signed in. Shown only
// when accounts are switched on.
function AccountButtons() {
  const auth = useAuth();
  if (!auth.enabled) return null;
  if (!auth.signedIn) return <GlassButton size="sm" className="account-nav" icon={<LogIn size={14} />} iconPosition="start" aria-label="Sign in" onClick={() => void navigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)}><span className="nav-text">Sign in</span></GlassButton>;
  return <>
    <GlassButton size="sm" className="!w-8 !px-0 account-nav" aria-label="Your account" onClick={() => void navigate('/account')}><UserRound size={15} /></GlassButton>
    <GlassButton size="sm" className="account-nav sign-out-nav" icon={<LogOut size={14} />} iconPosition="start" aria-label="Sign out" onClick={async () => { await signOut(); void navigate('/'); }}><span className="nav-text">Sign out</span></GlassButton>
  </>;
}

function ThemeButton({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <GlassButton size="sm" className="theme-toggle !w-8 !px-0" aria-label={`Switch to ${next} mode`} title={`${next[0].toUpperCase()}${next.slice(1)} mode`} onClick={onToggle}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={theme} className="theme-icon" initial={{ rotate: -90, scale: 0.6, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} exit={{ rotate: 90, scale: 0.6, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 26 }}>
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </motion.span>
      </AnimatePresence>
    </GlassButton>
  );
}

export type Section = 'contract' | 'fulltime' | 'startups' | 'account' | 'about';
export const sectionOf = (path: string): Section => (/^\/startups(\/|$)/.test(path) ? 'startups' : /^\/fulltime(\/|$)/.test(path) ? 'fulltime' : /^\/(signup|login|account)(\/|$)/.test(path) ? 'account' : /^\/(privacy|contact)(\/|$)/.test(path) ? 'about' : 'contract');
export const NAVIGATE = 'nautilus:navigate';
/** The contract feed's tool pages, opened from the sidebar. No top tab is lit on them. */
export const TOOL_PATHS = ['/saved', '/resume', '/trends', '/sources', '/activity'];
export const isToolPath = (path: string) => TOOL_PATHS.includes(path.replace(/\/+$/, '') || '/');
/** The current path, kept up to date across in-app moves and the back button. */
export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const on = () => setPath(window.location.pathname);
    window.addEventListener('popstate', on); window.addEventListener(NAVIGATE, on);
    return () => { window.removeEventListener('popstate', on); window.removeEventListener(NAVIGATE, on); };
  }, []);
  return path;
}
/** The top bar's menu button opens the sidebar as a drawer on phones. */
export const MENU_EVENT = 'nautilus:menu';

// The root registers how to load each page and its first data, so a page
// switch can have both ready before anything on screen changes.
let prepare: (section: Section) => Promise<unknown> = () => Promise.resolve();
export function registerSections(fn: typeof prepare) { prepare = fn; }

// Moves to another page without reloading. The new page is prepared first,
// then swapped in inside a view transition, so the top bar stays put and the
// content crossfades in place of a blank flash and a skeleton.
// The last page outside the account pages, so closing one returns there.
let lastPage: string | null = null;
export const pageBeforeAccount = () => lastPage;

export async function navigate(href: string) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) { window.location.href = href; return; }
  await Promise.race([prepare(sectionOf(url.pathname)), new Promise(r => setTimeout(r, 1500))]).catch(() => undefined);
  const swap = () => {
    if (!/^\/(signup|login|account)(\/|$)/.test(window.location.pathname)) lastPage = window.location.pathname + window.location.search;
    if (url.pathname + url.search !== window.location.pathname + window.location.search) history.pushState(null, '', url);
    window.dispatchEvent(new Event(NAVIGATE));
    window.scrollTo(0, 0);
  };
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(swap));
  else swap();
}

export function useSection(): Section {
  const [section, setSection] = useState<Section>(() => sectionOf(window.location.pathname));
  useEffect(() => {
    const on = () => setSection(sectionOf(window.location.pathname));
    window.addEventListener('popstate', on); window.addEventListener(NAVIGATE, on);
    return () => { window.removeEventListener('popstate', on); window.removeEventListener(NAVIGATE, on); };
  }, []);
  return section;
}

// A page puts its own controls into the persistent top bar through a slot.
export function NavSlot({ side, children }: { side: 'leading' | 'trailing'; children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setEl(document.getElementById(`nav-${side}`)), [side]);
  return el ? createPortal(children, el) : null;
}

const LINKS: { value: Exclude<Section, 'account' | 'about'>; label: string; href: string }[] = [
  { value: 'contract', label: 'Contract', href: '/' },
  { value: 'fulltime', label: 'Full-time', href: '/fulltime' },
  { value: 'startups', label: 'Startups', href: '/startups' },
];

// The site's top bar, rendered once at the root and kept across pages. The
// sections are a glass segmented control whose lens travels to the new one.
export function TopNav({ current, theme, onToggleTheme }: { current: Section; theme: Theme; onToggleTheme: () => void }) {
  const path = usePath();
  // A sidebar tool page is not one of the three feeds, so no tab is lit there.
  const lit: Exclude<Section, 'account' | 'about'> | null = isToolPath(path) || current === 'account' || current === 'about' ? null : current;
  const [value, setValue] = useState<Exclude<Section, 'account' | 'about'> | null>(lit);
  useEffect(() => setValue(lit), [lit]);
  const go = (next: Exclude<Section, 'account' | 'about'>) => {
    setValue(next);
    void navigate(LINKS.find(l => l.value === next)!.href);
  };
  // The tabs only report a change, so a click on the lit tab is caught here and
  // takes you back to the top of that feed, without its filters or a tool page.
  const again = (e: React.MouseEvent) => {
    const tab = (e.target as HTMLElement).closest('button,[role=radio],[role=tab]');
    const link = tab && LINKS.find(l => tab.textContent?.trim() === l.label);
    if (link && link.value === value && path + window.location.search !== link.href) void navigate(link.href);
  };
  const bar = useRef<HTMLElement>(null);
  useEffect(() => { startGlassLight(); return bar.current ? refract(bar.current, 'glass-topnav', { bezel: 14, lens: 0.45, scale: 16, blur: 1.5, saturate: 1.8 }) : undefined; }, []);
  return (
    <header className="topnav" ref={bar}>
      <span id="nav-leading" className="nav-slot" />
      <button className="mobile-menu icon-button" aria-label="Open navigation" onClick={() => window.dispatchEvent(new Event(MENU_EVENT))}><Menu size={20} /></button>
      <Brand autoplay />
      <nav className="topnav-links" aria-label="Job types" onClickCapture={again} onPointerEnter={() => { void prepare('contract'); void prepare('fulltime'); void prepare('startups'); }}>
        <GlassTabs<Exclude<Section, 'account' | 'about'>> size="sm" aria-label="Job types" value={value} onValueChange={go} options={LINKS.map(l => ({ value: l.value, label: l.label }))} />
      </nav>
      <div className="topnav-end">
        <span id="nav-trailing" className="nav-slot" />
        <AccountButtons />
        <ThemeButton theme={theme} onToggle={onToggleTheme} />
      </div>
    </header>
  );
}
