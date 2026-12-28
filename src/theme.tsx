import { useEffect, useState } from 'react';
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

export function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button className="theme-toggle icon-button" type="button" onClick={onToggle} aria-label={`Switch to ${next} mode`} title={`${next[0].toUpperCase()}${next.slice(1)} mode`}>
      {theme === 'dark' ? <Sun size={16}/> : <Moon size={16}/>}
    </button>
  );
}
