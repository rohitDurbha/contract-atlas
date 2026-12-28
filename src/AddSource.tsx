import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Check, ChevronDown, Copy, Plus, X } from 'lucide-react';
import { navigate } from './shell';
import { watchSource } from './sourceWatch';
import { descriptionBlocks } from './description';
import { canInvestigate, reportCounts, savePasscode, savedPasscode, sourceLabel, submitBody, type ProbeReport } from './addSource';

type Config = { enabled: boolean; canAdd: boolean; needsPasscode?: boolean; needsSignIn?: boolean };
const EXAMPLES = ['https://jobs.ashbyhq.com/company', 'https://boards.greenhouse.io/company', 'https://jobs.lever.co/company', 'https://company.com/careers'];
async function post<T>(path: string, body: string): Promise<T> {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body });
  const d = await r.json().catch(() => ({ error: `The service answered HTTP ${r.status}.` })) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || `The service answered HTTP ${r.status}.`);
  return d;
}

/** The Add a source panel at the top of the source directory. A link is
 * checked on the site first, then checked again and added in the background,
 * and a pop-up says how it went. */
export default function AddSource() {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [url, setUrl] = useState('');
  const [company, setCompany] = useState('');
  const [country, setCountry] = useState('');
  const [passcode, setPasscode] = useState(savedPasscode);
  const [busy, setBusy] = useState<'check' | 'add' | null>(null);
  const [error, setError] = useState('');
  const [report, setReport] = useState<ProbeReport | null>(null);
  const [added, setAdded] = useState<{ message: string } | null>(null);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!open || config) return;
    fetch('/api/sources/submit', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : { enabled: false, canAdd: false }).then(setConfig).catch(() => setConfig({ enabled: false, canAdd: false }));
  }, [open, config]);

  const fields = () => ({ url, company, country, passcode });
  async function check(e: FormEvent) {
    e.preventDefault();
    setBusy('check'); setError(''); setReport(null); setAdded(null);
    savePasscode(passcode);
    try { setReport(await post<ProbeReport>('/api/sources/check', submitBody(fields()))); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(null); }
  }
  async function add() {
    setBusy('add'); setError('');
    try {
      const result = await post<{ message: string; id: string }>('/api/sources/add', submitBody({ ...fields(), company: company || report?.source?.company || '' }));
      const label = company || report?.source?.company || new URL(url).hostname;
      const message = report?.ok ? result.message : 'The AI source investigator is opening the page in a browser to work out where its roles come from, using free models only. This takes about 10 to 15 minutes.';
      watchSource(result.id, label, message);
      setAdded({ message: `${message} A pop-up will tell you whether it was added, or why not.` });
    }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(null); }
  }

  return <section className={open ? 'add-source open' : 'add-source'} aria-labelledby="add-source-title">
    <button type="button" className="add-source-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="add-source-icon"><Plus size={16} /></span>
      <span><strong id="add-source-title">Add a source</strong><small>Paste a job board or careers page link. Nautilus checks whether it can read the roles before adding it.</small></span>
      <ChevronDown size={16} className="add-source-chevron" />
    </button>
    {open && <div className="add-source-body">
      <ol className="add-source-steps">
        <li>Copy the link to a company's job board or careers page. These shapes work best, with the company's own name in place of <em>company</em>.<div className="add-source-examples">{EXAMPLES.map(x => <button type="button" key={x} onClick={async () => { try { await navigator.clipboard.writeText(x); setCopied(x); setTimeout(() => setCopied(''), 1500); } catch { setUrl(x); } }}>{copied === x ? <Check size={11} /> : <Copy size={11} />}<code>{x}</code></button>)}</div></li>
        <li>Paste it below and press <strong>Check link</strong>. Nautilus reads the roles and shows how they will look.</li>
        <li>If it passes, press <strong>Add</strong>. A pop-up tells you once it is live, or explains why it could not be added.</li>
      </ol>
      {config && !config.enabled && <p className="add-source-note">Adding sources is not switched on for this site yet.</p>}
      {config?.needsSignIn && <p className="add-source-note">Sign in to add a source. <button type="button" className="link-button" onClick={() => void navigate(`/login?next=${encodeURIComponent('/sources')}`)}>Sign in</button></p>}
      <form onSubmit={check} className="add-source-form">
        <label className="wide"><span className="field-name">Link</span><input type="url" required placeholder="https://jobs.ashbyhq.com/company or a careers page" value={url} onChange={e => setUrl(e.target.value)} /></label>
        <label><span className="field-name">Company <em>(optional)</em></span><input placeholder="Read from the board" value={company} maxLength={80} onChange={e => setCompany(e.target.value)} /></label>
        <label><span className="field-name">Country or region <em>(optional)</em></span><input placeholder="US" value={country} maxLength={40} onChange={e => setCountry(e.target.value)} /></label>
        {config?.needsPasscode !== false && <label><span className="field-name">Passcode</span><input type="password" required autoComplete="current-password" value={passcode} onChange={e => setPasscode(e.target.value)} /></label>}
        <button type="submit" className="add-source-check" disabled={busy !== null || config?.enabled === false || !!config?.needsSignIn}>{busy === 'check' ? 'Checking the link…' : 'Check link'}</button>
      </form>
      {error && <p className="add-source-error" role="alert">{error}</p>}
      {report && <div className={report.ok ? 'probe-report ok' : 'probe-report failed'} aria-live="polite">
        <div className="probe-heading"><span className="probe-mark">{report.ok ? <Check size={16} /> : <X size={16} />}</span><div><h3>{report.ok ? 'This source can be added' : 'This source cannot be added'}</h3><p>{report.message}</p>{reportCounts(report) && <small>{reportCounts(report)}</small>}</div></div>
        {report.source && <p className="probe-source">{sourceLabel(report)}{report.api && <> · <a href={report.api} target="_blank" rel="noopener noreferrer">public listing <ArrowUpRight size={11} /></a></>}</p>}
        <ul className="probe-checks">{report.checks.map(c => <li key={c.name} className={c.ok ? 'ok' : 'failed'}><span>{c.ok ? <Check size={12} /> : <X size={12} />}</span><div><strong>{c.name}</strong><small>{c.detail}</small></div></li>)}</ul>
        {report.samples.length > 0 && <><h4 className="probe-samples-title">How the roles will look in the feed</h4><div className="probe-samples">{report.samples.map(s => <details key={s.applyUrl} className={s.contract ? 'probe-sample' : 'probe-sample skipped'}>
          <summary><strong>{s.title}</strong><small>{[s.location, s.employmentType, s.pay].filter(Boolean).join(' · ')}{s.contract ? '' : ' · not contract work, left out of the feed'}</small></summary>
          <div className="job-description">{s.description ? descriptionBlocks(s.description).map((b, i) => b.type === 'heading' ? <h4 key={i}>{b.text}</h4> : b.type === 'list' ? <ul key={i}>{b.items!.map((item, n) => <li key={n}>{item}</li>)}</ul> : <p key={i}>{b.text}</p>) : <p>This board lists the role without a description, so the card links to the original posting.</p>}</div>
          <a href={s.applyUrl} target="_blank" rel="noopener noreferrer">Open the original posting <ArrowUpRight size={11} /></a>
        </details>)}</div></>}
        {report.ok && !added && (config?.canAdd
          ? <button type="button" className="add-source-confirm" disabled={busy !== null} onClick={add}>{busy === 'add' ? 'Starting…' : `Add ${report.source?.company ?? 'this source'} to the feed`}</button>
          : <p className="add-source-note">Adding straight from this page is not switched on yet.</p>)}
        {canInvestigate(report) && !added && (config?.canAdd
          ? <div className="add-source-ai"><p>None of the built-in readers can handle this link. The AI source investigator can open it in a browser, find where the roles come from and build a reader for it, using free models only.</p><button type="button" className="add-source-confirm" disabled={busy !== null} onClick={add}>{busy === 'add' ? 'Starting…' : 'Let the AI investigate and add it'}</button></div>
          : <p className="add-source-note">The AI source investigator is not switched on for this site yet.</p>)}
        {added && <p className="add-source-done" role="status">{added.message}</p>}
      </div>}
    </div>}
  </section>;
}
