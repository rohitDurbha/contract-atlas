// Shared feed policy. Every listing, count, facet and adapter filter reads
// from here so the site never disagrees with itself about what is in scope.

// Roles posted within this many days are shown. Older roles stay out of the
// feed even when the source still lists them.
export const FEED_WINDOW_DAYS = 90;

// Rows older than this are deleted from the snapshot after each refresh.
// The extra month keeps first-seen dates stable for roles near the edge.
export const RETENTION_DAYS = FEED_WINDOW_DAYS + 30;

// Some boards advertise a few more listings than they show, so a collection can
// stay short of complete forever. When nearly the whole board was read, a role
// it has not listed for this many days is treated as closed.
export const NEARLY_COMPLETE_SHARE = 0.95;
export const UNSEEN_DAYS = 7;

const DAY_MS = 86_400_000;

export function nearlyComplete(retrieved: number | undefined, advertised: number | undefined): boolean {
  return !!advertised && retrieved !== undefined && retrieved / advertised >= NEARLY_COMPLETE_SHARE;
}

export function unseenCutoff(now: Date | string = new Date()): Date {
  return new Date(new Date(now).getTime() - UNSEEN_DAYS * DAY_MS);
}

export function feedCutoff(now: Date | string = new Date()): Date {
  return new Date(new Date(now).getTime() - FEED_WINDOW_DAYS * DAY_MS);
}

export function retentionCutoff(now: Date | string = new Date()): Date {
  return new Date(new Date(now).getTime() - RETENTION_DAYS * DAY_MS);
}

// Mixed staffing boards also post permanent and direct-hire roles. This is a
// contract feed, so those are dropped. Contract-to-hire style roles stay.
export const PERMANENT_TYPES = ['permanent placement', 'direct placement', 'direct hire', 'permanent', 'full time', 'full-time', 'perm'];

// Boards also join these labels, such as "Permanent/Direct Hire" or "Full-Time,
// Permanent". A label is permanent when nothing is left once every permanent
// term and separator is taken out, so "Full Time/Contract" and "Contract, perm
// possible" stay. Longer terms come first because "perm" is part of "permanent".
const SEPARATORS = ['/', ',', '|', '&', '-', ' '];

export function isPermanentRole(employmentType: string | null | undefined): boolean {
  const label = String(employmentType ?? '').trim().toLowerCase();
  return label !== '' && [...PERMANENT_TYPES, ...SEPARATORS].reduce((rest, term) => rest.replaceAll(term, ''), label) === '';
}

/** The same rule as SQL, for a jobs table prefix such as 'j.' or ''. */
export function permanentRoleSql(prefix = ''): string {
  const label = `lower(trim(coalesce(json_extract(${prefix}data,'$.employmentType'),'')))`;
  const rest = [...PERMANENT_TYPES, ...SEPARATORS].reduce((sql, term) => `replace(${sql},'${term}','')`, label);
  return `(${label}<>'' AND ${rest}='')`;
}

// Tundra files fixed-term openings under "Permanent/Direct Hire" and gives the
// length only in the title or the text, as in "12-month term" or "Contract for
// 1 year". Lengths of commercial agreements, such as a three-year term, are
// not matched.
const FIXED_TERM = /\b\d{1,2}[- ]months?[- ](?:fixed[- ])?(?:term|contract)\b|\bcontract for \d{1,2} (?:months?|years?)\b/i;

export function statesFixedTerm(...texts: string[]): boolean {
  return texts.some(text => FIXED_TERM.test(text));
}

// GitHub drops many scheduled runs when its queue is busy, so the refresh
// workflow tries its backup schedule four times an hour at these minutes. A
// try steps aside when the published snapshot holds a run that started within
// the step-aside window, so the feed refreshes about once an hour whether or
// not the Cloudflare dispatcher is deployed.
export const REFRESH_SLOT_MINUTES = [8, 23, 38, 53] as const;
export const REFRESH_STEP_ASIDE_MINUTES = 50;

// The first backup slot at which a refresh would actually run, given when the
// last published run started. It never answers with the current moment, so an
// overdue refresh shows the next real try.
export function nextRefreshWindow(lastStartedAt: string, now: number = Date.now()): string {
  const earliest = Math.max(Date.parse(lastStartedAt) + REFRESH_STEP_ASIDE_MINUTES * 60_000, now);
  const hour = new Date(earliest);
  hour.setUTCMinutes(0, 0, 0);
  for (let offset = 0; offset < 2; offset++) {
    for (const minute of REFRESH_SLOT_MINUTES) {
      const slot = hour.getTime() + offset * 3_600_000 + minute * 60_000;
      if (slot >= earliest) return new Date(slot).toISOString();
    }
  }
  throw new Error('No refresh slot found within two hours.');
}
