import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Moon, Sun } from 'lucide-react';

export type Theme = 'light' | 'dark';
const KEY = 'atlas-theme';

// index.html sets data-theme before the first paint, from this device's
// choice or else the system setting, so a dark page never flashes white.
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch { /* private browsing keeps it for this visit */ }
  }, [theme]);
  return [theme, () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))];
}

// The icon turns and swaps on a spring, so the change reads as one motion.
export function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <motion.button whileTap={{ scale: 0.92 }} className="theme-toggle icon-button" type="button" onClick={onToggle} aria-label={`Switch to ${next} mode`} title={`${next[0].toUpperCase()}${next.slice(1)} mode`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={theme} className="theme-icon" initial={{ rotate: -90, scale: 0.6, opacity: 0 }} animate={{ rotate: 0, scale: 1, opacity: 1 }} exit={{ rotate: 90, scale: 0.6, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 26 }}>
          {theme === 'dark' ? <Sun size={16}/> : <Moon size={16}/>}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}
