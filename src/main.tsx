import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import App from './App';
import '@fontsource/cooper-hewitt/400.css';
import '@fontsource/cooper-hewitt/500.css';
import '@fontsource/cooper-hewitt/600.css';
import '@fontsource/cooper-hewitt/700.css';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './styles.css';
// StartupAtlas is its own tab with its own look, loaded only on /startups so
// the contract feed's bundle and styles stay as they were.
const StartupAtlas=lazy(()=>import('./startup/StartupAtlas'));
const startups=/^\/startups(\/|$)/.test(window.location.pathname);
// The Full-time tab is loaded the same way, only on /fulltime.
const FullTime=lazy(()=>import('./fulltime/FullTime'));
const fulltime=/^\/fulltime(\/|$)/.test(window.location.pathname);
const queryClient=new QueryClient({defaultOptions:{queries:{staleTime:30_000,retry:1,refetchOnWindowFocus:true}}});
createRoot(document.getElementById('root')!).render(<React.StrictMode><MotionConfig reducedMotion="user"><QueryClientProvider client={queryClient}>{startups?<Suspense fallback={null}><StartupAtlas/></Suspense>:fulltime?<Suspense fallback={null}><FullTime/></Suspense>:<App/>}</QueryClientProvider></MotionConfig></React.StrictMode>);
