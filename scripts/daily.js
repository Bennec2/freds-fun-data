// Daily orchestrator (GitHub Actions). Auto-publish ONLY on full
// validation pass (Earl, 2026-12-29).
//
// Flow per date (today + yesterday backfill, America/Toronto):
//   1. If catalog already has the date -> skip (idempotent).
//   2. Discover the show video (exact title + @thenyra). No show -> no-op.
//   3. Data trio, in priority order:
//      a. Manual trio in inbox/ (manual fallback always wins if present)
//      b. Automated fetch (scripts/fetch.js): HRN primary, heelsdown
//         cross-check, YouTube captions for seek/reveal + track derivation.
//         Fetched trio is written to inbox/ for audit, validated identically.
//      Fetch failure / mismatch -> HOLD (exit 2), alert issue, no publish.
//      Manual fallback: drop a prepared trio in inbox/ and re-run.
//   4. Validate. ANY error -> hold, publish nothing.
//   5. Publish days/<date>.json + catalog.json (day first, catalog last).
//
// Safe modes:
//   node scripts/daily.js --dry-run [date]   fetch+validate, write out/ only
//   node scripts/daily.js --proof 2026-12-27 re-fetch known date, compare counts
'use strict';
const fs = require('fs');
const path = require('path');
const { validateDay, buildPublishable, mergeCatalog, loadDay } = require('./pipeline');
const { discover } = require('./discover');
const { fetchShow } = require('./fetch');
const { compareDay } = require('./compare');

const ROOT = path.join(__dirname, '..');
function etDate(offsetDays) {
  const now = new Date(Date.now() + (offsetDays || 0) * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function writeTrio(date, trio, dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `initial-races-${date}.json`), JSON.stringify(trio.initial, null, 2));
  fs.writeFileSync(path.join(dir, `post-results-${date}.json`), JSON.stringify(trio.post, null, 2));
  fs.writeFileSync(path.join(dir, `timestamp-index-${date}.json`), JSON.stringify(trio.index, null, 2));
}
async function runDate(date, catalog, opts) {
  opts = opts || {};
  if (!opts.dryRun && catalog.days.some(d => d.date === date)) {
    return { date, status: 'already-published' };
  }
  const found = opts.videoId
    ? { found: true, videoId: opts.videoId, title: opts.title }
    : await discover(date);
  if (!found.found) return { date, status: 'no-show', reason: found.reason };
  const inbox = path.join(ROOT, 'inbox');
  const trioFiles = ['initial-races-', 'post-results-', 'timestamp-index-']
    .map(p => path.join(inbox, p + date + '.json'));
  let trio, source, fetchReport;
  if (!opts.forceFetch && trioFiles.every(f => fs.existsSync(f))) {
    trio = loadDay(date, inbox);
    source = 'manual-inbox';
  } else {
    try {
      const fetched = await fetchShow(date, found.videoId, found.title);
      trio = fetched; source = 'automated-fetch'; fetchReport = fetched.report;
      writeTrio(date, trio, opts.dryRun ? path.join(ROOT, 'out', 'inbox') : inbox);
    } catch (e) {
      return { date, status: 'hold', videoId: found.videoId,
        reason: 'automated fetch held: ' + e.message +
          ' — manual fallback: place prepared trio in inbox/ and re-run' };
    }
  }
  if (trio.post.videoId !== found.videoId || trio.index.videoId !== found.videoId) {
    return { date, status: 'hold', reason: 'trio videoId does not match discovered video ' + found.videoId };
  }
  const v = validateDay(date, trio.initial, trio.post, trio.index);
  if (!v.ok) return { date, status: 'hold', source, reason: 'validation failed: ' + v.errors.join('; ') };
  if (opts.dryRun) {
    return { date, status: 'dry-run-ok', source, counts: v.counts, warnings: v.warnings, fetchReport };
  }
  const { dayJson, entry } = buildPublishable(date, trio.initial, trio.post, trio.index, v);
  fs.mkdirSync(path.join(ROOT, 'days'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'days', date + '.json'), dayJson);
  const merged = mergeCatalog(catalog, entry);
  fs.writeFileSync(path.join(ROOT, 'catalog.json'), JSON.stringify(merged, null, 2));
  return { date, status: 'published', source, counts: v.counts, warnings: v.warnings, fetchReport, catalog: merged };
}
async function proof(date) {
  const known = JSON.parse(fs.readFileSync(path.join(ROOT, 'days', date + '.json'), 'utf8'));
  const fetched = await fetchShow(date, known.videoId, known.index.title);
  const v = validateDay(date, fetched.initial, fetched.post, fetched.index);
  const cmp = compareDay(fetched, known);
  return { date, validationOk: v.ok, validationErrors: v.errors,
    warnings: v.warnings, fetchReport: fetched.report, compare: cmp };
}
async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run') || process.env.FREDS_FUN_DRY_RUN === '1';
  const proofIdx = args.indexOf('--proof');
  if (proofIdx >= 0) {
    try {
      const r = await proof(args[proofIdx + 1]);
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.validationOk && r.compare.materialOk ? 0 : 2);
    } catch (e) { console.error('PROOF HOLD:', e.message); process.exit(2); }
  }
  const dateArg = args.find(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const dates = dateArg ? [dateArg] : [etDate(0), etDate(-1)];
  let catalog = { days: [] };
  const catPath = path.join(ROOT, 'catalog.json');
  if (fs.existsSync(catPath)) catalog = JSON.parse(fs.readFileSync(catPath, 'utf8'));
  let hold = false;
  for (const date of dates) {
    const r = await runDate(date, catalog, { dryRun });
    if (r.catalog) catalog = r.catalog;
    const printable = Object.assign({}, r); delete printable.catalog;
    console.log(JSON.stringify(printable));
    if (r.status === 'hold') hold = true;
  }
  if (hold) { console.error('HOLD: a show needs attention — nothing invalid was published.'); process.exit(2); }
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { runDate, etDate, proof, writeTrio };
