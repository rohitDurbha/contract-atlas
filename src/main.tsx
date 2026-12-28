import React, { Suspense, lazy, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { Analytics } from '@vercel/analytics/react';
import App from './App';
import { ThemeContext, useThemeState } from './theme';
import { TopNav, registerSections, useSection, type Section } from './shell';
import { Sidebar } from './sidebar';
import { prefetchSection, queryClient } from './prefetch';
import { authQuery, countVisit } from './auth';
import { SourceWatcher } from './sourceWatch';
import '@fontsource/cooper-hewitt/400.css';
import '@fontsource/cooper-hewitt/500.css';
import '@fontsource/cooper-hewitt/600.css';
import '@fontsource/cooper-hewitt/700.css';
import '@fontsource/instrument-serif/400.css';
import './styles.css';
import './glass.css';

// Startups and Full-time load as their own chunks. Once a chunk has arrived
// its component is kept here, so switching to it renders at once without a
// suspense fallback in between.
const loaders = { startups: () => import('./startup/StartupAtlas'), fulltime: () => import('./fulltime/FullTime'), account: () => import('./account/Account'), about: () => import('./about/About') };
const loaded: Partial<Record<keyof typeof loaders, ComponentType>> = {};
const lazyPages = { startups: lazy(loaders.startups), fulltime: lazy(loaders.fulltime), account: lazy(loaders.account), about: lazy(loaders.about) };
async function prepare(section: Section) {
  if (section === 'contract') return;
  const [mod] = await Promise.all([loaders[section](), prefetchSection(section)]);
  loaded[section] = mod.default;
}
registerSections(prepare);

function Page({ section }: { section: Section }) {
  if (section === 'contract') return <App />;
  const Ready = loaded[section];
  if (Ready) return <Ready />;
  const Lazy = lazyPages[section];
  return <Suspense fallback={<div className="page-fallback" />}><Lazy /></Suspense>;
}

function Root() {
  const section = useSection();
  const theme = useThemeState();
  useEffect(() => { countVisit(); void queryClient.prefetchQuery(authQuery); }, []);
  // The other pages and their data load quietly once this one has settled.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const idle = (cb: () => void) => (w.requestIdleCallback ? w.requestIdleCallback(cb) : window.setTimeout(cb, 1200));
    const id = window.setTimeout(() => idle(() => { (['contract', 'fulltime', 'startups'] as const).filter(s => s !== section).forEach(s => void prepare(s)); }), 2500);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <ThemeContext.Provider value={theme}>
      <TopNav current={section} theme={theme[0]} onToggleTheme={theme[1]} />
      <div className="shell-body">
        {section !== 'account' && <Sidebar section={section} />}
        <div className="page-area"><Page section={section} /></div>
      </div>
      <SourceWatcher />
      <Analytics />
    </ThemeContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><MotionConfig reducedMotion="user"><QueryClientProvider client={queryClient}><Root /></QueryClientProvider></MotionConfig></React.StrictMode>);
