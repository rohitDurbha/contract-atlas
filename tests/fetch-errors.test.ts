import { afterEach, describe, it, expect, vi } from 'vitest';
import { collectSource, describeError } from '../server/adapters';
import { SOURCES } from '../server/sources';
import { resolveCompany, type StartupCompany } from '../server/startups/collect';

// Node's fetch rejects with a bare "fetch failed" and hides the reason in
// error.cause, so a source such as Enbridge showed nothing useful when it failed.
const dnsFailure = (host: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', hostname: host, syscall: 'getaddrinfo' }) });

afterEach(() => vi.unstubAllGlobals());

describe('describeError', () => {
  it('names the network cause and host behind a bare fetch failure', () => {
    expect(describeError(dnsFailure('pnc.talentnet.community'))).toBe('fetch failed (host not found, ENOTFOUND pnc.talentnet.community)');
  });

  it('reads a refused connection wrapped in an AggregateError', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 443 });
    const error = new TypeError('fetch failed', { cause: new AggregateError([refused], 'all attempts failed') });
    expect(describeError(error)).toBe('fetch failed (connection refused, ECONNREFUSED 10.0.0.1:443)');
  });

  it('explains certificate problems and keeps unknown codes as they are', () => {
    const cert = new TypeError('fetch failed', { cause: Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }) });
    expect(describeError(cert)).toBe('fetch failed (certificate expired, CERT_HAS_EXPIRED)');
    const odd = new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_WEIRD' }) });
    expect(describeError(odd)).toBe('fetch failed (other side closed, UND_ERR_WEIRD)');
    const bare = new TypeError('fetch failed', { cause: new Error('socket hang up') });
    expect(describeError(bare)).toBe('fetch failed (socket hang up)');
  });

  it('says a request timed out instead of repeating the abort text', () => {
    expect(describeError(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe('Request timed out.');
    const wrapped = new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
    expect(describeError(wrapped)).toBe('fetch failed (connection timed out, UND_ERR_CONNECT_TIMEOUT)');
  });

  it('leaves ordinary errors alone and falls back for non errors', () => {
    expect(describeError(new Error('Public source returned HTTP 530.'))).toBe('Public source returned HTTP 530.');
    expect(describeError('boom')).toBe('boom');
    expect(describeError(undefined, 'Collection failed.')).toBe('Collection failed.');
    expect(describeError(new Error('x'.repeat(300))).length).toBe(200);
  });
});

describe('collector error messages', () => {
  it('stores the network cause for a contract source that cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { throw dnsFailure(new URL(url).hostname); }));
    const meta = SOURCES.find(s => s.id === 'meta')!;
    const result = await collectSource(meta, '2026-12-06T00:00:00.000Z');
    expect(result.status).toBe('error');
    expect(result.message).toBe(`fetch failed (host not found, ENOTFOUND ${new URL(meta.url).hostname})`);
  });

  it('stores the network cause for a startup board named in the seed', async () => {
    const get = async (url: string): Promise<string> => { throw dnsFailure(new URL(url).hostname); };
    const acme: StartupCompany = { id: 'acme', name: 'Acme', focus: '', location: '', ats: 'ashby', board: 'acme', noGuess: true };
    expect((await resolveCompany(acme, get)).message).toContain('did not answer (fetch failed (host not found, ENOTFOUND api.ashbyhq.com))');
  });
});
