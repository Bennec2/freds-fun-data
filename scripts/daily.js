// Daily orchestrator (GitHub Actions). Auto-publish ONLY on full
// validation pass (Earl, 2026-12-29).
//
// Flow per date (today + yesterday backfill, America/Toronto):
//   1. If catalog already has the date -> skip (idempotent).
//   2. Discover the show video (exact title + @thenyra). No show -> no-op.
//   3. Look for a prepared data trio in inbox/:
//        inbox/initial-races-<date>.json
//        inbox/post-results-<date>.json
//        inbox/timestamp-index-<date>.json
//      AUTOMATED FETCH OF ENTRIES/RESULTS/CAPTIONS IS NOT YET IMPLEMENTED
//      (see README "What is automated / what is manual"). If the trio is
//      absent the run HOLDS: exit 2, workflow opens an alert issue, and
//      nothing is published. Never fabricate races or results.
//   4. Validate the trio. ANY error -> hold (exit 2), publish nothing.
//   5. Publish days/<date>.json + catalog.json (day first, catalog last).
//      Warnings publish and are printed for the alert step.
'use strict';
const fs = require('fs');
const path = require('path');
const { validateDay, buildPublishable, mergeCatalog, loadDay } = require('./pipeline');
const { discover } = require('./discover');

const ROOT = path.join(__dirname, '..');
function etDate(offsetDays) {
  const now = new Date(Date.now() + (offsetDays || 0) * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
async function runDate(date, catalog) {
  if (catalog.days.some(d => d.date === date)) return { date, status: 'already-published' };
  const found = await discover(date);
  if (!found.found) return { date, status: 'no-show', reason: found.reason };
  const inbox = path.join(ROOT, 'inbox');
  const trio = ['initial-races-', 'post-results-', 'timestamp-index-']
    .map(p => path.join(inbox, p + date + '.json'));
  if (!trio.every(f => fs.existsSync(f))) {
    return { date, status: 'hold', videoId: found.videoId,
      reason: 'show found (' + found.videoId + ') but entries/results/caption trio not in inbox/ — automated fetch not yet implemented, manual prep needed' };
  }
  const { initial, post, index } = loadDay(date, inbox);
  if (post.videoId !== found.videoId || index.videoId !== found.videoId) {
    return { date, status: 'hold', reason: 'trio videoId does not match discovered video ' + found.videoId };
  }
  const v = validateDay(date, initial, post, index);
  if (!v.ok) return { date, status: 'hold', reason: 'validation failed: ' + v.errors.join('; ') };
  const { dayJson, entry } = buildPublishable(date, initial, post, index, v);
  fs.mkdirSync(path.join(ROOT, 'days'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'days', date + '.json'), dayJson);
  const merged = mergeCatalog(catalog, entry);
  fs.writeFileSync(path.join(ROOT, 'catalog.json'), JSON.stringify(merged, null, 2));
  return { date, status: 'published', counts: v.counts, warnings: v.warnings, catalog: merged };
}
async function main() {
  const dates = process.argv[2] ? [process.argv[2]] : [etDate(0), etDate(-1)];
  let catalog = { days: [] };
  const catPath = path.join(ROOT, 'catalog.json');
  if (fs.existsSync(catPath)) catalog = JSON.parse(fs.readFileSync(catPath, 'utf8'));
  let hold = false;
  for (const date of dates) {
    const r = await runDate(date, catalog);
    if (r.catalog) catalog = r.catalog;
    console.log(JSON.stringify(r));
    if (r.status === 'hold') hold = true;
  }
  if (hold) { console.error('HOLD: a show needs attention — nothing invalid was published.'); process.exit(2); }
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { runDate, etDate };
