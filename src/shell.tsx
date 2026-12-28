import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ThemeToggle, type Theme } from './theme';

// One spring for panels and layout changes across the site, so sidebars,
// filters and cards all settle with the same feel.
export const SPRING = { type: 'spring', stiffness: 380, damping: 34, mass: 0.9 } as const;
export const SOFT = { type: 'spring', stiffness: 260, damping: 30 } as const;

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

export type Section = 'contract' | 'fulltime' | 'startups';
const LINKS: { id: Section; label: string; href: string }[] = [
  { id: 'contract', label: 'Contract', href: '/' },
  { id: 'fulltime', label: 'Full-time', href: '/fulltime' },
  { id: 'startups', label: 'Startups', href: '/startups' },
];

export function Wordmark() {
  return (
    <a className="wordmark" href="/" aria-label="Job Atlas home">
      <span className="wordmark-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 64 64" fill="none"><path d="M17 44 32 14l15 30M24 32h16" stroke="currentColor" strokeWidth="6" strokeLinejoin="round"/><circle cx="45" cy="47" r="5" fill="currentColor"/></svg></span>
      <span>job <em>atlas.</em></span>
    </a>
  );
}

// The site's top bar. The pill under the current section slides to whichever
// link the pointer is over, then springs back when the pointer leaves.
export function TopNav({ current, theme, onToggleTheme, leading, trailing, onCurrent }: {
  current: Section; theme: Theme; onToggleTheme: () => void; leading?: ReactNode; trailing?: ReactNode; onCurrent?: () => void;
}) {
  const [hover, setHover] = useState<Section | null>(null);
  const lit = hover ?? current;
  return (
    <header className="topnav">
      {leading}
      <Wordmark />
      <nav className="topnav-links" aria-label="Job types" onPointerLeave={() => setHover(null)}>
        {LINKS.map(l => (
          <a key={l.id} href={l.href} aria-current={l.id === current ? 'page' : undefined} className={l.id === current ? 'current' : ''}
            onPointerEnter={() => setHover(l.id)}
            onClick={e => { if (l.id === current && onCurrent) { e.preventDefault(); onCurrent(); } }}>
            {lit === l.id && <motion.span layoutId="topnav-pill" className={`topnav-pill ${l.id === current ? 'is-current' : ''}`} transition={SPRING} />}
            <span className="topnav-label">{l.label}</span>
          </a>
        ))}
      </nav>
      <div className="topnav-end">
        {trailing}
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>
    </header>
  );
}
