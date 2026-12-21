# Speaker Atlas

A local conference, CFP and travel-funding tracker with automatic source collection. It uses ordinary Node.js code and HTML parsers. No LLM, AI API key, account or paid service is required.

## Run locally

Use Node.js **20.18.1 or newer**. The pinned Cheerio dependency parses HTML.

```sh
cd /home/syedowais/Desktop/sites/speaker-atlas
npm ci
npm start
```

Open **http://127.0.0.1:4187**. If you extracted the source archive elsewhere, run those npm commands inside that folder.

The local server runs the collector every **24 hours**, and immediately on startup if a collection is overdue. **Refresh events** in the footer requests a check immediately. The browser can be closed; the Node process and computer must stay running with internet access. Sleeping or turning off the computer pauses collection. Restarting catches up with one run, rather than replaying missed runs.

The interface displays the most recently completed snapshot while a check is running. Browse by community, location, topic and month. Open calls shows speaking opportunities by submission deadline. Collection diagnostics are available with `node scripts/check-data.mjs`. Failed requests retain previous data. The website needs HTTP; do not open `dist/index.html` directly as a file.

Other commands:

```sh
npm run sync          # collect once and update dist/data.json
npm run sync:watch    # run the repeating collector without the website server
npm run start:static  # inspect the current snapshot without making source requests
npm run build:data    # rebuild from research inputs and saved source snapshots
npm test             # deterministic parser, merge, date and scheduler tests
node scripts/check-data.mjs
node scripts/check-http.mjs  # requires the normal local server on port 4187
```

Run one scheduler at a time. A file lock prevents overlapping collections, including a CLI run competing with the server. A crashed process's abandoned lock is recovered when its process ID is no longer alive. `SPEAKER_ATLAS_PORT` changes the server port; it always binds to loopback.

## Directory design

Speakers described having to search individual event sites to find deadlines in this [first-person developer discussion](https://www.reddit.com/r/ExperiencedDevs/comments/10w0xg1/). [Sessionize’s speaker guide](https://sessionize.com/playbook/getting-started-speakers) identifies dates, location, submission deadlines, topics and expenses as questions speakers check before applying. [SeeCFP](https://seecfp.com/) presents event dates alongside the closing date. Those observations informed the Events and Open calls views. An upcoming conference remains available after its call closes.

The CNCF community filter includes KubeCon, Kubernetes Community Days, linked CNCF chapters and co-located programs. [CNCF’s events guide](https://www.cncf.io/events/) describes those different event types. Independent conferences about Kubernetes are discoverable through the Cloud native topic. Filters combine in the URL, so you can bookmark a view such as `#events?family=cncf&region=india`.

The Funding tab lists attendee scholarships and grants separately from speaker support. Select a coverage level or search for a conference. Award cards show coverage, available payment terms and application dates. Open an award for eligibility, exclusions and organizer links. The location filter refers to where the conference takes place.

## What gets collected

Edit **config/sources.json** to set the interval, selected topics, request limits and discovery sources. Restart a running scheduler after changing its interval.

| Source | Automatic behavior |
| --- | --- |
| [confs.tech conference data](https://github.com/tech-conferences/conference-data) | Discover current and next-year conferences in the configured C++, Go, DevOps, SRE, API, networking, open-source, testing, data and Python categories as feeds become available. |
| [using std::cpp](https://eventos.uc3m.es/156032/section/67733/using-std-cpp-2027.html) | Read the university's call for talks, submission deadline and conference dates. |
| [DevOpsDays](https://devopsdays.org/events/) | Discover events from the upcoming-events directory. |
| [Go Wiki conference calendar](https://go.dev/wiki/Conferences) | Discover upcoming Go conferences with published dates and organizer links. A listed CFP link alone does not establish that submissions are open. |
| HasGeek | Discover in-person events from Rootconf and Bengaluru Systems. Check the submission forms for dated platform engineering meetups and the rolling systems call. |
| apidays | Follow calendar links to city editions and check the year and venue. Month-only announcements can be filtered by month. |
| USENIX SREcon | Track regular talks, lightning talks, and attendee grant applications independently. |
| C++Now | Check the organizer’s submission portal for the current edition and deadline, and read its linked announcement for speaker support. |
| [FOSS United](https://fossunited.org/events) | Discover Indian community events from the event cards. |
| Sessionize CFPs | Parse supported event dates, location, opening date, closing date and portal availability. Use exact UTC cutoffs when present. |
| pretalx CFPs | Parse the supported closing-date template and public event metadata. Convert explicit organizer timezones; ambiguous times remain unverified. |
| FOSS United event pages | Parse supported event and CFP dates; confirm availability separately when it is not explicit. |
| [ICANN Fellowship Program](https://www.icann.org/fellowshipprogram) | Discover numbered meeting fellowships. Read the venue, dates, application window and alumni-only rounds. New rounds enter with travel coverage unconfirmed. |
| [PyCon DE](https://pycon.de/financial-aid/) and [PyCascades](https://2027.pycascades.com/about/grants/) | Read the 2027 in-person award caps, payment rules and published application dates. PyCon DE uses the intercontinental tier for travel from India. |
| [KubeCon Europe scholarships and travel funding](https://events.linuxfoundation.org/kubecon-cloudnativecon-europe/attend/scholarships-travel-funding/) | Read the two 2027 awards separately. Each has its own deadline, covered expenses and application status. |
| [GopherCon Europe](https://www.gophercon.eu/) | Read the 2027 diversity scholarship section. Display sponsor-dependent travel and accommodation as conditional. |
| Other known pages, including apidays and additional funding programs | Monitor page changes for review. |

The current limits allow 106 unique known detail sources and 20 supported newly discovered detail sources per run. The source list exposes the method used for each check. The collector uses bounded responses, timeouts, limited concurrency, per-host delays, conditional requests when available and one bounded retry for transient failures. It does not sign in or bypass access challenges. Pages requiring JavaScript or layouts it cannot recognize remain visibly unparsed.

This covers the configured directories and known sources, **not every conference on the internet**. Directory additions are leads, not guarantees of relevance or an open CFP. Some topic categories are broad. Sites can change their layout, so individual parsers may need maintenance.

## Funding and trustworthy dates

Funding cards identify automatically checked terms, automatically checked application dates, or a research date. The supported organizer parsers update recognized amounts and deadlines. A missing page, an edition rollover or a change to unfamiliar policy wording marks the award for review. An automated terms check expires after the configured freshness interval even if the worker goes offline. Other awards use researched coverage and eligibility. The full-cost filter requires an explicitly reviewed award.

Conflicting dates, changed policy text and unavailable pages are exposed for review. A successful fetch means that a source was checked; it does not prove every claim on that page. “Researched” and “Discovered” dates are distinct from automatic check times. Exact cutoffs are displayed in IST; dates without times remain dates, rather than invented midnight deadlines.

Changed policy flags stay set until someone reviews them. To acknowledge one after checking its page, stop the collector, update the applicable research notes, then set that source's `reviewRequired` to `false` in `state/collector.json` and rebuild. There is no automatic funding approval workflow.

## Files and local progress

- `research/`: original research, India/apidays additions, and November 26 corrections.
- `config/sources.json`: collector settings and discovery coverage.
- `scripts/collector/`: parsers, request client, merging, scheduler and persistence.
- `state/collector.json`: last successful source records, change history and discovered catalog. Keep this to preserve automatic IDs and previous snapshots.
- `dist/data.json`: atomically replaced website data, safe to read during collection.
- `dist/`: standalone website HTML, CSS, JavaScript and data.

Bookmarks, stages and notes use browser local storage. Collection does not overwrite them. They do not sync between devices; use the progress backup download. Changing from `127.0.0.1` to `localhost`, or changing the port, creates a different browser storage origin.

## Deploy it yourself

### Render, Supabase and an external daily cron

One free Render **Web Service** serves the frontend at `/` and the Node backend at `/api/`. Your existing GitHub repository holds the code, Supabase stores the event directory and collection history, and cron-job.org triggers the daily refresh. Use the same Render URL on every device. Render builds the branch you connect during setup. [Render Git integration](https://render.com/docs/git-provider) · [Render web services](https://render.com/docs/web-services)

**Visibility.** The GitHub repository can be private while your Render URL is public. Visitors can read the frontend and the public directory JSON, including the current `talks` array with draft titles and notes. Review `dist/data.json` before publishing. The Supabase checkpoint stays server-side. Bookmarks and submission notes you enter using the website stay in that browser.

#### 1. Push the app to your existing GitHub repository

Open your existing repository on GitHub and copy its HTTPS clone URL from **Code → HTTPS**. You can keep the repository private and grant Render access to this repository when you connect it. [GitHub cloning instructions](https://docs.github.com/en/repositories/creating-and-managing-repositories/cloning-a-repository)

Use the clean source ZIP and a fresh checkout of the repo you created for this app. Substitute your actual GitHub clone URL in the command below. If you already cloned the repo, start in that checkout at the unzip step. Unzip can prompt about an existing starter README or ignore file. Choose the archive copy for those starter files if you want the bundled guide and ignore rules.

```sh
cd ~/Desktop
git clone https://github.com/YOUR-ACCOUNT/YOUR-REPO.git speaker-atlas-render
cd speaker-atlas-render
unzip ~/Desktop/outputs/speaker-atlas-source.zip -x '.github/workflows/*'
git add .
git status --short
git commit -m "Add Speaker Atlas"
git push -u origin HEAD
git branch --show-current
```

An empty-repository warning on the first clone is expected for an empty repo. Refresh GitHub and check for `package.json`, `package-lock.json`, `dist/index.html`, `scripts/serve.mjs`, `research/` and `config/supabase.sql`. The unzip command skips the optional GitHub Pages workflow because cron-job.org will run the schedule. Use the branch printed by the final command in Render.

#### 2. Create the Supabase database

1. In Supabase, create a free project in your own organization. Pick a region close to your Render region, save the database password in your password manager, and wait for the project to finish provisioning.
2. In the project's **Data API** settings, enable the API and ensure `public` is an exposed schema. Open **SQL Editor → New query**, paste the contents of [config/supabase.sql](config/supabase.sql), and click **Run**. In **Table Editor**, you should see an empty `public.speaker_atlas_snapshot` table. One row will hold both the directory and its collector checkpoint after the first completed run.
3. Copy the **Project URL** from **Connect**. It looks like `https://PROJECT_REF.supabase.co`. From **Settings → API Keys**, copy or create a backend **secret key** beginning with `sb_secret_`. Keep it for Render.
4. Generate a separate refresh token on your computer with `openssl rand -hex 32`. Save it in your password manager. Render and cron-job.org need the same value.

The SQL enables row-level security and grants table access to the backend service role. The application only needs the project URL and secret key to use the Data API. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) · [Data API permissions](https://supabase.com/docs/guides/api/securing-your-api)

#### 3. Create the Render service

Open the Render dashboard and select **New → Web Service → Git Provider → GitHub**. Authorize Render for your existing repository, choose it and fill in the service settings. If the repo is missing from the list, open the Render GitHub App settings and include the repo under **Repository access**. [Render setup](https://render.com/docs/web-services) · [Render GitHub access](https://render.com/docs/git-provider)

| Render setting | Value |
| --- | --- |
| Name | An available name such as `speaker-atlas-yourname` |
| Language / runtime | Node |
| Branch | The branch you pushed in step 1, usually `main` |
| Root directory | Leave blank when `package.json` is at the repository root |
| Build command | `npm ci --omit=dev` |
| Start command | `npm start` |
| Instance type | Free |
| Health check path | `/health` |
| Auto-deploy | On Commit |

Under **Environment**, add these values before clicking **Deploy Web Service**. Enter each value without surrounding quotes. Keep secrets in the Render dashboard and out of Git. [Render environment variables](https://render.com/docs/configure-environment-variables) · [Render Node versions](https://render.com/docs/node-version)

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | Project origin from step 2, e.g. `https://PROJECT_REF.supabase.co` |
| `SUPABASE_SECRET_KEY` | Supabase backend `sb_secret_…` key |
| `ATLAS_REFRESH_TOKEN` | The separate generated refresh token |
| `NODE_VERSION` | `24.x` to keep the app on the Node 24 release line |

Render supplies `PORT` and `RENDER`. Supabase handles persistence. Leave the disk setting empty. When Render says **Live**, copy the actual HTTPS service URL. Open `/health` on that URL and look for `{"status":"ok"}`. At this point `/api/events` can return HTTP 503 while the database is empty.

#### 4. Schedule and run the first refresh

In cron-job.org, create two jobs. Use your actual Render service URL as the base and choose **Asia/Kolkata**. Configure the request method and custom header in the job's request settings. The refresh request takes an empty body.

| Job | Daily time | Method and path | Request header |
| --- | --- | --- | --- |
| Wake Speaker Atlas | 08:00 IST | `GET /health` | None |
| Refresh conferences | 08:05 IST | `POST /api/refresh` | Name `Authorization`, value `Bearer YOUR_REFRESH_TOKEN` |

Replace `YOUR_REFRESH_TOKEN` with the value stored under `ATLAS_REFRESH_TOKEN` on Render. Include one space after `Bearer`. Only this token goes into cron-job.org. For a scheduler using UTC, the times are 02:30 and 02:35 UTC.

Run the health job once, then run the refresh job once from cron-job.org. A successful refresh request returns **HTTP 202** and starts the collection in the background. A duplicate request during the run joins the existing collection. Render free instances can take about a minute to wake and cron-job.org stops waiting after 30 seconds. If a cold-start request times out, check the status and rerun the refresh once the service is awake. [cron-job.org timeouts and headers](https://cron-job.org/en/faq/) · [Render free service behavior](https://render.com/docs/free)

#### 5. Verify the data and update the code later

| Open on your Render URL | What to check |
| --- | --- |
| `/api/status` | The runtime mode is `external`. Wait for `runtime.running` to become `false`. Check a recent `lastRun.finishedAt`, a positive `lastRun.successful` count and `runtime.lastError`. A `partial` result means some sources failed. |
| `/api/events` | HTTP 200 with an `opportunities` array and the run timestamp. Supabase Table Editor should now show row `id = 1`. Subsequent collections update this row. |
| `/` | Browse the conference directory. Open **Open calls**, select an event and follow the organizer link to submit. |

For a **401 on the refresh job**, check the bearer header and its value against Render. For a **500 on the data/status endpoint** or a database error in `runtime.lastError`, check the Render logs, project URL, secret key, Data API settings and that the SQL ran in that project. For a **503 before the first result**, check whether the refresh job was accepted and whether collection has finished. If the site has data but the timestamp stops advancing, inspect the refresh job's execution history.

For future code changes, edit the same checkout, run `npm ci` and `npm test`, commit, and push to the branch Render tracks. Render redeploys the Node service and frontend from that commit. The daily job updates conference data in Supabase between deployments.

For an existing paid Render installation using a disk, `SPEAKER_ATLAS_DATA_DIR` can point to the mount path. The optional Vercel frontend configuration uses `ATLAS_BACKEND_ORIGIN` to forward data requests to Render. [Vercel external rewrites](https://vercel.com/docs/routing/rewrites)

### Free hosting with GitHub Actions and GitHub Pages

For a public personal directory, one GitHub Free account can run the existing collector and host the site. The scheduled job checks organizer sources once a day and publishes the validated `dist/` directory to your free `github.io` address. Each run saves `state/collector.json` and `dist/data.json` in the repository so the next run can reuse source history. Your computer can be off. [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [Standard runner pricing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

1. Create a **public repository** in your own GitHub account. Its contents, including the talk ideas in the research files, will be public. Put the project files at the repository root, including `.github/workflows/conferences.yml`. Personal bookmarks and submission notes entered in the website stay in that browser.
2. Under **Settings → Pages → Build and deployment**, choose **GitHub Actions**. Under **Settings → Secrets and variables → Actions → Variables**, create a repository variable named `ATLAS_AUTO_REFRESH` with value `true`. The workflow uses GitHub's built-in token to update the two snapshot files. The default branch must permit that write.
3. Under **Actions → Refresh conference directory → Run workflow**, choose the default branch and run once. The **github-pages** deployment link opens the finished site. Later runs are scheduled for 02:35 UTC (08:05 India time). You can also refresh from the same Actions screen yourself.

If an individual source fails, its calls drop out of **Open calls**. If collection or validation fails entirely, Pages keeps serving the previous version and the browser expires open confirmations after 26 hours with the default settings. The remaining maintenance is checking failed runs and updating parsers when organizers change their sites. GitHub schedules can be delayed and can be disabled after 60 days of repository inactivity. [Scheduled workflow behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)

**Open calls** requires an organizer source that explicitly reports an open application, with a successful check within the configured freshness window (26 hours by default, allowing two hours for a delayed daily run). The browser rechecks the age even if collection stops. A known exact cutoff removes the call at expiry. A date without a timezone moves to “Check speaker call” as soon as that day could have started anywhere. Open the linked official form before preparing or submitting a proposal. Reviewed leads, including calls on unsupported portals, remain available under Events.

### Other hosting

Serve `dist/` as the public website. Keep the checkout, installed dependencies and the writable `state/` directory on persistent storage. Only the contents of `dist/` belong in the public web root.

For a server you manage, the following example user crontab entry runs the collector once a day. Adjust the checkout path and Node executable for your installation.

```cron
35 2 * * * cd /srv/speaker-atlas && /usr/bin/node scripts/sync-events.mjs
```

If the web server reads files from a separate directory on the same filesystem or a mounted volume, copy the static assets there during your deployment and add `--static-dir /srv/www/speaker-atlas` to the sync command. The collector replaces the public `data.json` atomically after a successful or partially successful run. Failed sources keep their previous records and are marked for review. An entirely failed run skips the additional public copy.

On a static hosting service with no writable web root, schedule the same collector command on a worker with persistent state and use your host’s upload or redeploy step to deliver the resulting `dist/data.json`. A static upload alone serves the last snapshot. The local preview server binds to loopback.

The source archive includes the opt-in Pages workflow and excludes Git history, `node_modules` and `.openai` hosting configuration. Your chosen host controls access.

## Attribution and verification

The confs.tech directory is community-maintained and distributed under the MIT license; its license is included in `dist/conference-data-license.txt`. Organizer URLs remain attached to each opportunity. The interface uses local font fallbacks.

Conference hall photograph by [Marwen Larafa on Unsplash](https://unsplash.com/photos/audience-members-seated-in-a-conference-hall-watching-a-presentation-3ZAtXAQ81IU).

Tests exercise extraction, date conflicts, timezone conversion, deduplication, funding preservation, network failures, conditional requests, stale data and scheduler overlap. `check-data.mjs` validates the generated snapshot; `check-http.mjs` checks served assets and the local status endpoint. Run `node scripts/check-directory.mjs` with Playwright Chromium installed to exercise desktop and mobile browsing, saved notes and filtering.
