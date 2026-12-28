import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Moon, Sun } from 'lucide-react';
import { GlassButton, GlassTabs } from './components/liquid-glass';
import type { Theme } from './theme';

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
  const play = useCallback(() => {
    if (playing.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    playing.current = true;
    const t0 = performance.now();
    if (beam.current) beam.current.style.opacity = '1';
    const tick = (t: number) => {
      const i = Math.floor(((t - t0) / 1000) * LOGO.fps);
      if (i >= LOGO.frames) {
        if (beam.current) beam.current.style.opacity = '0';
        window.setTimeout(() => { show(0); playing.current = false; }, 280);
        return;
      }
      show(i);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, []);
  useEffect(() => {
    show(0);
    const id = autoplay ? window.setTimeout(play, 400) : 0;
    return () => { window.clearTimeout(id); cancelAnimationFrame(raf.current); };
  }, [autoplay, play]);
  return (
    <a className="brand" href="/" aria-label="Nautilus, your job navigator" onPointerEnter={play} onFocus={play}>
      <span className="brand-mark" aria-hidden="true"><span ref={ink} className="brand-ink" /><span ref={beam} className="brand-beam" /></span>
      <span className="brand-name">Nautilus</span>
    </a>
  );
}

export function ThemeButton({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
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

export type Section = 'contract' | 'fulltime' | 'startups';
const LINKS: { value: Section; label: string; href: string }[] = [
  { value: 'contract', label: 'Contract', href: '/' },
  { value: 'fulltime', label: 'Full-time', href: '/fulltime' },
  { value: 'startups', label: 'Startups', href: '/startups' },
];

// The site's top bar, on every page. The sections are a glass segmented
// control: the selection travels to a new section as a lens, then the page opens.
export function TopNav({ current, theme, onToggleTheme, leading, trailing, onCurrent }: {
  current: Section; theme: Theme; onToggleTheme: () => void; leading?: ReactNode; trailing?: ReactNode; onCurrent?: () => void;
}) {
  const [value, setValue] = useState<Section>(current);
  useEffect(() => setValue(current), [current]);
  const go = (next: Section) => {
    if (next === current) { onCurrent?.(); return; }
    setValue(next);
    const href = LINKS.find(l => l.value === next)!.href;
    window.setTimeout(() => { window.location.href = href; }, 220);
  };
  return (
    <header className="topnav">
      {leading}
      <Brand autoplay={current === 'contract'} />
      <nav className="topnav-links" aria-label="Job types">
        <GlassTabs<Section> size="sm" aria-label="Job types" value={value} onValueChange={go} options={LINKS.map(l => ({ value: l.value, label: l.label }))} />
      </nav>
      <div className="topnav-end">
        {trailing}
        <ThemeButton theme={theme} onToggle={onToggleTheme} />
      </div>
    </header>
  );
}
