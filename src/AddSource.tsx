import { useEffect, useState, type FormEvent } from 'react';
import { ArrowUpRight, Check, ChevronDown, Plus, X } from 'lucide-react';
import { descriptionBlocks } from './description';
import { WORKFLOW_URL, canInvestigate, reportCounts, savePasscode, savedPasscode, sourceLabel, submitBody, type ProbeReport } from './addSource';

type Config = { enabled: boolean; canAdd: boolean };
async function post<T>(path: string, body: string): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const d = await r.json().catch(() => ({ error: `The service answered HTTP ${r.status}.` })) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || `The service answered HTTP ${r.status}.`);
  return d;
}

/** The Add a source panel at the top of the source directory. A link is
 * checked on the site first, then added through the GitHub workflow. */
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
  const [added, setAdded] = useState<{ message: string; runsUrl: string } | null>(null);

  useEffect(() => {
    if (!open || config) return;
    fetch('/api/sources/submit').then(r => r.ok ? r.json() : { enabled: false, canAdd: false }).then(setConfig).catch(() => setConfig({ enabled: false, canAdd: false }));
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
      const result = await post<{ message: string; runsUrl: string }>('/api/sources/add', submitBody({ ...fields(), company: company || report?.source?.company || '' }));
      setAdded(report?.ok ? result : { ...result, message: 'The AI source investigator has started. It opens the page in a browser, works out where the roles come from and writes a recipe for reading them, using free models only. If the recipe checks out, the source is added and the feed refreshes, which takes about 10 to 15 minutes. The run on GitHub explains the outcome either way.' });
    }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(null); }
  }

  return <section className={open ? 'add-source open' : 'add-source'} aria-labelledby="add-source-title">
    <button type="button" className="add-source-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="add-source-icon"><Plus size={16} /></span>
      <span><strong id="add-source-title">Add a source</strong><small>Paste a job board or careers page link. Contract Atlas checks whether it can read the roles before adding it.</small></span>
      <ChevronDown size={16} className="add-source-chevron" />
    </button>
    {open && <div className="add-source-body">
      {config && !config.enabled && <p className="add-source-note">Adding sources from this page needs a passcode set in Vercel (SOURCE_SUBMIT_PASSCODE). You can always use the <a href={WORKFLOW_URL} target="_blank" rel="noopener noreferrer">Add source workflow on GitHub</a> instead.</p>}
      <form onSubmit={check} className="add-source-form">
        <label className="wide"><span className="field-name">Link</span><input type="url" required placeholder="https://jobs.ashbyhq.com/company or a careers page" value={url} onChange={e => setUrl(e.target.value)} /></label>
        <label><span className="field-name">Company <em>(optional)</em></span><input placeholder="Read from the board" value={company} maxLength={80} onChange={e => setCompany(e.target.value)} /></label>
        <label><span className="field-name">Country or region <em>(optional)</em></span><input placeholder="US" value={country} maxLength={40} onChange={e => setCountry(e.target.value)} /></label>
        <label><span className="field-name">Passcode</span><input type="password" required autoComplete="current-password" value={passcode} onChange={e => setPasscode(e.target.value)} /></label>
        <button type="submit" className="add-source-check" disabled={busy !== null || config?.enabled === false}>{busy === 'check' ? 'Checking the link…' : 'Check link'}</button>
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
          : <p className="add-source-note">To add it, run the <a href={WORKFLOW_URL} target="_blank" rel="noopener noreferrer">Add source workflow</a> with this link. Adding straight from this page also needs GITHUB_DISPATCH_TOKEN in Vercel.</p>)}
        {canInvestigate(report) && !added && (config?.canAdd
          ? <div className="add-source-ai"><p>None of the built-in readers can handle this link. The AI source investigator can open it in a browser, find where the roles come from and build a reader for it, using free models only.</p><button type="button" className="add-source-confirm" disabled={busy !== null} onClick={add}>{busy === 'add' ? 'Starting…' : 'Let the AI investigate and add it'}</button></div>
          : <p className="add-source-note">The AI source investigator can try this link from the <a href={WORKFLOW_URL} target="_blank" rel="noopener noreferrer">Add source workflow</a>. Starting it from this page needs GITHUB_DISPATCH_TOKEN in Vercel.</p>)}
        {added && <p className="add-source-done" role="status">{added.message} <a href={added.runsUrl} target="_blank" rel="noopener noreferrer">Follow it on GitHub <ArrowUpRight size={11} /></a></p>}
      </div>}
    </div>}
  </section>;
}
