import { createContext, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'atlas-theme';
type ThemeValue = [Theme, () => void];

// index.html sets data-theme before the first paint, from this device's
// choice or else the system setting, so a dark page never flashes white.
export function useThemeState(): ThemeValue {
  const [theme, setTheme] = useState<Theme>(() => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(KEY, theme); } catch { /* private browsing keeps it for this visit */ }
  }, [theme]);
  return [theme, () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))];
}

// One theme for the whole site, owned by the root, so every page and the
// persistent top bar always agree.
export const ThemeContext = createContext<ThemeValue | null>(null);
export function useTheme(): ThemeValue {
  const shared = useContext(ThemeContext);
  const own = useThemeState();
  return shared ?? own;
}
