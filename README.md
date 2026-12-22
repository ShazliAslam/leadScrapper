<<<<<<< HEAD
# Shazli Aslam — AI LeadPilot

A standalone, working SaaS for **genuine business discovery, website research, AI qualification and human-approved cold email outreach**.

Every number in the dashboard comes from the database and the real integrations. Nothing is simulated: blocked sources are reported as blocked, unconfigured providers are reported as unconfigured, and no lead, email or send is ever fabricated.

---

## 1. What it does

| Stage | What happens |
| --- | --- |
| **Discovery** | 11 individually implemented connectors search public directories and licensed APIs. Each run returns real listings or a precise status (`blocked_robots`, `captcha`, `needs_key`, `no_results`, `parse_error`). |
| **Deduplication** | Candidates are matched across sources by normalized email, domain and company identity; duplicates merge their source attribution instead of creating new leads. |
| **Research** | The company's own website is crawled (only if `robots.txt` allows) for public emails, phones, services, decision makers and website signals. Every value keeps its source URL. |
| **Validation** | Syntax, role-account, disposable-domain checks plus optional MX lookup. |
| **Qualification** | 0–100 score (Hot / Warm / Cold / Unqualified) with evidence-backed reasons. LLM engine (Gemini / OpenRouter) or a transparent rule-based scorer. Never invents problems, budgets or intent. |
| **Email generation** | Two concise, unique, personalised variations per lead with subject, observation, value proposition and a natural CTA. Compliance footer appended at send time. |
| **Approval & sending** | Human approval is on by default. Autonomous sending must be activated explicitly. Sending enforces suppression, windows, daily limits, intervals and duplicate prevention. |
| **Replies** | Gmail API or IMAP sync, classification (interested / not interested / out of office / unsubscribe / bounce / question), automatic sequence stop. |
| **Follow-ups** | Context-aware sequence (default days 0, 4, 9, 15), stopped on reply, bounce, unsubscribe or campaign cancellation. |
| **Automation** | Persistent, database-backed workflow with per-stage run records, retries, pause/resume and daily reports. |

---

## 2. Stack (and how it maps to the requested architecture)

The product runs on the platform it is deployed to (Vercel + Supabase), so the requested Python stack was implemented with direct equivalents rather than shipped as dead code:

| Requested | Implemented here |
| --- | --- |
| FastAPI modular API | Vercel serverless Node API routes in `api/`, with domain modules in `lib/` (discovery, extraction, ai, sending, replies, followups, scheduler) |
| SQLAlchemy + SQLite/PostgreSQL | Supabase PostgreSQL with 21 related tables, foreign keys and application-enforced uniqueness (`supabase/schema.sql`) |
| APScheduler | Database-backed tick scheduler (`lib/scheduler.js`): every stage writes an `automation_runs` row, so state survives restarts |
| BeautifulSoup + Playwright | `cheerio` HTML parsing for permitted public pages (`lib/htmlx.js`) |
| Pandas / OpenPyXL | `xlsx` for CSV and XLSX exports (`api/leads.js`) |
| Gemini / OpenRouter | Configurable providers with JSON output (`lib/ai.js`) |
| Gmail OAuth2 + SMTP + IMAP | Gmail API (raw REST + OAuth2 refresh) and SMTP/IMAP via `nodemailer` / `imapflow` |
| React + TypeScript + Tailwind + Recharts | Vite + React 19 + TypeScript + Tailwind v4 + Recharts |

---

## 3. Discovery connectors — real status

Measured live by `tests/connectors.test.mjs` (run it any time; the UI also has a **Test connector live** button per source):

| Source | Kind | Status without configuration |
| --- | --- | --- |
| OpenStreetMap (Overpass API) | open data | **Works** — real mapped businesses, no key |
| Hotfrog | public web | **Works** — `robots.txt` allows `/search/` |
| Google Maps / Places | official API | Needs a Places API key |
| Yelp (Fusion API) | official API | Needs a Fusion key (`yelp.com` disallows crawling) |
| Foursquare (Places API) | official API | Needs a Places key (public search disallowed) |
| Better Business Bureau | public web | Blocked — `robots.txt` disallows query URLs |
| Yell (UK) | public web | Blocked — robots allow, but a bot challenge is served |
| Manta | public web | Blocked — Cloudflare challenge |
| Yellow Pages | public web | Blocked — `robots.txt` unreadable (403) |
| Brownbook | public web | Blocked — `robots.txt` unreadable (403) |
| Chamber of Commerce | public web | Blocked — `robots.txt` unreadable (403) |

Blocked sources are never bypassed and never return invented data. Enable a licensed provider key to get coverage for those directories.

---

## 4. Setup

### 4.1 Environment

Copy `.env.example` to `.env`:

```
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<publishable key>   # server-side only, never shipped to the browser
SUPABASE_SERVICE_ROLE_KEY=<service role key>       # server-side only
VITE_SUPABASE_URL=https://<project>.supabase.co    # used at build time only
VITE_GOOGLE_CLIENT_ID=<google sign-in client id>
VITE_GOOGLE_AUTH_PROXY=<oauth proxy callback>
```

The browser never receives the Supabase key: sign-in goes through `POST /api/auth`, which talks to Supabase Auth with the service-role key.

### 4.2 Database

Apply `supabase/schema.sql` to a fresh Supabase project (21 tables + deny-all RLS policies). Then seed the connector catalogue:

```sql
-- sources are seeded automatically on first API call if missing; see lib/connectors/index.js
```

> **Important:** enable Row Level Security on every table (the script does this). All application traffic uses the service role through authenticated API routes; RLS keeps the public REST API closed.

### 4.3 Install & run

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check + production build
```

Demo account: `demo@example.com` / `password123` (the first account created becomes the workspace admin).

---

## 5. Integrations

**Gmail OAuth2** — Integrations → Gmail OAuth: create a Web OAuth client in Google Cloud, enable the Gmail API, add `<your-origin>/integrations` as an authorised redirect URI, paste the client ID/secret, then *Connect Gmail account*. Scopes: `gmail.send`, `gmail.readonly`, `userinfo.email`.

**SMTP / IMAP** — Integrations → Sender accounts → Add SMTP account. For Gmail use an app password. *Verify SMTP*, *Send test* and *Check inbox* perform real operations.

**AI provider** — Integrations → AI provider: Gemini or OpenRouter with any model name and key. Without a key the app uses the rule-based scorer and template email engine (clearly labelled).

**Discovery keys** — Integrations → Discovery keys: Google Places, Yelp Fusion, Foursquare. Keys are encrypted with AES-256-GCM and never returned to the browser.

---

## 6. Automation

`POST /api/automation {"action":"tick"}` advances exactly one pipeline stage and records it. While the dashboard is open a heartbeat ticks every 45 s; for unattended operation point any cron service (Vercel Cron, GitHub Actions, cron-job.org) at the same endpoint with a session token. All state is in the database, so restarts lose nothing.

---

## 7. Compliance

- robots.txt, provider terms and rate limits are respected; CAPTCHAs and challenges are never bypassed.
- Every email carries sender identification, a one-line opt-out and a `List-Unsubscribe` header. No tracking pixels.
- Suppressed, unsubscribed and hard-bounced addresses are never contacted again.
- Human approval is enabled by default; autonomous sending requires explicit activation (logged with a timestamp).

---

## 8. Tests

```bash
npm test                 # unit tests (robots, dedupe, validation, scoring, crypto, extraction)
npm run test:connectors  # live tests against every directory connector
npm run test:e2e         # full workflow against a deployed instance (BASE_URL=...)
```

---

## 9. Deployment

The app is a standard Vite + Vercel Functions project:

```bash
npm run build
vercel --prod
```

`vercel.json` contains the SPA rewrite (`/((?!api/).*)` → `/index.html`) and the build install command. Serverless functions live in `api/`; shared server modules live in `lib/`.
=======
# leadScrapper
>>>>>>> 474be3756685e96121014fdcc2fd7f609a7e9b66
