# Nautilus

Your job navigator. Nautilus (formerly Contract Atlas) is a searchable feed of technical contract roles collected from the public job boards that large companies use for their contingent workforce. It pulls listings from 43 portals across TalentNet, Magnit, KellyOCG, Raise, Insight Global, INSPYR and Tundra, cleans them up, and publishes a fresh snapshot every hour.

You can browse the live feed at **https://contract-atlas-amber.vercel.app**.

## What it does

- Lists software, data, AI and research contract roles that were posted within the last 90 days.
- Leaves out permanent and direct hire roles that mixed staffing boards publish next to their contract work.
- Shows a single listing when a company reposts the same opening under several requisition IDs.
- Offers search, filters for company, category, work mode and country, sorting by date or pay, and saved roles that stay on the visitor's own device.
- Adds contract roles found on the Ashby, Greenhouse and Lever boards that the Full-time tab reads, as long as each one is technical and based in the United States or remote.
- Comes in a light theme and a dark theme. The site follows the system setting on a first visit and then remembers the choice on that device.
- Keeps each page, search and filter in the address, so a refreshed or shared link opens the same view.
- Reports the health of every source, including whether its last collection was complete or only partial.
- Has a separate StartupAtlas tab that lists every open role, including full-time work, at 122 fast-growing startups without mixing them into the contract feed.
- Has a "Describe the role" search mode where a visitor writes the work they want in plain words and roles are ordered by how close their meaning is, using small local embeddings with no API key.
- Has a Match my resume page where a visitor drops a PDF or text resume and every current role is ranked by how closely it matches. The model runs in the browser, so the resume never leaves the device.
- Has a Market trends page at `/trends` with charts of weekly posting volume, the most requested skills and whether each is rising or cooling, the average listed hourly rate by week, and hourly pay ranges by category.
- Adds skills, seniority, a plain job title and the work mode to each role with a free LLM tier during the refresh, so the site itself never calls a model.
- Marks sources that were read successfully but have no open roles right now with a "No open roles" badge. They are counted on their own rather than as loaded feeds, and the source directory has a button that hides or shows them. Every source is shown by default, and the choice resets when the page reloads.

Every listing comes from a real public posting. The collector respects robots.txt, login walls and access restrictions, and it never invents or generates job data.

## Screenshots

These were taken from a local build of the Dec 2, 2026 snapshot.

![The contract feed with its search box and source health](docs/screenshots/feed.png)

![The Market trends page with the weekly market note](docs/screenshots/trends.png)

![The StartupAtlas tab](docs/screenshots/startups.png)

<img src="docs/screenshots/feed-phone.png" alt="The contract feed on a phone" width="320">

## How it works

| Piece | What it uses |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS and TanStack Query |
| API | Hono running as a Vercel Node.js function |
| Data | A read-only SQLite snapshot in `data/atlas.sqlite` and the pay model coefficients in `data/pay-model.json`, both shipped with the function |
| Collector | TypeScript source adapters that run in GitHub Actions |
| Scheduler | GitHub Actions cron with a Cloudflare Worker that starts runs on time |
| Hosting | Vercel Hobby with the included `vercel.app` domain |

The refresh workflow in `.github/workflows/refresh.yml` collects every source, verifies the database, commits the new snapshot and deploys it to Vercel. Visitors keep seeing the previous deployment until the new one passes its checks. After each run the collector deletes closed, expired and out of scope rows so the committed snapshot stays small.

The workflow runs in three situations.

1. Every hour, started by the Full-time workflow when it finishes. The Cloudflare dispatcher in `dispatcher/` starts that workflow on time, because GitHub often skips scheduled runs when it is busy.
2. On every push to `main` that changes code, so each fix is tested and goes live within a few minutes.
3. By hand from the Actions tab whenever a manual refresh is needed.

Pushes that only change Markdown files or the snapshot do not start a deploy. Vercel's own Git integration is turned off in `vercel.json`, so the site never builds twice.

## Running it locally

Local development needs Node.js 24, with the API running in one terminal and the frontend in another.

```bash
npm ci
npm run dev:api
```

```bash
npm run dev
```

Vite forwards `/api` requests to the local snapshot server on port 8787. To collect fresh data on your own machine, run `npm run collect:free`.

These commands are the same checks the workflow runs before it deploys.

```bash
npm run typecheck
npm test
npm run build:free
npm run verify:free
```

## Public API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/jobs` | Search, filters, sorting, pagination and facets. Add `semantic=1` to rank roles by how closely they match the description in `q` |
| `GET /api/jobs/:id` | Full details and the original application link |
| `GET /api/overview` | Feed counts, source health and the latest run |
| `GET /api/sources` | Status and collection times for every source |
| `GET /api/trends` | Weekly posting volume, category mix, top skills and hourly pay quartiles for the trends page. Accepts `weeks` (up to 13), `category`, `company` and `skills` |
| `GET /api/market-summary` | The newest weekly market note, or `null` |
| `GET /api/role-vectors` | The stored vector of every feed role, packed as signed bytes for the in-browser resume match |
| `GET /api/runs` | The twenty most recent collection runs |
| `GET /api/access` | Public API permissions |
| `POST /api/mcp` | MCP server for AI assistants (see below) |

The public API is read-only. Write requests to the REST endpoints return 405, and the MCP endpoint accepts POST only because MCP sends its read requests as JSON-RPC.

## MCP server

AI assistants such as Claude can search the feed through a read-only Model Context Protocol server at `https://contract-atlas-amber.vercel.app/api/mcp`. It uses stateless Streamable HTTP and needs no login or API key, so any MCP client that supports remote servers can connect to that URL directly. Its registry name is `io.github.rohitDurbha/contract-atlas`, and [server.json](server.json) holds the metadata the official MCP Registry lists.

| Tool | What it returns |
| --- | --- |
| `search_jobs` | Matching roles with short summaries, the total count and filter facets, using the same filters as the website |
| `get_job` | One role with its full description, skills, pay and apply link |
| `list_sources` | Every job board in the feed with its health, coverage and current role count |
| `market_trends` | Weekly posting volume, the category mix, the most requested skills with recent versus prior demand, and hourly pay quartiles per currency, overall and by category. Accepts `weeks` (up to 14), `category`, `company` and `skillLimit` |
| `estimate_pay` | A modelled hourly range (low, mid and high) for a role described by `title`, `skills`, `category`, `location`, `country`, `workMode` and `company`, or for a current role by `id`. It also returns the features that moved the figure most, inputs the model has not seen and the model's held-out error |
| `semantic_search` | Current roles ranked by meaning against a plain-language `description` of the work, best match first, each with its cosine similarity. Accepts the same filters as `search_jobs` and reports when it had to fall back to keyword search |
| `match_resume` | Current roles ranked by how closely they match pasted `resumeText`, with each role's similarity score, the skills it shares with the resume, the skills it asks for that the resume does not mention and the terms that drove the score, plus the most common missing skills across the matches. Accepts `limit` (up to 25), `category`, `workMode` and `location` |

The pay estimate comes from a ridge regression on the log of every listed hourly rate in the feed, one model per currency, using title words, skills, category, location, work mode and company as features. The refresh workflow refits it after each collection and saves only the coefficients to `data/pay-model.json`, which ships beside the snapshot, so an estimate costs nothing to serve. About a fifth of the paid roles are held out before the final fit, and their error sets the reported range and accuracy figures. The answer is always labelled as an estimate, and currencies with fewer than 40 listed rates are not modelled.

Resume matching uses TF-IDF cosine similarity between the resume and each listed role's title, skills and description, with title words counting most. Skills are found by name against a list of common technical skills plus each role's own listed skills, so the shared and missing lists explain the score in plain terms. The resume text is held in memory only for the call that uses it. It is never written to the database or a log, and only roles inside the public feed are compared.

Every tool reads the bundled snapshot through the same feed policy as the site, so an assistant sees exactly what a visitor would. When `npm run dev:api` is running, the same server is available locally at `http://127.0.0.1:8787/api/mcp`, and every setup below works with that address too.

### Connecting a client

**Claude on the web and in the desktop app.** Open Settings, go to Connectors and choose Add custom connector. Give it the name Nautilus, paste `https://contract-atlas-amber.vercel.app/api/mcp` as the URL and leave the authentication fields empty. Turn the connector on in a chat from the tools menu and Claude will call the tools when a question is about contract roles.

**Claude Code.** Run this once and the tools show up in every session.

```bash
claude mcp add --transport http contract-atlas https://contract-atlas-amber.vercel.app/api/mcp
```

**VS Code.** Add the server to `.vscode/mcp.json` in a workspace, or run MCP Add Server from the command palette and pick HTTP.

```json
{
  "servers": {
    "contract-atlas": { "type": "http", "url": "https://contract-atlas-amber.vercel.app/api/mcp" }
  }
}
```

**Cursor.** Add the server to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` inside a project.

```json
{
  "mcpServers": {
    "contract-atlas": { "url": "https://contract-atlas-amber.vercel.app/api/mcp" }
  }
}
```

**Clients that only start local servers.** Older clients that can only launch a command over stdio can reach the remote server through the `mcp-remote` bridge, which needs Node.js 18 or newer.

```json
{
  "mcpServers": {
    "contract-atlas": { "command": "npx", "args": ["-y", "mcp-remote", "https://contract-atlas-amber.vercel.app/api/mcp"] }
  }
}
```

**Trying the tools by hand.** Run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP as the transport, enter the URL and press Connect. The inspector lists the six tools and lets you call each one with your own arguments.

Once a client is connected you can ask things like "Find remote data engineering contracts posted this week", "What skills are growing fastest in the last month?", "What should a senior Python developer in Seattle expect to earn per hour?" or "Here is my resume, which current roles fit me best and what am I missing?"

### Publishing to the MCP Registry

The [Publish to MCP Registry](.github/workflows/publish-mcp.yml) workflow lists the server in the official registry so clients that browse it can find Contract Atlas by name. It runs only when started by hand from the Actions tab. It checks the code, confirms that the live endpoint answers an MCP `initialize` request and then publishes `server.json` with `mcp-publisher`, signing in through GitHub OIDC so no secret is needed. The registry only accepts a version once, so a later release needs a higher `version` in `server.json` and the same number in `SERVER_INFO` inside `server/mcp.ts`. A test keeps those two values, the endpoint address and this README in agreement.

To publish from a laptop instead, install `mcp-publisher`, run `mcp-publisher login github` from the repository root and approve the device login as the `rohitDurbha` GitHub account, and then run `mcp-publisher publish`.

## Deployment setup

The site runs entirely on free plans. The workflow stops if the repository becomes private or if the Vercel scope is not on the Hobby plan, so it can never trigger a paid upgrade.

1. Keep this repository public so GitHub Actions minutes stay free.
2. Store a Vercel token for the `rohitdurbha-1631` scope as the GitHub Actions secret `VERCEL_TOKEN`. The Vercel project and team IDs in the workflow are public identifiers and are not secrets.
3. Allow GitHub Actions to write repository contents so it can commit each new snapshot.
4. Optionally store `GROQ_API_KEY` or `GEMINI_API_KEY` as a GitHub Actions secret to turn on the LLM enrichment described below.

To turn on the reliable hourly schedule, deploy the dispatcher to the Cloudflare Workers free plan. Every hour it starts the Full-time workflow, which then always starts the refresh, so all three feeds refresh together and the site is published once. Every run reads all of the Full-time boards, so a new role shows up within one cycle wherever it was posted. The collector reads Greenhouse gently and waits as long as a board asks before trying again, which keeps twenty four runs a day polite to Ashby, Greenhouse and Lever. A manual run can pick the lighter hot sweep from the workflow's sweep input, which reads only the boards that posted a matching role in the last week.

1. Create a fine-grained GitHub token for this repository only, with read and write access to Actions.
2. Run `npx wrangler login` and then `npx wrangler deploy --config dispatcher/wrangler.jsonc` from the repository root.
3. Run `npx wrangler secret put GITHUB_TOKEN --config dispatcher/wrangler.jsonc` and paste the token when it asks.
4. A few minutes after the next hour, open the worker's `/status` page to confirm that both workflows show a recent `workflow_dispatch` run. When GitHub refuses the token, the page answers 502 with GitHub's status and message instead of saying no run exists.

The worker is covered by `tests/dispatcher.test.ts`, which checks the dispatch request, the error a refused dispatch throws, the status page and the cron settings with a mocked `fetch`.

Both GitHub schedules stay in place as backups. Each scheduled run first checks whether a run of the same workflow started recently and stops early when one did, so the backups only run when the dispatcher is missing. Runs of each workflow share one concurrency group, so two collections never overlap.

## LLM enrichment

The refresh asks a free LLM tier to read each new or changed role and answer with a small JSON object that holds the skills, the seniority, a plain job title, the work mode and the hourly pay when the posting states one. Groq is tried first with `openai/gpt-oss-20b` and Gemini is the fallback with `gemini-3.1-flash-lite`. Either model can be swapped through the `ENRICH_GROQ_MODEL` and `ENRICH_GEMINI_MODEL` repository variables when a provider retires one. Answers live in the `job_enrichment` table of the snapshot, so the site and the MCP tools read plain columns and there is no AI cost at request time.

To turn it on, add `GROQ_API_KEY` or `GEMINI_API_KEY` (or both) as a GitHub Actions secret. Both providers offer a free key, and the workflow passes them to the refresh step without printing them. With neither key set the refresh simply skips this step, and `.env.example` lists the same settings for local runs.

The step is careful with the free quotas and with the feed itself.

- Each run enriches at most 40 roles, newest postings first, and waits four seconds between calls. The `ENRICH_MAX_PER_RUN` and `ENRICH_DELAY_MS` repository variables change both numbers without a code change.
- Calls are sized for the free tiers. The prompt sends the first 2,000 characters of a description plus any later sentences that mention pay, Groq's `gpt-oss-20b` runs with low reasoning effort, and both providers stop at 600 output tokens. Groq's free tier for `gpt-oss-20b` allows 10 requests and 8,000 tokens a minute and 100 requests and 200,000 tokens a day, so each run holds Groq under 8 requests and 6,500 tokens a minute and to 3 requests and 6,000 tokens a run, which spreads its daily allowance over about 28 hourly refreshes. Gemini takes the remaining calls at up to 10 requests a minute and 20 a run. Each run prints the tokens and requests each provider used and the reasons any call failed.
- A role is sent again only when its title, company, location, work mode, pay or description changes, because each answer is stored with a hash of the text it was given.
- After three failed calls in a row the run stops enriching, and a missing key or a failing provider never fails the refresh or blocks a publish.
- Every answer is cleaned before it is saved. Labels outside the known lists become `unknown`, skill lists are trimmed to fifteen short names and hourly pay outside 5 to 1000 is dropped.
- Answers are deleted together with their role when the snapshot is pruned.
- `npm run verify:free` checks every stored answer against the same rules before a snapshot is published, and it stops the deploy if any row is malformed or points at a role that no longer exists.

The feed, the role detail panel, `search_jobs`, `get_job`, `estimate_pay`, `match_resume` and semantic ranking all prefer the stored skills and a known work mode over what the regex parser found in the listing. Cards also show a seniority tag and the plain title when it adds something. An answer of `unknown` or an empty skill list leaves the listing exactly as the source published it, and the raw listing in the database is never rewritten.

There are a few limits worth knowing about. The model can misread a posting, so enriched fields are helpful labels and should not be treated as facts from the source. `market_trends` and the pay model still train on the listed skills so their history stays consistent until most roles are enriched. A first run against the current backlog of roughly 800 feed roles takes about two days of refreshes to clear, and later runs only see new or edited roles.

## Semantic search

Every role in the feed is embedded during the refresh with `BAAI/bge-small-en-v1.5` through fastembed, and the 384 value vectors are stored in the `job_embeddings` table of the snapshot. A request to `/api/jobs?semantic=1&q=...` or a call to the `semantic_search` tool embeds the description with the same model on the Vercel function and ranks the roles that pass the usual filters by cosine similarity, so a search for "building ETL on Google Cloud" can find a role titled "GCP Data Engineer" even though the words differ. Each result carries its `similarity`, and the response has a `search` object that says whether the request was ranked by meaning or fell back to keyword matching and why.

The model runs on the CPU with no API key and no metered calls, so it costs nothing per search. After the refresh, the workflow copies the quantized model from its cache into `data/model`, checks that it loads, and the Vercel CLI uploads it with the deploy. That folder is ignored by git, and the function config bundles only the Linux x64 build of ONNX Runtime so the function stays well under the size limit. The model loads on the first semantic request a function instance receives, which takes a second or two, and recent query vectors are kept in memory so paging through results does not embed the description again.

On the site, the switch above the search box chooses between Keywords and Describe the role. In the describe mode the box takes up to 300 characters, the request goes out with `semantic=1`, and every other filter still applies. The sort menu shows "Closest match" while results are ranked by meaning, each card gets a Close, Good or Loose match tag from its similarity (0.8 and above, 0.72 and above, and the rest), and a line above the results says whether the order reflects meaning or fell back to keywords, with the server's reason in the second case. That line also counts roles that arrived after the last embedding pass and so could not be ranked yet.

The Full-time and Startups feeds offer the same switch. Before each deploy the refresh workflow embeds every role on those feeds from its title, team, place and company (and the company's focus for startups) with the same model, and writes the vectors to `data/feed-vectors.json`, which git ignores and the Vercel CLI uploads beside the snapshot. Texts embedded on earlier runs are reused from the workflow cache. The page sends a description to `/api/fulltime/described` or `/api/startups/described`, which returns every role of that feed with its similarity, and orders the roles that pass its other filters by how close they are. When the vectors or the model are missing, the page falls back to matching the words of the description and says so.

`npm run verify:free` checks every stored vector before a snapshot is published. It stops the deploy when a vector belongs to a role that is gone, comes from another model, has a size other than 384 values, holds a value that is not finite or is not at unit length, or when its hash or timestamp is malformed. A snapshot without the table passes, since search then falls back to keywords.

A semantic request never fails because of the model. When the model is not bundled or cannot load, when no role has a vector yet, or when the description is empty, the request returns the ordinary keyword feed with a `fallback` reason, and a model that failed to load is not retried for ten minutes. Descriptions are cut at 300 characters, which stays far below the 512 tokens the model reads. With under a thousand roles in the feed the ranking is a plain scan in JavaScript, and sqlite-vec can take over later because the vectors are already stored in the format it reads.

## Resume match

The Match my resume page ranks every current role against a resume without sending the resume anywhere. A visitor drops a PDF, a .txt or a .md file, or pastes the text, and pdf.js reads a PDF on the device. The page then downloads `/api/role-vectors`, which holds the stored bge-small vector of every feed role scaled to signed bytes (about 400 KB of JSON for 717 roles, and cosine scores move by less than 0.001 against the stored floats). It loads ONNX Runtime Web and the same quantized `bge-small-en-v1.5` model that embedded the roles, which the build copies from `data/model` into `/models/bge-small-en-v1.5/` on the site. The browser downloads the 66 MB model file and a 15 MB runtime (4 MB compressed) on the first match and caches both after that, so the page says how large the download is while it loads.

The resume is cut at 9,600 characters and split into chunks of about 1,200 characters, since the model reads at most 512 tokens. Each chunk is embedded with the [CLS] pooling that fastembed uses, the chunk vectors are averaged into one unit vector, and the 18 closest roles are shown with their Close, Good or Loose match tag. Under each card the page lists which of the role's skills the resume mentions and which it does not, and a short list above the results shows the skills that several of the top roles ask for and the resume never names. Word files are not read yet, so the page asks for a PDF or pasted text instead.

Nothing about the resume is stored or sent. The only requests are the public vector pack, the model files and the regular jobs API for the ids of the top matches. After each refresh the workflow runs `scripts/check-resume-model.ts`, which embeds a few roles through the same ONNX Runtime Web code in Node and compares them with the vectors fastembed stored. It also compares the packed vectors with the stored floats, and it warns in the run summary when either agreement falls below 0.98. A build without the bundled model still deploys, and the page then explains that the match model is not available on that deploy.

## Market trends

The Market trends page at `/trends` reads `GET /api/trends`, which runs the same SQL as the `market_trends` MCP tool over the roles the site lists, so every count matches the feed. A visitor can look at the last 4 weeks, 8 weeks or 90 days and narrow the page to one category. The page shows four charts. Weekly posting volume is grouped by the Monday that starts each week, with the roles that list an hourly rate next to it. The most requested skills are shown as a share of the roles that list at least one skill, because Insight Global and INSPYR list no skills and make up most recent postings. Counting their roles in the total made every skill look like it was cooling. For windows of eight weeks or more each skill is labelled rising, cooling, steady or new by comparing its share of roles in the last four weeks with its share in the four weeks before, so a busy month does not make every skill look like it is rising. The average listed hourly rate in US dollars is charted week by week, and hourly pay by category is drawn as the middle half of listed rates with a dot for the median, leaving out categories with fewer than three rates. The charts use Recharts, which loads only when the page opens, so the main feed stays the same size.

A weekly market note sits at the top of the page. The first refresh after Monday 00:00 UTC turns the last eight weeks of `market_trends` figures into a few labelled lines, with shares and medians already worked out, and asks the same free provider as enrichment (Groq `openai/gpt-oss-20b` first, then Gemini `gemini-3.1-flash-lite`) for a short headline and two or three paragraphs. Every number in the answer must already appear in those figures, so a note that invents a count or a rate is thrown away and the other provider is tried. The note is stored in a `market_summaries` table with the figures it was written from, the provider, the model and the tokens it used, and `GET /api/market-summary` returns the newest one (or `null` before the first week). The call costs at most about 1,500 tokens once a week, which is under 1% of Groq's free allowance of 200,000 tokens a day and 8,000 a minute for that model, and it draws on the same per minute and per run token budget as enrichment, so the two never stack past the limits. The refresh log reports the summary's status, provider and tokens next to the enrichment counts. A missing key or a failing provider leaves the previous note in place and never fails the refresh. `npm run verify:free` checks every stored note for a Monday week, a short headline, one to four paragraphs, a known provider and numbers that all appear in its figures, and it stops the publish on any problem. Notes older than twelve weeks are dropped.

## StartupAtlas

StartupAtlas is a separate tab at `/startups` that lists every open role at 122 fast-growing startups. The companies come from two curated lists, the 32 startups that grew their teams the most in the past 30 days and the Breakout List of 92 startups grouped by headcount. These roles include full-time work, so they live in their own `startup_companies` and `startup_jobs` tables and never appear in the contract feed, its counts or its MCP tools.

The refresh workflow reads each company's public job board after the contract collection finishes. It supports the read-only posting APIs of Ashby, Greenhouse, Lever, Workable, Gem, Teamtailor, Rippling, Recruitee and Manatal (careers-page.com), which are meant for embedding on careers pages and need no key. Comeet keeps its API behind a company token, so a Comeet careers site (on the company's own domain or on comeet.com) is read from the position links the page itself lists, after checking robots.txt. When the page draws its list with Comeet's widget instead, the company uid and careers token are read from the widget's `COMEET.init` call on each run (never stored) and the positions come from Comeet's Careers API. Comeet roles have titles, teams, locations and links but no posting dates or pay. A Greenhouse board whose API is switched off is read from its hosted page, and a Manatal board whose API does not answer is read from its careers-page.com listing. A company's board is found in this order.

1. The board named in `server/startups/companies.json`, when the source list gave one.
2. The board stored by an earlier run.
3. Board links on the company's own careers page, which is only read when its robots.txt allows it.
   When that page links to no hosted board but lists each opening as a link to its own page one level below the careers path (for example `/careers/digital-marketing-manager`), the page itself becomes the board. Titles come from the heading in the card around each link, team, place and type come from the card's other short lines, and the picked titles are printed in the refresh log. These roles have no posting dates or pay.
4. A guessed board slug from the company name or domain, which is only accepted when the company name appears clearly in the board's own listings. A company whose name another firm shares can be marked `noGuess` to skip this step.

A board that stops answering keeps its roles for one day, and its status message gives the error it answered with so the refresh log shows why. Companies with no known board are looked up again at most once a day. Every role links straight to its original posting, and a failure here never stops the contract refresh. On the first run 84 of the 122 companies had a readable public board with about 4,800 open roles between them. The rest publish jobs on their own sites or on boards the collector cannot read yet, so the tab shows their careers link instead.

The tab uses the same layout as the Contract and Full-time feeds, with a compact search card for keywords and places, category chips for the main teams and a filters panel beside the roles. The panel groups companies by size and growth, filters remote roles, listed pay and the posting window, and offers a searchable list of companies where several can be picked at once. Roles show as cards, as a list or grouped by company, and a command palette opens with Ctrl or Cmd and K. The three read-only routes behind it are `/api/startups/overview`, `/api/startups/companies` and `/api/startups/jobs`.

## Accounts and privacy

Roles are shown only to people who are signed in, once accounts are switched on. A visitor who is not signed in sees a few blurred cards that carry only a place, a kind of work and a time, and the API refuses every route that returns roles until there is a session.

The site keeps as little as it can. Each account is a keyed fingerprint of the email (HMAC-SHA256 with `AUTH_SECRET`) next to a salted scrypt hash of the password. The name asked for at sign-up is checked and then dropped, and the email itself is never written anywhere, which also means there is no password reset by email. Visits are plain counters with no detail about who visited. Sign-in lasts thirty days in a signed HttpOnly cookie, and people can delete their account from the account page at any time.

Accounts switch on when these three values are set in the Vercel project, and the site stays open to everyone until then.

```text
AUTH_SECRET          a random string of at least 32 characters (openssl rand -base64 48)
KV_REST_API_URL      added for you when an Upstash for Redis database is connected in Vercel Storage
KV_REST_API_TOKEN    added with it
STATS_TOKEN          optional, a random string that unlocks the counts below
```

The counts of accounts and visits come from one request.

```bash
curl -H "Authorization: Bearer $STATS_TOKEN" https://YOUR-SITE/api/admin/stats
```

People who are signed in can add sources from the source directory without the passcode, up to five a day, and a pop-up tells them whether the source passed or why it did not. MCP clients need a connection key, which signed-in people create from the MCP pill above the roles on any page.

## Adding a source

You can add a new source from any public job board or careers page, and Nautilus checks the link before anything reaches the feed. The checker first looks for a portal it already reads, such as a Magnit, TalentNet, KellyOCG or Raise board. Then it looks for a direct board link on Ashby, Greenhouse, Lever, Workable, Gem, Teamtailor, Rippling, Recruitee or Manatal. When the link is a careers page, it reads the page (if robots.txt allows that) and follows any board link it finds there. It also reads WordPress sites that run the WP Job Manager plugin through their public REST API, keeping only the job types that name contract work. When a page still shows no job data, the checker looks at schema.org JobPosting data on the page and on the job pages it links to, and then follows up to three careers or jobs links on the same site to check each of them the same way. A plain company home page is often enough, because the checker can find the job board from there by itself.

When none of those readers can handle a link, the form offers the AI source investigator. It runs inside the Add source workflow, opens the page in a headless browser, and records the page, its links, its `llms.txt` and the data the page loads. A free model then writes a recipe, which is plain data that says which address to call, how to page through results and which fields hold the title, link, location, date and job type. Nautilus runs that recipe for real and sends any problems back to the model for up to four rounds, and it saves the source only when the roles check out and their links open. From then on the refresh follows the recipe with no AI at all. When a saved recipe stops working, the refresh asks the investigator to rebuild it, at most once a day for each source.

The investigator never spends money. It uses OpenRouter models only when every price OpenRouter lists for them is zero, sends each request with a price ceiling of zero, and reads the key's usage before the run and after every call, switching OpenRouter off at once if that usage ever rises. When the free models hit their rate limits, it moves to Gemini on the free-tier key. A recipe may only read from the company's own site, a known job board, or a job server that the company's own `llms.txt` names, and it may never reuse keys or tokens found in a page. The workflow needs `OPENROUTER_API_KEY` and `GEMINI_API_KEY` as repository secrets, and either one alone is enough to run it.

A link passes when its public listing answers, its roles have a title and an https link, and their descriptions can be parsed. Descriptions keep their headings, paragraphs and bullet lists, so a role from a new source reads the same way as every other card. Boards such as Workable and Rippling list roles without descriptions, and those cards link to the original posting instead. Only contract roles reach the feed, because added sources follow the same contract rule and 90 day window as the built in ones. A listed employment type such as Contract, Contractor or Temporary decides first, and a role without a type is judged by its title. A board that has no contract roles today still appears in the source directory with the No open roles badge.

There are two ways to add a link, and both end in the same GitHub workflow.

1. Open the Add source workflow in the Actions tab (or in the GitHub mobile app), choose Run workflow and paste the link. The company name and country are optional, since the checker reads the name from the board when it can. The run checks the link, prints every check and a few sample roles in its summary, saves the source to `server/added-sources.json`, runs the tests and starts a refresh. New roles usually appear on the live site within ten minutes. Tick Only check the link to see the report without adding anything.
2. Open Add a source at the top of the source directory on the site, paste the link and enter the passcode. Check link runs the same checks on the site and shows how each sample role will look in the feed. When the link passes, the Add button starts the workflow for you.

The form on the site needs two environment variables in the Vercel project. `SOURCE_SUBMIT_PASSCODE` is a passcode you choose, and without it the form stays switched off. `GITHUB_DISPATCH_TOKEN` is a fine grained GitHub token limited to this repository with Actions set to read and write, and the site uses it only to start the Add source workflow. Pick a long random passcode, because the lockout after eight wrong tries is counted inside each running copy of the site. The checker only requests public https links, looks up every host before it connects and refuses any that point to a private network address. It also follows redirects one hop at a time and checks each new address the same way.

To check a link from a laptop, run `npm run add-source -- https://jobs.ashbyhq.com/example --dry-run`. Leave out `--dry-run` to save the source locally, and pass `--company` or `--country` to set those fields yourself. A malformed entry in `server/added-sources.json` is skipped with a warning, so one bad line never stops a refresh.

## Data rules

- Stable source IDs keep the original discovery date when a role is seen again.
- Posting dates and pay come straight from the source and stay empty when the source leaves them out.
- Each role is stored with one country code, read from the country the source states, then from the location, then from the source's own default. An offshore country tagged in the title comes first, because some staffing boards give the address of the US office that recruits for the role, so "Cognos Developer - INTL India" listed in Orlando is filed under India. The `country` filter takes a code or a name.
- Pay periods get one name each (hour, day, week, month or year). For dollar, euro, pound and franc pay, a period is corrected only when the figures leave no doubt, such as $23 "per year" or $142,857 "per hour". Pay that cannot be read either way, such as $702 "per hour", is shown as not listed. The limits are in `server/pay-terms.ts`.
- A blocked or failing source keeps its earlier listings until it recovers.
- A complete collection retires listings that have been missing for 48 hours. When a board advertises a few more listings than it shows, a collection that read at least 95 percent of them retires listings missing for seven days. Any other partial collection retires nothing.
- Closed listings are deleted after two weeks, and rows older than 120 days are removed from the snapshot.

## Limits

Free services come with quotas. If GitHub Actions or Vercel reach a limit, collection or publishing pauses until the allowance resets. Vercel Hobby is meant for personal and non-commercial projects, which fits this one.

## Full-time roles

The Full-time tab at `/fulltime` lists entry and mid-level data, analyst, research, AI and ML, and software engineering roles in the United States or remote. It is separate from the contract feed, which stays contract-only. Every eight hours the Full-time roles workflow reads Ashby, Greenhouse and Lever company boards through their public, key-free APIs and keeps titles that match the role types while leaving out senior, staff, principal, lead, manager, director and intern roles. The tab shows roles posted in the last 24 hours by default, with three-day and seven-day views, and each role links to its own posting.

The list of boards in `data/fulltime-boards.json` is rebuilt once a month from Common Crawl's public URL index for the three job board hosts, together with the StartupAtlas companies and any board added through the Add a source form. Lever's robots.txt asks for one request a second, so Lever boards are read one at a time, and a board that answers 404 three runs in a row is dropped.

### Contract roles from the same boards

The Full-time collector also notes every board role that is marked as contract, temporary, freelance or fixed term. Ashby and Lever say this in a placement field. Greenhouse has no such field, so only a title such as "Data Engineer (Contract)" counts there. Roles that are technical and based in the United States or remote are saved to `data/board-contract-roles.json`, and the contract feed reads that file as the Company job boards source, with each role listed under its own company.

### Brand, type and glass

The Nautilus mark, favicons and app icons live in `public/`. The animated logo is two frame sheets in `public/brand/`, cut from the brand video by separating the line art and the light from the video's baked-in checkerboard. The wordmark is set in Le Murmure by Velvetyne, used under the SIL Open Font License (`public/fonts/le-murmure-OFL.txt`). The glass controls come from Liquid Glass UI by Bilal Gürsen, copied unchanged into `src/components/liquid-glass/` under its MIT license.
