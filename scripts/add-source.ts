// Checks a link and, when it passes, adds it to server/added-sources.json so
// the next refresh collects it. Run by the Add source workflow, or locally:
//   npm run add-source -- https://jobs.ashbyhq.com/acme --company "Acme"
// Pass --dry-run (or set SOURCE_CHECK_ONLY=true) to only print the report.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { createSafeGet } from '../server/safe-fetch';
import { SOURCES } from '../server/sources';
import { fulltimeBoards, probeSource, type ProbeReport } from '../server/source-probe';
import { investigate, type InvestigateResult } from '../server/investigator';
import { FreeAi } from '../server/free-ai';
import { createRecipeSend } from '../server/recipe';
import { robotsOkFor } from '../server/adapters';
import type { AddedSource } from '../server/sources';

const FILE = 'server/added-sources.json';

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

export function reportMarkdown(r: ProbeReport): string {
  const lines = [`## ${r.ok ? 'The link passed the check' : 'The link did not pass the check'}`, '', r.message, '', `Link: ${r.url}`];
  if (r.api) lines.push(`Public listing: ${r.api}`);
  lines.push('', '| Check | Result | Detail |', '| --- | --- | --- |');
  for (const c of r.checks) lines.push(`| ${c.name} | ${c.ok ? 'Passed' : 'Failed'} | ${c.detail.replace(/\|/g, '\\|')} |`);
  if (r.samples.length) {
    lines.push('', '### Sample roles as the feed will show them');
    for (const s of r.samples) {
      lines.push('', `**${s.title}** (${s.location}, ${s.employmentType}${s.pay ? `, ${s.pay}` : ''})${s.contract ? '' : '. Not contract work, so it stays out of the feed.'}`, '', s.description.slice(0, 600).replace(/\n+/g, ' / '), '', s.applyUrl);
    }
  }
  return lines.join('\n') + '\n';
}

export function investigationMarkdown(r: InvestigateResult, ai: FreeAi, spend: string): string {
  const lines = ['## AI source investigator', '', r.message, '', ...r.steps.map(s => `- ${s}`), ''];
  if (r.read?.jobs.length) {
    lines.push('### Sample roles the recipe read', '');
    for (const j of r.read.jobs.slice(0, 4)) lines.push(`- **${j.title}** (${j.location || 'no location'}, ${j.employmentType}) ${j.applyUrl}`);
    lines.push('');
  }
  if (r.source?.recipe) lines.push('### Saved recipe', '', '```json', JSON.stringify(r.source.recipe, null, 2), '```', '');
  lines.push(`AI calls: ${ai.calls.map(c => `${c.provider} ${c.model}${c.ok ? '' : ` (failed${c.note ? `, ${c.note.slice(0, 80)}` : ''})`}`).join(', ') || 'none'}.`, '', spend, '');
  return lines.join('\n');
}

async function save(source: AddedSource, replaceId?: string) {
  const list = JSON.parse(await readFile(FILE, 'utf8'));
  if (!Array.isArray(list)) throw new Error(`${FILE} must hold a list.`);
  const at = replaceId ? list.findIndex((x: AddedSource) => x.id === replaceId) : -1;
  if (at >= 0) list[at] = source; else list.push(source);
  await writeFile(FILE, JSON.stringify(list, null, 2) + '\n');
  console.log(`Added ${source.company} as ${source.id}.`);
}

async function output(source: AddedSource) {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `id=${source.id}\ncompany=${source.company.replace(/[\r\n]/g, ' ')}\n`);
}

/** Runs the AI investigator for a link the checks could not read. With
 * repairId it rebuilds that source's recipe in place, keeping its id. */
async function runInvestigator(url: string, company: string, country: string, dryRun: boolean, repairId?: string): Promise<boolean> {
  const ai = new FreeAi({ env: { OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY, GEMINI_MODEL: process.env.INVESTIGATOR_GEMINI_MODEL }, log: line => console.log(line) });
  if (!ai.available) { console.log('No OpenRouter or Gemini key is set, so the AI investigator is skipped.'); return false; }
  const { capturePage } = await import('./capture-page');
  let result: InvestigateResult;
  try {
    const existing = repairId ? SOURCES.filter(x => x.id !== repairId) : SOURCES;
    result = await investigate({ url, company, country }, { capture: capturePage, ai, send: createRecipeSend({ robots: robotsOkFor }), now: new Date().toISOString(), existing, log: line => console.log(line) });
    if (repairId && result.source) result = { ...result, source: { ...result.source, id: repairId, company, repairedAt: new Date().toISOString() } };
  } catch (error) {
    result = { ok: false, message: `The AI investigator stopped: ${(error as Error).message}`, steps: [] };
  }
  let spend: string;
  try {
    const check = await ai.confirmNoSpend();
    spend = check.checked ? `OpenRouter credits used this run: none (usage stayed at ${check.before}).` : 'OpenRouter was not used this run.';
  } catch (error) { spend = `Warning: ${(error as Error).message}`; result = { ...result, ok: false, source: undefined, message: `${result.message} The run was stopped because OpenRouter recorded spending.` }; }
  console.log(result.message);
  console.log(spend);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, investigationMarkdown(result, ai, spend));
  if (!result.ok || !result.source) return false;
  await output(result.source);
  if (!dryRun) await save(result.source, repairId);
  return true;
}

/** Rebuilds the recipe of a saved source that stopped returning roles. */
async function repair(id: string, dryRun: boolean): Promise<void> {
  const list = JSON.parse(await readFile(FILE, 'utf8')) as AddedSource[];
  const entry = list.find(x => x.id === id);
  if (!entry || entry.provider !== 'Recipe') { console.error(`${id} is not a recipe source.`); process.exit(1); }
  const fixed = await runInvestigator(entry.url, entry.company, entry.country, dryRun, id);
  if (fixed || dryRun) return;
  // Recording the attempt stops the refresh from asking again within a day.
  entry.repairedAt = new Date().toISOString();
  await writeFile(FILE, JSON.stringify(list, null, 2) + '\n');
  await output(entry);
  console.log(`The recipe for ${entry.company} could not be rebuilt. The attempt was recorded so it is retried tomorrow at the earliest.`);
}

async function main() {
  const args = process.argv.slice(2);
  const url = args.find(a => /^https?:\/\//i.test(a)) ?? process.env.SOURCE_URL ?? '';
  const company = option(args, '--company') ?? process.env.SOURCE_COMPANY ?? '';
  const country = option(args, '--country') ?? process.env.SOURCE_COUNTRY ?? '';
  const dryRun = args.includes('--dry-run') || process.env.SOURCE_CHECK_ONLY === 'true';
  const repairId = option(args, '--repair') ?? process.env.SOURCE_REPAIR_ID ?? '';
  if (repairId) return await repair(repairId, dryRun);
  if (!url) { console.error('Give the link to check, for example: npm run add-source -- https://jobs.ashbyhq.com/acme'); process.exit(1); }

  const report = await probeSource({ url, company, country }, { get: createSafeGet(), existing: SOURCES, boardsInUse: fulltimeBoards() });
  console.log(JSON.stringify({ ok: report.ok, message: report.message, source: report.source, api: report.api, totalRoles: report.totalRoles, contractRoles: report.contractRoles, describedRoles: report.describedRoles, checks: report.checks }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, reportMarkdown(report));
  if (report.ok && report.source) {
    await output(report.source);
    if (!dryRun) await save(report.source);
    annotate('notice', 'Added', `${report.source.company} passed every check and was added. Its roles appear on the site after the next refresh, in about 10 minutes.`);
    return;
  }
  // A link that is already a source, or that robots.txt, a sign-in or bot
  // protection rules out, is not something the AI should work around.
  const ruledOut = report.checks.some(c => !c.ok && /Not already a source|robots|Public https link|turned away/i.test(c.name));
  const investigateOn = process.env.SOURCE_INVESTIGATE !== 'false' && !args.includes('--no-ai');
  if (!ruledOut && investigateOn && await runInvestigator(url, company, country, dryRun)) {
    annotate('notice', 'Added', `${company || 'The source'} could not be read by the built-in readers, so the AI investigator built a reader for it. It passed and was added, and its roles appear after the next refresh.`);
    return;
  }
  annotate('error', 'Not added', ruledOut || !investigateOn ? report.message : `${report.message} The AI investigator also tried and could not find a reliable way to read the roles on this page.`);
  process.exit(2);
}

// The site shows these lines to the person who asked, as the outcome of their
// request. GitHub keeps them as annotations on the run.
function annotate(level: 'notice' | 'error', title: string, message: string) {
  if (!process.env.GITHUB_ACTIONS) return;
  const clean = message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::${level} title=${title}::${clean}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
