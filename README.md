# Fred's Fun — race data catalog

Public data feed for **Fred's Fun**, a fantasy-points game played beside
*America's Day at the Races* videos on YouTube. **Points have no cash
value. No real-money wagering.** This repo holds race-day data only —
no player balances, accounts, or personal data.

## Layout

- `catalog.json` — schema 1 index: every show date kept forever
  (clients list only the rolling 14 free days; older days are retained
  for a possible premium tier). Counts and hashes only — **no winners,
  no payouts, no spoilers**.
- `days/<date>.json` — one show: entries/scratches, timestamp index,
  and official results/payouts. Results exist here so the game can
  settle; clients render them only after the player's "See results" tap.
- `scripts/` — discovery, validation, publish pipeline.
- `inbox/` — prepared data trios awaiting validation/publish.
- `.github/workflows/daily.yml` — scheduled daily job.

Seeded 2026-12-29 with 16 show dates / 411 races (Nov 29 – Dec 27, 2026).

## Sources

Entries, scratches, results and payouts are facts from public pages:
Horse Racing Nation entries-results (primary), cross-checked against
Equibase / heelsdownmag racecards during manual prep. Show videos are
NYRA's *America's Day at the Races* on YouTube (@thenyra); this repo
stores only the video ID and seek timestamps, no video. Track names
are used to identify races; no track logos are hosted here.

## What is automated / what is manual (honest status)

Automated now:

- **Discovery** (`scripts/discover.js`): NYRA channel RSS + oEmbed,
  accepted only on exact show-title match for the date and @thenyra
  author. A video ID is never guessed. No show = clean no-op.
- **Validation** (`scripts/pipeline.js`): every finisher is a
  non-scratched entry (coupled 1/1A = one interest), all runners
  accounted for, scratches consistent, win payout present, seek <
  reveal, seeks strictly increasing.
- **Publish**: day file first, catalog last, sha256 per day; the
  workflow commits **only on full validation pass** and opens an alert
  issue on any hold. Schedule: ~9:30 p.m. ET + 8 a.m. ET retry
  (UTC cron, one-hour DST drift, dates computed in America/Toronto).

**Not yet implemented — manual step, not faked:**

- Automated fetching of entries/results (HRN) and caption timestamps.
  Until that lands, a prepared trio must be placed in `inbox/`:
  `initial-races-<date>.json`, `post-results-<date>.json`,
  `timestamp-index-<date>.json`. If a show is discovered without its
  trio, the job **holds, publishes nothing, and alerts** via a GitHub
  issue. That is the intended behaviour, not a silent failure.

## Clients

- Chrome extension (v2.6.0+): fetches `catalog.json` from
  `raw.githubusercontent.com/Bennec2/freds-fun-data/main/`, merges over
  its bundled 16 dates, fetches day files for new dates, verifies
  sha256, and falls back to bundled data offline.
- Tablet web app: same catalog; results stay hidden until See results.
