# Nautilus

[![Refresh](https://github.com/rohitDurbha/contract-atlas/actions/workflows/refresh.yml/badge.svg)](https://github.com/rohitDurbha/contract-atlas/actions/workflows/refresh.yml)
[![Full-time roles](https://github.com/rohitDurbha/contract-atlas/actions/workflows/fulltime.yml/badge.svg)](https://github.com/rohitDurbha/contract-atlas/actions/workflows/fulltime.yml)
[![Check pull request](https://github.com/rohitDurbha/contract-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/rohitDurbha/contract-atlas/actions/workflows/ci.yml)
[![Live site](https://img.shields.io/badge/live-nautilus.us.com-1f4d3a)](https://www.nautilus.us.com)

Nautilus is your job navigator, a single site that gathers contract, full-time and startup roles from public job boards and refreshes them every hour. I built it so that all three kinds of work sit together in one place that anyone can use for free, and so that a new posting shows up soon after it goes live. You can use it at **[nautilus.us.com](https://www.nautilus.us.com)** after a quick, free sign-up.

Every listing comes from a real public posting and links straight back to it. The collectors respect robots.txt, login walls and access rules, and nothing on the site is invented or generated.

![The Contract feed in the light theme](docs/screenshots/contract.png)

## Contents

- [What you can do](#what-you-can-do)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [Running it locally](#running-it-locally)
- [Public API](#public-api)
- [MCP server](#mcp-server)
- [Deploying your own copy](#deploying-your-own-copy)
- [Data rules](#data-rules)
- [Testing](#testing)
- [Project layout](#project-layout)
- [Roadmap, contributing and credits](#roadmap)

## What you can do

### Browse three feeds

| Feed | Path | What it holds |
| --- | --- | --- |
| Contract | `/` | Software, data, AI and research contract roles posted in the last 90 days |
| Full-time | `/fulltime` | Entry and mid-level roles in the US or remote from about 4,800 company boards |
| Startups | `/startups` | Every open role at 122 fast-growing startups |

The Contract feed reads more than 50 sources. They include staffing portals on Magnit, KellyOCG, TalentNet, Raise and Insight Global, WordPress job boards, sources added through the site, and contract roles that turn up on company boards. Permanent roles that staffing boards mix in are left out, and a role reposted under several requisition numbers shows up only once.

The Full-time feed reads Ashby, Greenhouse, Lever and Rippling boards through their public APIs on every hourly run, along with the Workday career sites that answer Nautilus's servers. It keeps entry and mid-level roles in the United States or remote, and it leaves out senior, staff, principal, lead, manager, director and intern titles. The feed opens on the last 24 hours, with three-day and seven-day views, and its Ashby, Greenhouse, Lever and Rippling board list is rebuilt each month from Common Crawl's public URL index and from public job lists on GitHub that link to company boards.

The Startups feed lists every open role at 122 startups taken from two curated lists, one of the fastest-growing teams and one grouped by headcount. Each company is read from its own board on Ashby, Greenhouse, Lever, Workable, Gem, Teamtailor, Rippling, Recruitee, Manatal or Comeet, or from its careers page when it has no hosted board. These roles stay on their own tab and never mix into the contract feed.

All three feeds share the same layout on desktop and on a phone. Each one has a compact search card for keywords and places, category chips beside it, a filters panel and a results toolbar with sorting and card or list views. On a phone the search, categories and filters fold into small glass pills, so the roles come first. Contract roles can be saved on your device, and the Contract feed keeps every search and filter in the address, so a shared link opens the same view.

### Search by meaning

Every feed has a Keywords mode and a Describe the role mode. In the second mode you write the work you want in plain words, such as "building ETL pipelines on Google Cloud", and roles are ordered by how close their meaning is. The ranking uses the small `BAAI/bge-small-en-v1.5` embedding model, which runs on the server's CPU with no API key, and each card carries a close, good or loose match tag. When the model or the vectors are missing, the page falls back to matching words and tells you so.

### Match your resume

The Match my resume page ranks every current contract role against your resume, and the resume never leaves your browser. You drop a PDF, a .txt or a .md file, or paste the text, and the same embedding model runs inside the page through ONNX Runtime Web. Under each match the page shows which of the role's skills your resume mentions and which it misses. The first match downloads the model once, which is about 66 MB, and the browser caches it after that.

### Follow the market

The Market trends page at `/trends` charts weekly posting volume, the most requested skills and whether each one is rising or cooling. It also shows the average listed hourly rate by week and the hourly pay range for each category. A short market note sits at the top each week, written by a free model from the same figures, and a note that quotes any number missing from those figures is thrown away.

### Add a source

Anyone who is signed in can add a job board from the Sources page by pasting a link, up to five a day, and admin accounts have no daily limit. The checker recognises the portals and boards Nautilus already reads, follows board links from careers pages, reads WP Job Manager sites and schema.org job data, and shows sample roles before anything is saved. A Workday careers link on myworkdayjobs.com or myworkdaysite.com is read straight from the public JSON service behind its page, and a Workday site that passes feeds both the Contract and Full-time pages. Workday's bot protection turns away many requests that come from cloud servers such as GitHub's, and when that happens the check says so and stops, because Nautilus does not try to get past bot protection. It refuses a board that the site already reads in any form, including boards the Full-time feed covers. When no built-in reader fits, an investigator opens the page in a headless browser and asks a free model to write a small recipe. Nautilus then runs that recipe for real and saves the source only when its roles check out. The same checks are also available as the Add source workflow in the Actions tab.

### Connect an AI agent

A read-only MCP server lets an AI agent search all three feeds, read market trends, estimate hourly pay and match a resume. You create a connection key from the MCP pill above the roles on any feed, and the [MCP server](#mcp-server) section below shows how to connect a client.

### Keep your privacy

Accounts store as little as the site can manage. Nautilus keeps a keyed fingerprint of your email and a salted scrypt hash of your password, and the name you type at sign-up is checked and then dropped. Visits are plain daily counts with nothing about who visited, and Vercel Web Analytics counts page views without cookies. Because your email is never stored, there is no password reset by email, and you can delete your account from the account page at any time.

## Screenshots

These were taken from a local build of the December 30, 2026 snapshot.

![The Full-time feed in the dark theme](docs/screenshots/fulltime-dark.png)

![The Startups feed with its company size and growth filters](docs/screenshots/startups.png)

![The Market trends page with the weekly market note](docs/screenshots/trends.png)

<img src="docs/screenshots/contract-phone.png" alt="The Contract feed on a phone, with search and filters folded into pills" width="320">

## How it works

| Piece | What it uses |
| --- | --- |
| Site | React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, Motion and the Liquid Glass UI kit |
| API | Hono running as a Vercel Node.js function |
| Data | A read-only SQLite snapshot in `data/atlas.sqlite`, plus `data/fulltime.json`, `data/pay-model.json` and the search vectors, all shipped with the function |
| Collectors | TypeScript source adapters that run in GitHub Actions |
| Scheduler | A Cloudflare Worker that starts the cycle every hour, with GitHub schedules as backups |
| Accounts | Upstash Redis on its free plan, reached through Vercel Storage |
| Hosting | Vercel Hobby, with the custom domain `nautilus.us.com` |

```mermaid
flowchart LR
  W["Cloudflare Worker<br/>every hour"] --> F["Full-time workflow<br/>reads every company board"]
  F --> R["Refresh workflow<br/>contract and startup sources,<br/>enrichment, embeddings, checks"]
  R --> V["Vercel deploy<br/>the new snapshot goes live"]
```

Each cycle takes about half an hour from the first board read to the live deploy, so a new role usually reaches the site within an hour or so of being posted. The Full-time workflow always hands over to the refresh, even when its own collection fails, so the contract and startup feeds keep moving. The refresh runs the type checks and tests, collects every source, checks the snapshot with `npm run verify:free` and only then deploys. Visitors keep seeing the previous deploy until the new one passes. Pushes to `main` that change code start the same refresh, so a fix goes live within a few minutes.

Reading about 5,300 boards every hour has to stay polite. When a board host asks the collector to slow down, every reader for that host pauses together for as long as it asked, and boards that still fail get one slower pass at the end of the run. Lever's robots.txt asks for one request a second, so Lever boards are read one at a time. A Workday site lists twenty roles per request, so Nautilus reads two sites at a time, waits a quarter of a second between requests, and stops once the roles on a page are more than a week old. It opens a full Workday posting only for a contract role or a role whose place the list leaves unclear, and never twice for the same role. Rippling's board list gives no posting dates, so Nautilus opens each fitting Rippling role's own page once, keeps its date and job type in data/board-dates.json until the role closes, and reads at most 1,500 of those pages a run, so a batch of newly found boards fills in over a few hours.

During the refresh a free model reads each new or changed contract role and adds its skills, seniority, a plain job title and the work mode. Groq's `openai/gpt-oss-20b` is tried first, and Gemini's `gemini-3.1-flash-lite` takes over when Groq's share for the run is spent. Each run makes at most 3 Groq calls and 20 Gemini calls, which keeps a full day of hourly runs inside both free tiers. The answers are stored in the snapshot, so the site never calls an AI API when someone visits.

## Running it locally

Local development needs Node.js 24, with the API and the site running in two terminals.

```bash
git clone https://github.com/rohitDurbha/contract-atlas.git
cd contract-atlas
npm ci
npm run dev:api   # API on http://127.0.0.1:8787, reading the committed snapshot
```

```bash
npm run dev       # site on http://localhost:5173, which forwards /api to the local API
```

Without `AUTH_SECRET` the local site stays open to everyone. To try accounts on your own machine, start the API with `AUTH_SECRET` set to any string of at least 32 characters and `AUTH_DEV_MEMORY=1`, which keeps accounts in memory until the API stops.

These commands refresh the data on your machine.

```bash
npm run collect:free                          # contract and startup sources, enrichment and embeddings
node --import tsx scripts/fulltime-collect.ts  # the Full-time boards
```

These are the same checks the refresh runs before every deploy.

```bash
npm run typecheck
npm test
npm run build
npm run verify:free
```

## Public API

The REST endpoints are read-only and answer write requests with 405. Routes marked as needing a session return 401 until someone signs in, once accounts are switched on.

| Endpoint | Session | What it returns |
| --- | --- | --- |
| `GET /api/jobs` | Yes | Contract roles with search, filters, sorting, paging and facets. Add `semantic=1` to rank by the meaning of `q` |
| `GET /api/jobs/:id` | Yes | One contract role with its full description and apply link |
| `GET /api/fulltime` | Yes | The Full-time snapshot |
| `GET /api/fulltime/described?q=` | Yes | Every Full-time role with its similarity to a description |
| `GET /api/startups/overview` | No | Startup counts and refresh status |
| `GET /api/startups/companies` | Yes | The 122 startups with their boards and role counts |
| `GET /api/startups/jobs` | Yes | Every open startup role |
| `GET /api/startups/described?q=` | Yes | Every startup role with its similarity to a description |
| `GET /api/role-vectors` | Yes | Packed vectors of every contract role, used by the in-browser resume match |
| `GET /api/overview` | No | Feed counts, source health and the latest run |
| `GET /api/sources` | Yes | Every contract source with its status and collection times |
| `GET /api/trends` | Yes | Weekly volume, category mix, top skills and pay quartiles. Takes `weeks`, `category`, `company` and `skills` |
| `GET /api/market-summary` | Yes | The newest weekly market note, or `null` |
| `GET /api/runs` | Yes | The twenty most recent collection runs |
| `GET /api/health` | No | A simple health check |
| `POST /api/mcp` | Key | The MCP server described below |

Signed-out visitors see the newest few roles on each feed and the counts in the page header. Any filter, search or other control on a feed opens the sign-up form for them, and the saved roles, resume match, market trends, source directory and refresh activity open once they sign in. The site also uses `/api/auth/*` for sign-up, sign-in and account deletion, `/api/sources/*` for the Add a source form and `/api/teaser` for the blurred cards that signed-out visitors see.

## MCP server

The MCP server speaks stateless Streamable HTTP at `https://www.nautilus.us.com/api/mcp`. Every tool reads the same snapshot through the same feed rules as the site, so an agent sees exactly what a visitor would.

| Tool | What it does |
| --- | --- |
| `search_jobs` | Searches contract roles with the same filters as the site and returns summaries, the total count and facets |
| `semantic_search` | Ranks contract roles by how close they are in meaning to a plain-language `description` |
| `get_job` | Returns one contract role with its full description, skills, pay and apply link |
| `list_sources` | Lists every contract source with its health, coverage and current role count |
| `market_trends` | Returns weekly volume, the category mix, rising and cooling skills and hourly pay quartiles |
| `estimate_pay` | Models an hourly range for a described role or a current role, with the features that moved it most |
| `match_resume` | Ranks contract roles against pasted resume text and lists shared and missing skills |
| `search_fulltime_roles` | Searches the Full-time feed |
| `search_startup_roles` | Searches the Startups feed |

### Connecting a client

Sign in, open the MCP pill above the roles and create a connection key. The key goes in an `Authorization` header as a Bearer token, and it stops working as soon as the account is deleted.

For a client that takes a JSON config with remote servers, such as Cursor, add this.

```json
{
  "mcpServers": {
    "nautilus": {
      "url": "https://www.nautilus.us.com/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

VS Code reads the same server from `.vscode/mcp.json` in a slightly different shape.

```json
{
  "servers": {
    "nautilus": {
      "type": "http",
      "url": "https://www.nautilus.us.com/api/mcp",
      "headers": { "Authorization": "Bearer YOUR_KEY" }
    }
  }
}
```

Clients that can only launch a local command can reach the server through the `mcp-remote` bridge, which needs Node.js 18 or newer.

```json
{
  "mcpServers": {
    "nautilus": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://www.nautilus.us.com/api/mcp", "--header", "Authorization:Bearer YOUR_KEY"]
    }
  }
}
```

To try the tools by hand, run `npx @modelcontextprotocol/inspector`, pick Streamable HTTP, enter the address, add the header and press Connect.

### MCP Registry

The official MCP Registry lists the server as `io.github.rohitDurbha/contract-atlas`, at the address `https://contract-atlas-amber.vercel.app/api/mcp`, which serves the same deploy. Its metadata lives in [server.json](server.json), and a test keeps that file, `SERVER_INFO` in `server/mcp.ts` and this README in agreement. The [Publish to MCP Registry](.github/workflows/publish-mcp.yml) workflow runs only when started by hand, signs in through GitHub OIDC and needs no secret. The registry accepts each version only once, so a new release needs a higher `version` in both places.

## Deploying your own copy

Everything runs on free plans, and the refresh stops on its own if the repository becomes private or if the Vercel scope leaves the Hobby plan, so it can never start a paid upgrade.

### GitHub Actions secrets

| Secret | Needed for |
| --- | --- |
| `VERCEL_TOKEN` | Every deploy. The project and team IDs in the workflow are public identifiers |
| `GROQ_API_KEY` | Role enrichment and the weekly market note, with Groq tried first |
| `GEMINI_API_KEY` | The fallback model for enrichment, the market note and the source investigator |
| `OPENROUTER_API_KEY` | Free OpenRouter models for the source investigator |

Without the model keys the refresh simply skips enrichment and the market note. The investigator only uses OpenRouter models whose listed prices are all zero, sends every request with a price ceiling of zero and switches OpenRouter off if the key's usage ever rises. The repository variables `ENRICH_GROQ_MODEL`, `ENRICH_GEMINI_MODEL`, `ENRICH_MAX_PER_RUN` and `ENRICH_DELAY_MS` change the models and pacing without a code change.

### Vercel environment variables

| Variable | What it does |
| --- | --- |
| `AUTH_SECRET` | Turns accounts on. Use a random string of at least 32 characters |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Added for you when an Upstash for Redis database is connected in Vercel Storage |
| `STATS_TOKEN` | Optional. Unlocks the account and visit counts at `/api/admin/stats` |
| `ADMIN_EMAILS` | Optional. Comma-separated emails whose accounts can check and add sources with no daily limit. Only keyed fingerprints of them are kept, like every account |
| `SOURCE_SUBMIT_PASSCODE` | Turns on the Add a source form behind a passcode you choose, for a site without accounts |
| `GITHUB_DISPATCH_TOKEN` | A fine-grained token for this repository with Actions read and write, used to start the Add source workflow |

Accounts switch on only when `AUTH_SECRET` and the Upstash values are all set, and the site stays open to everyone until then.

### Hourly schedule

The Cloudflare Worker in `dispatcher/` starts the cycle on time, because GitHub often skips scheduled runs when it is busy.

1. Create a fine-grained GitHub token for this repository only, with read and write access to Actions.
2. Run `npx wrangler login`, then `npx wrangler deploy --config dispatcher/wrangler.jsonc` from the repository root.
3. Run `npx wrangler secret put GITHUB_TOKEN --config dispatcher/wrangler.jsonc` and paste the token at the prompt.
4. A few minutes after the next hour, open the Worker's `/status` page and check that both workflows show a recent `workflow_dispatch` run.

Both GitHub schedules stay in place as backups. GitHub dropped about seven in ten scheduled refresh runs in late December, which left gaps of seven to ten hours, so the refresh backup is tried four times an hour at the minutes listed in `REFRESH_SLOT_MINUTES` in `server/policy.ts`. Each try stops early when another refresh is still collecting or when the live site already holds a run from the last 50 minutes, so the contract and startup feeds refresh about once an hour even while the Worker is missing. The Full-time backup keeps its three daily runs and the same early stop.

## Data rules

- Each role keeps its original discovery date whenever a source lists it again.
- Posting dates and pay come straight from the source and stay empty when the source leaves them out.
- Every role is filed under one country, read from the source, then the location, then the source's default.
- Pay periods are corrected only when the figures leave no doubt, and unreadable pay is shown as not listed.
- A blocked or failing source keeps its earlier listings until it recovers.
- A complete collection retires listings missing for 48 hours, a nearly complete one waits seven days, and any other partial collection retires nothing.
- Closed listings are deleted after two weeks, and rows older than 120 days leave the snapshot.
- In the Full-time feed two postings share a card only when the board marks them as one opening listed in several places, as Greenhouse job ids, repeated Lever descriptions and shared Workday requisition numbers do, or when a company posts one title more than six times.

Free plans come with quotas, so collection or publishing pauses whenever GitHub Actions or Vercel reach a limit. Vercel Hobby is meant for personal and non-commercial projects, which fits this one.

## Testing

The test suite runs on Vitest with more than 450 tests. It covers the source adapters, the feed rules, the sign-in gate, the MCP server, the source checker, the Cloudflare Worker and the workflow files themselves. The Check pull request workflow runs the suite on every pull request, and the refresh runs it again before every deploy.

```bash
npm test
```

## Project layout

| Path | What lives there |
| --- | --- |
| `src/` | The React site, with one folder each for the Full-time, Startups, account and about pages |
| `server/` | The Hono API, source adapters, feed rules, accounts, enrichment, embeddings and the MCP server |
| `api/` | The Vercel function entry, which adds the sign-in gate and the described search routes |
| `scripts/` | Collectors, snapshot checks and build helpers |
| `dispatcher/` | The Cloudflare Worker that starts the hourly cycle |
| `data/` | The committed snapshot and the Full-time files |
| `tests/` | The Vitest suite |
| `.github/workflows/` | The refresh, Full-time, Add source, pull request and MCP Registry workflows |

## Roadmap

Planned work and everything already finished are tracked in [ROADMAP.md](ROADMAP.md).

## Contributing

Issues and pull requests are welcome, and the easiest way to help is to add a job board through the site, and bug reports that link to the role or page in question are the quickest to fix.

## Acknowledgments

- Every role comes from the public job boards and careers pages of the companies that posted it.
- The wordmark is set in Le Murmure by Velvetyne, used under the SIL Open Font License (`public/fonts/le-murmure-OFL.txt`).
- The glass controls come from Liquid Glass UI by Bilal Gürsen, copied unchanged into `src/components/liquid-glass/` under its MIT license.
- The headings and body text use Instrument Serif and Cooper Hewitt through Fontsource.
- Search by meaning and resume matching use the `bge-small-en-v1.5` model from BAAI.
- The Ashby, Greenhouse, Lever and Rippling board list for the Full-time feed comes from Common Crawl's public URL index and from the public SimplifyJobs job lists on GitHub.

## License

The repository does not have a license file yet, so the default copyright applies to the code. You are welcome to read it and fork it on GitHub, and please reach out before reusing it somewhere else. The bundled font and glass components keep their own licenses, listed above.
