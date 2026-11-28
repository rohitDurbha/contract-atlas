import { useRef, useState, type ReactNode } from 'react';
import { FileText, LockKeyhole, Sparkles, Upload, X } from 'lucide-react';
import type { Feed, Job } from './types';
import { RESUME_MATCHES, RESUME_MIN_CHARS, RESUME_MAX_CHARS, chunkResume, decodePack, rankRoles, resumeVector, skillOverlap, topGaps, type ResumeResult, type RoleVectorPack, type RoleVectors } from './resumeMatch';
import { loadBrowserEmbedder, type LoadStage } from './resumeEmbedder';
import { RESUME_FILE_TYPES, readResumeFile } from './resumeFile';

type Phase = 'idle' | 'reading' | LoadStage | 'ranking' | 'done' | 'error';
const PHASE_TEXT: Partial<Record<Phase, string>> = {
  reading: 'Reading your resume on this device…',
  runtime: 'Starting the matching engine…',
  model: 'Loading the matching model (about 33 MB, cached after the first visit)…',
  ready: 'Reading your resume with the model…',
  ranking: 'Ranking current roles…',
};

let vectorsPromise: Promise<RoleVectors> | null = null;
function roleVectors(): Promise<RoleVectors> {
  vectorsPromise ??= fetch('/api/role-vectors')
    .then(async r => { if (!r.ok) throw new Error(`Role vectors answered HTTP ${r.status}.`); return decodePack(await r.json() as RoleVectorPack); })
    .catch(error => { vectorsPromise = null; throw error; });
  return vectorsPromise;
}

export default function ResumeMatch({ renderJob }: { renderJob: (job: Job) => ReactNode }) {
  const [text, setText] = useState(''), [fileName, setFileName] = useState('');
  const [phase, setPhase] = useState<Phase>('idle'), [error, setError] = useState('');
  const [results, setResults] = useState<ResumeResult[]>([]), [compared, setCompared] = useState(0), [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = !['idle', 'done', 'error'].includes(phase);

  async function takeFile(file: File | undefined) {
    if (!file) return;
    setError(''); setPhase('reading');
    try {
      const read = await readResumeFile(file);
      setText(read.slice(0, RESUME_MAX_CHARS)); setFileName(file.name); setPhase('idle');
    } catch (e) { setError((e as Error).message); setPhase('error'); }
  }

  async function match() {
    const chunks = chunkResume(text);
    if (chunks.join(' ').length < RESUME_MIN_CHARS) { setError(`Add a little more of your resume. At least ${RESUME_MIN_CHARS} characters are needed.`); setPhase('error'); return; }
    setError(''); setResults([]);
    try {
      const [roles, embedder] = await Promise.all([roleVectors(), loadBrowserEmbedder(stage => setPhase(stage))]);
      setPhase('ready');
      const vector = resumeVector(await embedder.embed(chunks));
      if (vector.length !== roles.dimensions) throw new Error('The resume model and the stored role vectors have different sizes.');
      setPhase('ranking');
      const ranked = rankRoles(vector, roles, RESUME_MATCHES);
      const params = new URLSearchParams();
      ranked.forEach(r => params.append('id', r.id));
      const response = await fetch(`/api/jobs?${params}`);
      if (!response.ok) throw new Error(`The matching roles could not load (HTTP ${response.status}).`);
      const feed = await response.json() as Feed;
      const byId = new Map(feed.jobs.map(job => [job.id, job]));
      setResults(ranked.flatMap(r => {
        const job = byId.get(r.id);
        return job ? [{ job: { ...job, similarity: r.similarity }, ...skillOverlap(text, job.skills) }] : [];
      }));
      setCompared(roles.ids.length);
      setPhase('done');
    } catch (e) { setError((e as Error).message || 'The match could not finish. Try again.'); setPhase('error'); }
  }

  const gaps = topGaps(results);
  return <section className="resume-match">
    <div className="resume-privacy"><LockKeyhole size={16}/><p>Your resume stays on this device. The model runs in your browser, and only the public role list is downloaded.</p></div>
    <div className={`resume-drop ${dragging ? 'dragging' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); takeFile(e.dataTransfer.files[0]); }}>
      <Upload size={22}/>
      <div><strong>Drop your resume here</strong><span>PDF, .txt or .md. You can also paste the text below.</span></div>
      <button type="button" onClick={() => input.current?.click()} disabled={busy}><FileText size={15}/>Choose a file</button>
      <input ref={input} type="file" accept={RESUME_FILE_TYPES} hidden onChange={e => { takeFile(e.target.files?.[0]); e.target.value = ''; }}/>
    </div>
    {fileName && <p className="resume-file"><FileText size={14}/>{fileName}<button type="button" aria-label="Clear resume" onClick={() => { setText(''); setFileName(''); setResults([]); setPhase('idle'); }}><X size={13}/></button></p>}
    <label className="resume-text"><span>Resume text</span>
      <textarea value={text} maxLength={RESUME_MAX_CHARS} rows={8} placeholder="Paste your resume, or the parts about your experience and skills." onChange={e => setText(e.target.value)}/>
      <small>{text.length.toLocaleString()} / {RESUME_MAX_CHARS.toLocaleString()} characters</small>
    </label>
    <div className="resume-actions">
      <button type="button" className="resume-go" disabled={busy || !text.trim()} onClick={match}><Sparkles size={16}/>{busy ? 'Matching…' : 'Find matching roles'}</button>
      {busy && <p className="search-status semantic" role="status">{PHASE_TEXT[phase]}</p>}
      {phase === 'error' && <p className="search-status fallback" role="alert">{error}</p>}
    </div>
    {phase === 'done' && <>
      <p className="search-status semantic" role="status"><Sparkles size={14}/>The {results.length} closest of {compared.toLocaleString()} current roles, ordered by how closely each matches your resume.</p>
      {gaps.length > 0 && <div className="resume-gaps"><strong>Skills these roles ask for that your resume does not mention</strong><div>{gaps.map(g => <span key={g.skill}>{g.skill}<small>{g.roles}</small></span>)}</div></div>}
      <div className="resume-results">{results.map(r => <div key={r.job.id} className="resume-result">
        {renderJob(r.job)}
        {(r.matched.length > 0 || r.missing.length > 0) && <p className="resume-skills">{r.matched.length > 0 && <span>On your resume: {r.matched.slice(0, 6).join(', ')}</span>}{r.missing.length > 0 && <span>Not mentioned: {r.missing.slice(0, 6).join(', ')}</span>}</p>}
      </div>)}</div>
    </>}
  </section>;
}
