// The trends page. Loaded on demand from App, so Recharts only downloads when
// someone opens it.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Scatter, ComposedChart } from 'recharts';
import { ArrowDownRight, ArrowUpRight, Minus, Plus } from 'lucide-react';
import type { MarketTrends } from '../server/trends';
import type { StoredSummary } from '../server/market-summary';
import { DEFAULT_TREND_WEEKS, MOMENTUM_MIN_WEEKS, TREND_WEEK_OPTIONS, mainPay, money, payByCategory, skillBasis, skillSeries, trendsQuery, volumeSeries, weekLabel, type Momentum } from './trendsView';

const INK = 'var(--chart-ink)', SOFT = 'var(--chart-soft)', GRID = 'var(--chart-grid)', AXIS = { fontSize: 11, fill: 'var(--chart-axis)' };
const tooltipStyle = { fontSize: 12, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--paper)', color: 'inherit' };

async function fetchTrends(query: string): Promise<MarketTrends> {
  const response = await fetch(`/api/trends?${query}`);
  if (!response.ok) throw new Error(`Trends answered HTTP ${response.status}.`);
  return response.json() as Promise<MarketTrends>;
}

async function fetchSummary(): Promise<StoredSummary | null> {
  const response = await fetch('/api/market-summary');
  if (!response.ok) return null;
  return response.json() as Promise<StoredSummary | null>;
}

// The weekly note is written from the full eight week figures during the
// refresh, so it is shown above the filters and does not change with them.
function WeeklyNote() {
  const note = useQuery({ queryKey: ['market-summary'], queryFn: fetchSummary, staleTime: 10 * 60_000 });
  if (!note.data) return null;
  const n = note.data;
  return <section className="weekly-note" aria-labelledby="weekly-note-title">
    <div className="weekly-note-label">Weekly market note · week of {weekLabel(n.weekStart)}</div>
    <h2 id="weekly-note-title">{n.headline}</h2>
    {n.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
    <small>Written by {n.model} from the last eight weeks of figures on this page. Every number in it is checked against those figures before it is published.</small>
  </section>;
}

const MOMENTUM: Record<Momentum, { text: string; icon: typeof Minus }> = {
  rising: { text: 'Rising', icon: ArrowUpRight },
  falling: { text: 'Cooling', icon: ArrowDownRight },
  new: { text: 'New', icon: Plus },
  steady: { text: 'Steady', icon: Minus },
};

export default function Trends() {
  const [weeks, setWeeks] = useState<number>(DEFAULT_TREND_WEEKS), [category, setCategory] = useState('');
  const query = trendsQuery(weeks, category);
  const trends = useQuery({ queryKey: ['trends', query], queryFn: () => fetchTrends(query), placeholderData: previous => previous });
  // The category list comes from the unfiltered answer, so picking one never empties the menu.
  const all = useQuery({ queryKey: ['trends', trendsQuery(DEFAULT_TREND_WEEKS, '')], queryFn: () => fetchTrends(trendsQuery(DEFAULT_TREND_WEEKS, '')) });

  if (trends.isError) return <p className="trends-message" role="alert">{(trends.error as Error).message} Try again shortly.</p>;
  if (!trends.data) return <p className="trends-message" role="status">Loading market trends…</p>;
  const t = trends.data, volume = volumeSeries(t), skills = skillSeries(t), pay = payByCategory(t), overall = mainPay(t);

  return <div className={trends.isFetching ? 'trends updating' : 'trends'}>
    <WeeklyNote />
    <div className="trends-toolbar">
      <div className="search-mode" role="group" aria-label="Time window">{TREND_WEEK_OPTIONS.map(w => <button key={w} className={weeks === w ? 'active' : ''} aria-pressed={weeks === w} onClick={() => setWeeks(w)}>{w === 13 ? 'Last 90 days' : `Last ${w} weeks`}</button>)}</div>
      <select className="filter-select trends-category" value={category} onChange={e => setCategory(e.target.value)} aria-label="Filter trends by category">
        <option value="">All categories</option>
        {(all.data?.categories ?? t.categories).map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
      </select>
    </div>

    <div className="source-summary trends-summary">
      <div><strong>{t.totals.roles}</strong><span>Roles posted</span></div>
      <div><strong>{t.totals.companies}</strong><span>Companies hiring</span></div>
      <div><strong>{t.totals.withHourlyPay}</strong><span>List an hourly rate</span></div>
      <div><strong>{overall ? money(overall.median, overall.currency) : '—'}</strong><span>Median hourly rate{overall && overall.currency !== 'USD' ? ` (${overall.currency})` : ''}</span></div>
    </div>

    {t.totals.roles === 0 ? <p className="trends-message">No roles were posted in this window.</p> : <div className="trends-grid">
      <section className="trend-panel wide" aria-labelledby="trend-volume">
        <h2 id="trend-volume">Posting volume by week</h2>
        <p>New roles each week, counted by the Monday the week starts. The first and last weeks can be partial.</p>
        <div className="trend-chart"><ResponsiveContainer width="100%" height={240}>
          <BarChart data={volume} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
            <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'var(--chart-grid)' }} />
            <Bar dataKey="roles" name="Roles posted" fill={INK} radius={[3, 3, 0, 0]} />
            <Bar dataKey="withHourlyPay" name="With an hourly rate" fill={SOFT} radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer></div>
      </section>

      <section className="trend-panel" aria-labelledby="trend-skills">
        <h2 id="trend-skills">Skills in demand</h2>
        <p>{skillBasis(t)}{t.window.weeks >= MOMENTUM_MIN_WEEKS ? ' The label compares its share of roles in the last four weeks with the four before.' : ' Pick eight weeks or more to see which skills are rising or cooling.'}</p>
        <ol className="skill-list">{skills.map(s => { const m = s.momentum ? MOMENTUM[s.momentum] : null, Icon = m?.icon; return <li key={s.name} className={m ? '' : 'no-momentum'}>
          <span className="skill-name">{s.name}</span>
          <span className="skill-bar" aria-hidden="true"><span style={{ width: `${s.barPct}%` }} /></span>
          <span className="skill-share">{s.sharePct}%</span>
          {m && Icon && <span className={`skill-momentum ${s.momentum}`} title={`${s.recent} roles in the last four weeks, ${s.prior} in the four before`}><Icon size={12} />{m.text}</span>}
        </li>; })}</ol>
      </section>

      <section className="trend-panel" aria-labelledby="trend-rate">
        <h2 id="trend-rate">Average hourly rate by week</h2>
        <p>Mean of the listed hourly midpoints in US dollars, for weeks with at least one rate.</p>
        <div className="trend-chart"><ResponsiveContainer width="100%" height={240}>
          <LineChart data={volume.filter(v => v.avgHourlyUsd != null)} margin={{ top: 8, right: 12, left: -6, bottom: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
            <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={v => `$${v}`} domain={['auto', 'auto']} />
            <Tooltip contentStyle={tooltipStyle} formatter={v => [money(Number(v)), 'Average rate']} />
            <Line type="monotone" dataKey="avgHourlyUsd" name="Average rate" stroke={INK} strokeWidth={2} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer></div>
      </section>

      <section className="trend-panel wide" aria-labelledby="trend-pay">
        <h2 id="trend-pay">Hourly pay ranges by category</h2>
        <p>The bar spans the middle half of listed US dollar rates and the dot marks the median. Categories with fewer than three listed rates are left out.</p>
        {pay.length ? <div className="trend-chart"><ResponsiveContainer width="100%" height={Math.max(140, pay.length * 38 + 40)}>
          <ComposedChart layout="vertical" data={pay} margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid stroke={GRID} horizontal={false} />
            <XAxis type="number" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} tickFormatter={v => `$${v}`} domain={[0, 'auto']} />
            <YAxis type="category" dataKey="category" width={128} tick={AXIS} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => Array.isArray(v) ? [`${money(Number(v[0]))} to ${money(Number(v[1]))}`, 'Middle half'] : [money(Number(v)), String(name)]} />
            <Bar dataKey="band" name="Middle half" fill={SOFT} barSize={14} radius={3} />
            <Scatter dataKey="median" name="Median" fill={INK} />
          </ComposedChart>
        </ResponsiveContainer></div> : <p className="trends-message">Not enough listed hourly rates in this window to chart.</p>}
      </section>
    </div>}
    <ul className="trends-notes">{t.notes.map(n => <li key={n}>{n}</li>)}</ul>
  </div>;
}
