// The fetch the link checker uses. Links come from people, so every hop is
// checked before it is requested. Each URL must pass linkProblem, its host
// must resolve only to public addresses, and redirects are followed by hand
// (at most five) so a public page cannot bounce the request to a private one.
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { FetchError } from './adapters.js';
import { linkProblem } from './source-probe.js';

export type Lookup = (host: string) => Promise<string[]>;
const defaultLookup: Lookup = async host => (await dnsLookup(host, { all: true, verbatim: true })).map(a => a.address);
const MAX_REDIRECTS = 5;
const MAX_BYTES = 8_000_000;

function v4Private(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 168 || (b === 0 && ip.startsWith('192.0.0.'))))
    || (a === 198 && (b === 18 || b === 19));
}

/** True for loopback, private, link-local, carrier-grade NAT, multicast and
 * other addresses that are not on the public internet. */
export function privateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return v4Private(ip);
  if (kind !== 6) return true;
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/) ?? v6.match(/^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]);
  return v6 === '::' || v6 === '::1' || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith('ff') || v6.startsWith('::ffff:') || v6.startsWith('64:ff9b:');
}

export async function assertPublicUrl(raw: string, lookup: Lookup = defaultLookup): Promise<URL> {
  const problem = linkProblem(raw);
  if (problem) throw new Error(problem);
  const url = new URL(raw);
  let addresses: string[];
  try { addresses = await lookup(url.hostname); } catch { throw new Error(`The site ${url.hostname} could not be found.`); }
  if (!addresses.length || addresses.some(privateAddress)) throw new Error(`The site ${url.hostname} points to a private network address.`);
  return url;
}

export function createSafeGet(options: { lookup?: Lookup; fetch?: typeof fetch; timeoutMs?: number } = {}) {
  const lookup = options.lookup ?? defaultLookup;
  const doFetch = options.fetch ?? fetch;
  // A POST is only the search request some boards (Workday) list roles with.
  return async function safeGet(raw: string, init?: { method: 'POST'; body: string }): Promise<string> {
    let current = raw;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = await assertPublicUrl(current, lookup);
      const response = await doFetch(url.href, {
        redirect: 'manual',
        ...(init ? { method: 'POST', body: init.body } : {}),
        headers: { 'User-Agent': 'ContractAtlas/1.0 (public contract job aggregator)', Accept: 'application/json,text/html;q=0.9', ...(init ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(options.timeoutMs ?? 9000),
      });
      if (response.status >= 300 && response.status < 400) {
        // A search request is never sent on to another address.
        if (init) throw new FetchError(response.status, `The search request was redirected (HTTP ${response.status}).`);
        const location = response.headers.get('location');
        if (!location) throw new FetchError(response.status, `Public source returned HTTP ${response.status} without a location.`);
        current = new URL(location, url).href;
        continue;
      }
      if (!response.ok) throw new FetchError(response.status, `Public source returned HTTP ${response.status}.`);
      const body = await response.text();
      if (body.length > MAX_BYTES) throw new Error('Response exceeded the collection size limit.');
      return body;
    }
    throw new Error('The link redirected too many times.');
  };
}
