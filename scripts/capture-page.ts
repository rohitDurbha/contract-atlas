// Opens a page in a headless browser and records what it loads, for the AI
// source investigator. Only the Add source workflow uses this, so Playwright
// never reaches the website bundle. The browser honours robots.txt for the
// page itself, sends no cookies from anyone, and keeps at most 40 responses.
import { chromium } from 'playwright';
import { fetchPublic, robotsOkFor } from '../server/adapters';
import { assertPublicUrl } from '../server/safe-fetch';
import { createRecipeSend, listMcpTools } from '../server/recipe';
import type { CapturedResponse, Evidence } from '../server/investigator';

const MAX_RESPONSES = 40;
const MAX_BODY = 2_000_000;
const SECRET_PARAM = /[?&](?:api[_-]?key|apikey|key|token|access_token|auth|signature|sig)=/i;

export async function capturePage(url: string): Promise<Evidence> {
  await assertPublicUrl(url);
  if (!(await robotsOkFor(url))) throw new Error('robots.txt does not allow automated reading of this page.');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome Safari/537.36 ContractAtlas/1.0 (public contract job aggregator)', viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();
    const responses: CapturedResponse[] = [];
    const pending: Promise<void>[] = [];
    page.on('response', response => {
      const request = response.request();
      const type = request.resourceType();
      const contentType = response.headers()['content-type'] ?? '';
      if (!['xhr', 'fetch', 'document'].includes(type) || !/json|xml|rss|html|text\/plain/i.test(contentType)) return;
      if (responses.length + pending.length >= MAX_RESPONSES) return;
      pending.push((async () => {
        try {
          const body = await response.text();
          if (body.length > MAX_BODY) return;
          const headers = request.headers();
          responses.push({ url: response.url(), method: request.method(), status: response.status(), contentType, postData: request.postData() ?? undefined, usedAuth: !!headers.authorization || !!headers['x-api-key'] || SECRET_PARAM.test(response.url()), body });
        } catch { /* bodies of redirects and aborted requests are skipped */ }
      })());
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 4000);
      await page.waitForTimeout(1200);
    }
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    await Promise.all(pending);
    const title = await page.title();
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    const links = await page.$$eval('a[href]', as => as.slice(0, 400).map(a => ({ href: (a as HTMLAnchorElement).href, text: (a.textContent ?? '').replace(/\s+/g, ' ').trim() })));
    const finalUrl = page.url();
    let llms: string | undefined;
    try { const t = await fetchPublic(`${new URL(url).origin}/llms.txt`); if (!/<html/i.test(t)) llms = t.slice(0, 6000); } catch { /* most sites have none */ }
    // Job servers the company itself names for AI tools in its llms.txt.
    const mcp: NonNullable<Evidence['mcp']> = [];
    for (const server of [...new Set((llms ?? '').match(/https:\/\/[^\s)>\]"']*mcp[^\s)>\]"']*/gi) ?? [])].slice(0, 2)) {
      try {
        const tools = await listMcpTools(server);
        // One small call to the main search tool, so the model sees the shape
        // of real results and not only the input schema.
        const search = tools.find(t => /search.*(?:job|posting)|(?:job|posting).*search/i.test(t.name)) ?? tools.find(t => /search|list_(?:jobs|postings)/i.test(t.name) && !/locations|markets|industries|practices|categories/i.test(t.name));
        let sample: { tool: string; arguments: Record<string, unknown>; result: string } | undefined;
        if (search) {
          const props = (search.inputSchema as any)?.properties ?? {};
          const args: Record<string, unknown> = 'limit' in props ? { limit: 3 } : 'pageSize' in props ? { pageSize: 3 } : {};
          try { sample = { tool: search.name, arguments: args, result: (await createRecipeSend()({ url: server, method: 'POST', mcp: { tool: search.name, arguments: args } })).slice(0, 20_000) }; } catch { /* the tools list is still useful */ }
        }
        mcp.push({ url: server, tools, sample });
      } catch { /* not a reachable MCP server */ }
    }
    return { pageUrl: url, finalUrl, title, text: text.slice(0, 20_000), links, responses, llms, mcp };
  } finally {
    await browser.close();
  }
}
