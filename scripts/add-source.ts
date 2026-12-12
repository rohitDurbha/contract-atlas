// Checks a link and, when it passes, adds it to server/added-sources.json so
// the next refresh collects it. Run by the Add source workflow, or locally:
//   npm run add-source -- https://jobs.ashbyhq.com/acme --company "Acme"
// Pass --dry-run (or set SOURCE_CHECK_ONLY=true) to only print the report.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { createSafeGet } from '../server/safe-fetch';
import { SOURCES } from '../server/sources';
import { probeSource, type ProbeReport } from '../server/source-probe';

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

async function main() {
  const args = process.argv.slice(2);
  const url = args.find(a => /^https?:\/\//i.test(a)) ?? process.env.SOURCE_URL ?? '';
  const company = option(args, '--company') ?? process.env.SOURCE_COMPANY ?? '';
  const country = option(args, '--country') ?? process.env.SOURCE_COUNTRY ?? '';
  const dryRun = args.includes('--dry-run') || process.env.SOURCE_CHECK_ONLY === 'true';
  if (!url) { console.error('Give the link to check, for example: npm run add-source -- https://jobs.ashbyhq.com/acme'); process.exit(1); }

  const report = await probeSource({ url, company, country }, { get: createSafeGet(), existing: SOURCES });
  console.log(JSON.stringify({ ok: report.ok, message: report.message, source: report.source, api: report.api, totalRoles: report.totalRoles, contractRoles: report.contractRoles, describedRoles: report.describedRoles, checks: report.checks }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, reportMarkdown(report));
  if (process.env.GITHUB_OUTPUT && report.source) await appendFile(process.env.GITHUB_OUTPUT, `id=${report.source.id}\ncompany=${report.source.company.replace(/[\r\n]/g, ' ')}\n`);
  if (!report.ok) process.exit(2);
  if (dryRun) return;
  const list = JSON.parse(await readFile(FILE, 'utf8'));
  if (!Array.isArray(list)) throw new Error(`${FILE} must hold a list.`);
  list.push(report.source);
  await writeFile(FILE, JSON.stringify(list, null, 2) + '\n');
  console.log(`Added ${report.source!.company} as ${report.source!.id}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
