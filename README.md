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

Automated (fetcher built + proof-gated 2026-12-30):

- **Discovery** (`scripts/discover.js`): NYRA channel RSS + oEmbed,
  accepted only on exact show-title match for the date and @thenyra
  author. A video ID is never guessed. No show = clean no-op.
- **Fetch** (`scripts/fetch.js`): Horse Racing Nation entries-results
  (entries, scratches derived from finish accounting, finish order,
  also-rans, Win/Place/Show + Exacta/Trifecta payouts, dead heats,
  coupled entries, short-field null pools), cross-checked against
  heelsdownmag racecards (post times ET, scratches, finish order;
  Equibase entries/post-time fallback if heelsdown is unavailable).
  Tracks are **derived from the broadcast captions** (per-race
  horse-name clusters), never assumed; partial cards publish only the
  races the broadcast showed. YouTube English auto-captions (via yt-dlp;
  direct timedtext now returns empty without a proof-of-origin token)
  give seek/reveal timestamps with confidence flags.
- **Validation** (`scripts/pipeline.js`): every finisher is a
  non-scratched entry (coupled 1/1A = one interest), all runners
  accounted for, scratches consistent, win payout present, seek <
  reveal, seeks strictly increasing. Any fetch/cross-check/validation
  error **holds**: nothing publishes, an alert issue opens.
- **Publish**: day file first, catalog last, sha256 per day; the
  workflow commits **only on full validation pass**. Schedule:
  ~9:30 p.m. ET + 8 a.m. ET retry (UTC cron, one-hour DST drift,
  dates computed in America/Toronto). Fetcher tests
  (`scripts/fetch.test.js`) gate every run.
- **Proof gate**: `node scripts/daily.js --proof 2026-12-27` re-fetches
  a known-good date live and compares counts only (no spoilers).
  2026-12-30 proof: validation passed; 3 tracks / 30 races / 330 horses /
  40 scratched / 2 dead heats; names, scratches, post times, finish
  order, all WPS/Exacta/Trifecta payouts matched known-good exactly;
  morning line matched 308/330 (Gulfstream source disagreement, HRN vs
  heelsdown); seeks 29/30 within 5 min of manual index (minute-precision
  estimates both sides); jockey/trainer are full names vs abbreviated
  in manual data. Tampa/Santa Anita/Fair Grounds/Laurel cards that day
  were correctly excluded by caption evidence.
- **Safe modes**: workflow dispatch `dry-run` (fetch+validate, publish
  nothing) and `proof` (above).

**Manual fallback (always available, wins over fetch):** place a
prepared trio in `inbox/` — `initial-races-<date>.json`,
`post-results-<date>.json`, `timestamp-index-<date>.json` — commit, and
re-run the workflow. The fetched trio is also written to `inbox/` for
audit when the automated path publishes.

Known limits: a track the captions cannot prove (weak name clusters +
garbled track name) holds for manual prep rather than guessing;
Caymanas/Yonkers-type segments with no usable source are excluded by
the same caption rule; source layout changes hold with the failing
check named in the alert issue.

## Clients

- Chrome extension (v2.6.0+): fetches `catalog.json` from
  `raw.githubusercontent.com/Bennec2/freds-fun-data/main/`, merges over
  its bundled 16 dates, fetches day files for new dates, verifies
  sha256, and falls back to bundled data offline.
- Tablet web app: same catalog; results stay hidden until See results.
