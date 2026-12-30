import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, EyeOff, LockKeyhole, X } from 'lucide-react';
import { GlassButton, GlassTabs } from '../components/liquid-glass';
import { GlassInput } from '../components/liquid-glass/glass-input';
import { SPRING, navigate, pageBeforeAccount, usePath, useTitle } from '../shell';
import { authPost, refreshAfterAuth, signOut, useAuth } from '../auth';
import { clearSourceRequests } from '../sourceRequests';
import { PASSWORD_MAX, emailProblem, nameProblem, normalizeEmail, passwordProblem, passwordRules } from '../../server/password-policy';
import './account.css';

// Sign up, sign in and the account page, all in one glass panel.
type Mode = 'signup' | 'login' | 'account';
const modeOf = (path: string): Mode => (path.startsWith('/signup') ? 'signup' : path.startsWith('/account') ? 'account' : 'login');
/** Where to go after signing in: only a path on this site. */
function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get('next') ?? '/';
  return /^\/(?!\/)[\w\-/?=&%.]*$/.test(next) && !/^\/(signup|login|account)/.test(next) ? next : '/';
}

export default function Account() {
  const path = usePath();
  const mode = modeOf(path);
  const auth = useAuth();
  useTitle(mode === 'signup' ? 'Create an account' : mode === 'login' ? 'Sign in' : 'Your account');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { setError(''); setDone(''); }, [mode]);
  // A signed-in visitor has no use for the sign-in forms.
  useEffect(() => { if (auth.signedIn && mode !== 'account') void navigate(nextPath()); }, [auth.signedIn, mode]);

  // A click anywhere outside the card, the Escape key or the close button
  // leaves for the page you came from.
  const leave = () => void navigate(mode === 'account' ? pageBeforeAccount() ?? '/' : nextPath() !== '/' ? nextPath() : pageBeforeAccount() ?? '/');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) leave(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const outside = (e: React.MouseEvent) => { if (e.target === e.currentTarget && !busy) leave(); };

  const rules = useMemo(() => passwordRules(password, { email, name }), [password, email, name]);
  const go = (m: Mode) => void navigate(`/${m}${window.location.search}`);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const clean = normalizeEmail(email);
    const problem = mode === 'signup' ? nameProblem(name) ?? emailProblem(clean) ?? passwordProblem(password, { email: clean, name }) : emailProblem(clean) ?? (password ? null : 'Enter your password.');
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      await authPost(mode === 'signup' ? '/api/auth/signup' : '/api/auth/login', mode === 'signup' ? { name, email: clean, password } : { email: clean, password });
      // The name was only checked. It is cleared here and was never stored.
      setName(''); setPassword('');
      await refreshAfterAuth();
      void navigate(nextPath());
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  async function remove(e: FormEvent) {
    e.preventDefault();
    if (!password) { setError('Enter your password to delete your account.'); return; }
    setBusy(true); setError('');
    try { await authPost('/api/auth/delete', { password }); setPassword(''); clearSourceRequests(); await refreshAfterAuth(); setDone('Your account is deleted. Nothing about it is left on Nautilus.'); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }

  if (auth.ready && !auth.enabled) return (
    <main className="account-page" onClick={outside}><div className="account-card"><h1>Accounts are not switched on</h1><p className="account-lede">Every role on this site is open to browse without an account right now.</p><button className="view-pill" onClick={() => void navigate('/')}>Browse roles</button></div></main>
  );

  return (
    <main className="account-page" onClick={outside}>
      <motion.div className="account-card" initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING}>
        <GlassButton size="sm" className="account-close !w-8 !px-0" aria-label="Close" title="Close" onClick={leave}><X size={15} /></GlassButton>
        {mode !== 'account' ? <>
          <div className="account-tabs"><GlassTabs<Mode> size="sm" aria-label="Account" value={mode} onValueChange={go} options={[{ value: 'signup', label: 'Create account' }, { value: 'login', label: 'Sign in' }]} /></div>
          <h1>{mode === 'signup' ? 'Create your Nautilus account' : 'Welcome back'}</h1>
          <p className="account-lede">{mode === 'signup' ? 'Free, and it unlocks every contract, full-time and startup role, plus MCP access for your AI agent.' : 'Sign in to see every role and your connection key.'}</p>
          <form className="account-form" onSubmit={submit} noValidate>
            {mode === 'signup' && <label className="account-field"><span>Full legal name</span><GlassInput size="md" className="w-full" value={name} onValueChange={setName} autoComplete="name" name="name" maxLength={100} placeholder="As it appears on official documents" clearLabel="Clear name" /></label>}
            <label className="account-field"><span>Email</span><GlassInput size="md" className="w-full" type="email" value={email} onValueChange={setEmail} autoComplete="email" name="email" maxLength={254} placeholder="you@example.com" clearLabel="Clear email" /></label>
            <label className="account-field"><span>Password</span><GlassInput size="md" className="w-full" type={show ? 'text' : 'password'} value={password} onValueChange={setPassword} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} name="password" maxLength={PASSWORD_MAX} clearable={false} end={<button type="button" className="account-eye" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide the password' : 'Show the password'}>{show ? <EyeOff size={15} /> : <Eye size={15} />}</button>} /></label>
            {mode === 'signup' && <ul className="password-rules" aria-label="Password rules">{rules.map(r => <li key={r.id} className={r.ok ? 'ok' : ''}>{r.ok ? <Check size={12} /> : <X size={12} />}{r.label}</li>)}</ul>}
            {error && <p className="account-error" role="alert">{error}</p>}
            <button type="submit" className="view-pill account-submit" disabled={busy}>{busy ? 'One moment…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
          </form>
          <p className="account-switch">{mode === 'signup' ? <>Already have an account? <button type="button" onClick={() => go('login')}>Sign in</button></> : <>New to Nautilus? <button type="button" onClick={() => go('signup')}>Create an account</button></>}</p>
        </> : <>
          <h1>Your account</h1>
          {!auth.signedIn && !done ? <><p className="account-lede">You are signed out.</p><button className="view-pill" onClick={() => go('login')}>Sign in</button></> : done ? <p className="account-lede">{done}</p> : <>
            <p className="account-lede">You are signed in on this browser. Signing out removes the session from this browser only.</p>
            {auth.admin && <p className="account-admin">This is an admin account, so you can check and add as many sources as you like each day.</p>}
            <GlassButton size="sm" onClick={async () => { await signOut(); void navigate('/'); }}>Sign out</GlassButton>
            <form className="account-form account-delete" onSubmit={remove} noValidate>
              <h2>Delete your account</h2>
              <p>This removes your account at once, and your connection keys stop working.</p>
              <label className="account-field"><span>Password</span><GlassInput size="md" className="w-full" type="password" value={password} onValueChange={setPassword} autoComplete="current-password" clearable={false} /></label>
              {error && <p className="account-error" role="alert">{error}</p>}
              <button type="submit" className="account-danger" disabled={busy}>{busy ? 'Deleting…' : 'Delete my account'}</button>
            </form>
          </>}
        </>}
        <p className="account-switch"><button type="button" onClick={() => void navigate('/privacy')}>How Nautilus handles your data</button></p>
      </motion.div>
      <LockKeyhole className="sr-only" aria-hidden="true" />
    </main>
  );
}
