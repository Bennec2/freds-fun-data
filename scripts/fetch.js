// Fred's Fun automated fetcher: entries/results/captions for one show date.
//
// Sources (facts from public pages, one polite pass per show):
//   - Horse Racing Nation entries-results (primary): entries, morning line,
//     finish order 1-4, also-rans, Win/Place/Show + Exacta/Trifecta payouts.
//   - heelsdownmag racecard (cross-check): post times ET, distance/surface,
//     scratches (blank program #), full finish order. Any material mismatch
//     between the two sources is an ERROR -> the day holds, nothing publishes.
//   - YouTube watch page caption track (English auto-captions): horse-name
//     mention clusters -> seek/reveal timestamps + confidence, and track
//     derivation (which tracks the broadcast actually showed).
//
// Tracks are NEVER assumed: candidate tracks with a card that day are probed,
// and a track is included only if the captions prove the broadcast showed it
// (track-name mentions + per-race name clusters). Races of an included track
// are included when clustered, or when their post time falls between the
// track's first and last clustered race (weak-caption race joined late).
// Partial cards (Dec 24 style) fall out of that rule naturally.
//
// Output: the same trio manual prep produced
//   { initial, post, index }  (see pipeline.js validateDay)
// Any error throws FetchHold with reasons; daily.js holds + alerts.
'use strict';

// Honest UA: heelsdown/Equibase 403 browser-impersonation UAs from some IPs
// (verified 2026-12-30) but serve this one. YouTube watch page needs a
// browser UA to expose captionTracks, so it is used only there.
const UA = 'freds-fun-data/1.0 (fantasy-points game; github.com/Bennec2/freds-fun-data)';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

class FetchHold extends Error {
  constructor(reasons) {
    super('fetch hold: ' + [].concat(reasons).join('; '));
    this.reasons = [].concat(reasons);
  }
}

// Candidate universe: tracks America's Day at the Races has showcased or
// plausibly could. Inclusion is decided by caption evidence, not this list.
const CANDIDATE_TRACKS = [
  { track: 'Belmont Park', equibase: 'BEL', hrn: 'belmont-park', heels: 'belmont-park' },
  { track: 'Gulfstream Park', equibase: 'GP', hrn: 'gulfstream-park', heels: 'gulfstream-park' },
  { track: 'Oaklawn Park', equibase: 'OP', hrn: 'oaklawn-park', heels: 'oaklawn-park' },
  { track: 'Tampa Bay Downs', equibase: 'TAM', hrn: 'tampa-bay-downs', heels: 'tampa-bay-downs' },
  { track: 'Santa Anita', equibase: 'SA', hrn: 'santa-anita-park', heels: 'santa-anita' },
  { track: 'Aqueduct', equibase: 'AQU', hrn: 'aqueduct', heels: 'aqueduct' },
  { track: 'Fair Grounds', equibase: 'FG', hrn: 'fair-grounds', heels: 'fair-grounds' },
  { track: 'Turfway Park', equibase: 'TP', hrn: 'turfway-park', heels: 'turfway-park' },
  { track: 'Laurel Park', equibase: 'LRL', hrn: 'laurel-park', heels: 'laurel-park' },
];

// ---------- small helpers ----------
function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ').replace(/&middot;/gi, '·').replace(/&rsaquo;/gi, '›')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
function stripTags(html) {
  return decodeEntities(String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .split('\n').map(l => l.trim()).filter(Boolean).join('\n');
}
// HTML -> lines; table rows become "cell | cell | cell", <br> inside a cell
// becomes " / ". Headings and paragraphs become their own lines.
function htmlToLines(html) {
  let h = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  h = h.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => {
    const cells = [];
    const cellRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let m;
    while ((m = cellRe.exec(row))) {
      // Program-number images carry the number in alt / filename (1_pp, 1a_pp).
      let cell = m[1].replace(/<img[^>]*>/gi, img => {
        const alt = (img.match(/alt="([^"]*)"/i) || [])[1];
        if (alt && /\d/.test(alt)) return ' ' + alt + ' ';
        const src = (img.match(/src="([^"]*)"/i) || [])[1] || '';
        const f = src.match(/\/(\d+[a-z]?)_pp/i) || src.match(/lanes\/(\d+[a-z]?)/i);
        return f ? ' ' + f[1].toUpperCase() + ' ' : ' ';
      });
      cell = decodeEntities(cell.replace(/<br\s*\/?>/gi, ' / ').replace(/<\/(p|h[1-6]|div|li)>/gi, ' / ').replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ').trim();
      cells.push(cell);
    }
    return '\n| ' + cells.join(' | ') + ' |\n';
  });
  h = h.replace(/<\/(h[1-6]|p|div|li|section|article)>/gi, '\n')
       .replace(/<br\s*\/?>/gi, '\n')
       .replace(/<[^>]+>/g, ' ');
  return decodeEntities(h).split('\n')
    .map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function normName(s) {
  return String(s || '').replace(/\s*\([A-Z]{2,3}\)\s*$/, '').replace(/^DQ-\s*/i, '')
    .replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
}
function nameKey(s) { return normName(s).toLowerCase(); }
function money(s) {
  if (s == null) return null;
  const m = String(s).replace(/,/g, '').match(/\$?\s*([\d]+\.?\d*)/);
  if (!m || /^-+$/.test(String(s).trim())) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}
function postValue(s) {
  const m = String(s || '').trim().match(/^(\d+)([A-Za-z])?$/);
  if (!m) return null;
  return m[2] ? m[1] + m[2].toUpperCase() : parseInt(m[1], 10);
}
function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
function postMinutes(postTimeET) {
  const m = String(postTimeET || '').match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = +m[1] % 12;
  if (/pm/i.test(m[3])) h += 12;
  return h * 60 + +m[2];
}

// ---------- HRN parser ----------
// Input: page HTML. Output races in card order:
// {race, distance, surface, conditions, entries:[{post,name,trainer,jockey,
//  morningLine,alsoEligible}], finish:[{post,name,win,place,show}] (top 4),
//  alsoRanNames:[...], pools:[{pool,combination,payout,base}]}
function parseHrn(html, track, date) {
  const lines = htmlToLines(html);
  const title = lines.find(l => /Entries & Results/i.test(l)) || '';
  if (!new RegExp(track.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(title) &&
      !/Entries/i.test(title)) {
    throw new FetchHold(`HRN ${track} ${date}: page title not recognised ("${title.slice(0, 80)}") — layout change or no card`);
  }
  const races = [];
  let cur = null, mode = null;
  const newRace = () => {
    cur = { race: races.length + 1, distance: null, surface: null, conditions: [],
      entries: [], finish: [], alsoRanNames: [], pools: [] };
    races.push(cur); mode = null;
  };
  for (const line of lines) {
    if ((/Program Number/i.test(line) && /Morning Line/i.test(line)) || (/Horse \(last\)/i.test(line) && /\bML\b/.test(line))) {
      if (!cur || cur.entries.length) newRace();
      mode = 'entries'; continue;
    }
    if (/Runner \(Speed\)/i.test(line) && /Win/i.test(line)) { mode = 'finish'; continue; }
    if (/^\|\s*Pool\s*\|/i.test(line)) { mode = 'pools'; continue; }
    const also = line.match(/^Also rans?:\s*(.+)$/i);
    if (also && cur) {
      cur.alsoRanNames = also[1].split(',').map(s => normName(s)).filter(Boolean);
      mode = null; continue;
    }
    if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      // HRN thead has no <tr>, so entries rows self-identify: 6 cells,
      // odds in last cell, "Horse (speed) / Sire" in cell 3.
      const looksEntry = cells.length >= 6 && /\d+\/\d+/.test(cells[cells.length - 1]) &&
        /\//.test(cells[2] || '') && postValue(cells[0]) != null &&
        !/^(Exacta|Trifecta|Pool|Runner)/i.test(cells[0]);
      if (looksEntry && mode !== 'entries') {
        if (!cur || cur.entries.length) newRace();
        mode = 'entries';
      }
      if (!cur) continue;
      if (mode === 'entries' && cells.length >= 5) {
        const post = postValue(cells[0]) != null ? postValue(cells[0]) : postValue(cells[1]);
        const horseCell = cells[2] || '';
        const name = normName(horseCell.split('/')[0].replace(/\(-?\d+\)\s*$/, ''));
        const tj = (cells[3] || '').split('/').map(s => s.trim());
        const mlCell = cells[cells.length - 1] || '';
        const ml = (mlCell.match(/(\d+\/\d+|\d+-\d+|even)/i) || [])[1];
        if (post == null || !name) continue;
        cur.entries.push({ post, name,
          trainer: tj[0] || null, jockey: tj[1] || null,
          morningLine: ml ? ml.replace('-', '/') : null,
          alsoEligible: /also-eligible/i.test(line) || /\bAE\b/.test(mlCell) });
      } else if (mode === 'finish' && cells.length >= 5) {
        const name = normName((cells[0] || '').replace(/\(-?\d+\)\s*$/, ''));
        const post = postValue(cells[1]);
        if (post == null || !name) continue;
        cur.finish.push({ post, name,
          win: money(cells[2]), place: money(cells[3]), show: money(cells[4]) });
      } else if (mode === 'pools' && cells.length >= 3) {
        const pool = cells[0];
        if (/^(Exacta|Trifecta)$/i.test(pool)) {
          cur.pools.push({ pool: pool.toLowerCase(), combination: cells[1].replace(/\s+/g, ''),
            payout: money(cells[2]), base: 2 });
        }
      }
      continue;
    }
    // Race header lines precede each entries table: "1 1/16M," / "All Weather
    // Track," / conditions / "Purse: ..." / wager menu. Collect into pending.
    if (/^Purse:/i.test(line) || /Exacta \(\$/.test(line) || /Fillies|Year Olds|Open \|/i.test(line)) {
      if (!cur || cur.entries.length) { /* header for next race */ }
      (cur && !cur.entries.length ? cur : (pendingRace(races), races[races.length - 1])).conditions.push(line);
      continue;
    }
    const dist = line.match(/^([\d\s\/]+(?:M|F|furlongs?|miles?)),?$/i);
    if (dist && /[\d]/.test(dist[1])) {
      const r = (cur && !cur.entries.length) ? cur : pendingRace(races);
      r.distance = dist[1].trim(); continue;
    }
    if (/^(All Weather Track|Turf|Dirt|Synthetic|Tapeta),?$/i.test(line)) {
      const r = (cur && !cur.entries.length) ? cur : pendingRace(races);
      r.surface = line.replace(/,$/, ''); continue;
    }
  }
  function pendingRace(list) {
    const last = list[list.length - 1];
    if (last && !last.entries.length && !last.finish.length) return last;
    const r = { race: list.length + 1, distance: null, surface: null, conditions: [],
      entries: [], finish: [], alsoRanNames: [], pools: [] };
    list.push(r); cur = r; return r;
  }
  const real = races.filter(r => r.entries.length);
  for (const r of real) { // HRN occasionally repeats a row verbatim
    const seen = new Set();
    r.entries = r.entries.filter(e => {
      const k = String(e.post) + '|' + nameKey(e.name);
      if (seen.has(k)) return false; seen.add(k); return true;
    });
  }
  real.forEach((r, i) => { r.race = i + 1; });
  if (!real.length) throw new FetchHold(`HRN ${track} ${date}: no races parsed — layout change or no card`);
  return real;
}

// ---------- heelsdown parser ----------
// Output races: {race, postTimeET, distance, surface, result:[{pos,post,name}],
//  scratchedNames:[...], cardPosts:Map nameKey->post|null}
function parseHeels(html, track, date) {
  const lines = htmlToLines(html);
  const races = [];
  let cur = null, mode = null;
  for (const line of lines) {
    const head = line.match(/^(\d{1,2}):(\d{2})\s+(.+)$/);
    if (head && !line.startsWith('|') && +head[1] >= 9 && +head[1] <= 23) {
      let h = +head[1];
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      cur = { race: races.length + 1, postTimeET: `${h12}:${head[2]} ${ampm}`,
        distance: null, surface: null, result: [], scratchedNames: [], card: [] };
      races.push(cur); mode = null; continue;
    }
    if (!cur) continue;
    const meta = line.match(/^(.+?)\s*·\s*([^·]+?)\s*·\s*\d+ runners/i);
    if (meta && !cur.distance) {
      cur.distance = meta[1].trim().replace(/Miles/i, 'miles').replace(/Furlongs/i, 'furlongs');
      cur.surface = meta[2].trim(); continue;
    }
    if (/^Result$/i.test(line)) { mode = 'result'; continue; }
    if (/^Racecard$/i.test(line)) { mode = 'card'; continue; }
    if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map(c => c.trim());
      // Card-only pages (results not yet posted on heelsdown, seen
      // 2026-12-31) omit the Result/Racecard headings entirely; the table
      // header row itself identifies the table. Without this the whole
      // card parsed as zero races and the day held.
      if (/^pos$/i.test(cells[0] || '') && /horse/i.test(cells[2] || '')) { mode = 'result'; continue; }
      if (/^#$/.test(cells[0] || '') && /^horse$/i.test(cells[1] || '')) { mode = 'card'; continue; }
      if (mode === 'result' && cells.length >= 3 && /^\d+$/.test(cells[0])) {
        const post = postValue(cells[1]);
        if (post != null) cur.result.push({ pos: +cells[0], post, name: normName(cells[2]) });
      } else if (mode === 'card' && cells.length >= 4 && !/^#$/.test(cells[0])) {
        const post = postValue(cells[0]);
        const name = normName(cells[1]);
        if (!name) continue;
        cur.card.push({ post, name });
        if (post == null) cur.scratchedNames.push(name);
      }
    }
  }
  const real = races.filter(r => r.card.length || r.result.length);
  real.forEach((r, i) => { r.race = i + 1; });
  if (!real.length) throw new FetchHold(`heelsdown ${track} ${date}: no races parsed — layout change or no card`);
  return real;
}

// ---------- captions ----------
function extractCaptionTracks(watchHtml) {
  const i = watchHtml.indexOf('"captionTracks":');
  if (i < 0) return { tracks: [], durationSeconds: null };
  let j = watchHtml.indexOf('[', i), depth = 0, inStr = false, esc = false;
  for (let k = j; k < watchHtml.length; k++) {
    const c = watchHtml[k];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') inStr = !inStr;
    if (inStr) continue;
    if (c === '[') depth++;
    if (c === ']' && --depth === 0) {
      let tracks = [];
      try { tracks = JSON.parse(watchHtml.slice(j, k + 1)); } catch (e) { tracks = []; }
      const dur = watchHtml.match(/"lengthSeconds":"(\d+)"/);
      return { tracks, durationSeconds: dur ? +dur[1] : null };
    }
  }
  return { tracks: [], durationSeconds: null };
}
function parseJson3Captions(json) {
  const events = (json && json.events) || [];
  const out = [];
  for (const e of events) {
    if (!e.segs) continue;
    const text = e.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
    if (text) out.push({ start: (e.tStartMs || 0) / 1000, text });
  }
  return out;
}

// Mention clusters: for each race, distinct entered-horse names mentioned in
// captions, and the densest window of mentions.
function captionMentions(captions, names) {
  const norm = s => ' ' + s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  const capNorm = captions.map(c => ({ start: c.start, text: norm(c.text) }));
  const byFirst = new Map();
  capNorm.forEach((c, i) => {
    for (const w of new Set(c.text.trim().split(' '))) {
      if (!byFirst.has(w)) byFirst.set(w, []);
      byFirst.get(w).push(i);
    }
  });
  const mentions = new Map();
  for (const name of names) {
    const needle = norm(normName(name));
    if (needle.trim().length < 4) continue;
    const first = needle.trim().split(' ')[0];
    const hits = [];
    for (const i of byFirst.get(first) || []) {
      if (capNorm[i].text.includes(needle)) hits.push(capNorm[i].start);
    }
    if (hits.length) mentions.set(nameKey(name), hits);
  }
  return mentions;
}
function densestWindow(mentionStarts, windowSec) {
  // mentionStarts: [{t, key}] -> {start, end, distinct, count} densest window
  if (!mentionStarts.length) return null;
  const pts = mentionStarts.slice().sort((a, b) => a.t - b.t);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const keys = new Set(); let j = i;
    while (j < pts.length && pts[j].t <= pts[i].t + windowSec) { keys.add(pts[j].key); j++; }
    const cand = { start: pts[i].t, end: pts[j - 1].t, distinct: keys.size, count: j - i };
    if (!best || cand.distinct > best.distinct ||
        (cand.distinct === best.distinct && cand.count > best.count)) best = cand;
  }
  return best;
}
function raceCluster(captions, horseNames) {
  const mentions = captionMentions(captions, horseNames);
  const pts = [];
  for (const [key, starts] of mentions) for (const t of starts) pts.push({ t, key });
  const win = densestWindow(pts, 240);
  return { distinctNames: mentions.size, window: win };
}
function trackMentionCount(captions, track) {
  // Auto-captions garble track names ("Gulf Stream", "Oak Lawn"), so compare
  // with spaces removed on both sides.
  const needle = track.replace(/ Park| Downs/g, '').toLowerCase().replace(/\s+/g, '');
  let n = 0;
  for (const c of captions) {
    if (c.text.toLowerCase().replace(/[^a-z]/g, '').includes(needle)) n++;
  }
  return n;
}

// ---------- assemble one track ----------
function assembleTrack(track, date, hrnRaces, heelsRaces, errors) {
  if (hrnRaces.length !== heelsRaces.length) {
    errors.push(`${track}: HRN ${hrnRaces.length} races vs heelsdown ${heelsRaces.length} races`);
  }
  const races = [];
  const n = Math.min(hrnRaces.length, heelsRaces.length);
  for (let i = 0; i < n; i++) {
    const h = hrnRaces[i], hd = heelsRaces[i], raceNo = i + 1;
    const byName = new Map(h.entries.map(e => [nameKey(e.name), e]));
    // Finish: HRN top-4 + also-rans; heelsdown full order cross-check.
    if (h.finish.length < 3) errors.push(`${track} R${raceNo}: HRN finish rows ${h.finish.length} (<3) — results not posted?`);
    const finishPosts = h.finish.map(f => String(f.post));
    const alsoPosts = [];
    for (const nm of h.alsoRanNames) {
      const e = byName.get(nameKey(nm));
      if (!e) { errors.push(`${track} R${raceNo}: also-ran not in entries (name withheld)`); continue; }
      alsoPosts.push(String(e.post));
    }
    const accounted = new Set([...finishPosts, ...alsoPosts].map(p => p.replace(/A$/, '')));
    const scratched = h.entries.filter(e => !accounted.has(String(e.post).replace(/A$/, '')) ||
      (String(e.post).endsWith('A') && !finishPosts.concat(alsoPosts).includes(String(e.post)) &&
       !h.entries.some(x => String(x.post) === String(e.post).replace(/A$/, '') &&
         accounted.has(String(x.post)))));
    // Coupled partner scratched while interest ran: partner not in finish list.
    const ranPosts = new Set([...finishPosts, ...alsoPosts]);
    for (const e of h.entries) {
      e.scratched = !ranPosts.has(String(e.post)) &&
        !(accounted.has(String(e.post).replace(/A$/, '')) && !String(e.post).endsWith('A'));
    }
    // Cross-check scratches vs heelsdown blank-# rows — only once heelsdown
    // has posted the result: on a card-only page scratched horses still
    // carry their program number, so blank-# is not yet meaningful
    // (2026-12-31). Equibase fallback sets scratchedNames null likewise.
    const ourScr = new Set(h.entries.filter(e => e.scratched && !String(e.post).endsWith('A')).map(e => nameKey(e.name)));
    const hdScr = (hd.scratchedNames && hd.result && hd.result.length)
      ? new Set(hd.scratchedNames.map(nameKey)) : null;
    if (hdScr && (ourScr.size !== hdScr.size || [...ourScr].some(k => !hdScr.has(k)))) {
      errors.push(`${track} R${raceNo}: scratch mismatch HRN-derived ${ourScr.size} vs heelsdown ${hdScr.size}`);
    }
    // Cross-check finish order vs heelsdown.
    const hdOrder = hd.result.map(r => String(r.post));
    const ourOrder = [...finishPosts, ...alsoPosts];
    if (hdOrder.length && (hdOrder.length !== ourOrder.length ||
        hdOrder[0].replace(/A$/, '') !== (ourOrder[0] || '').replace(/A$/, '') ||
        hdOrder.some(p => !ourOrder.map(x => x.replace(/A$/, '')).includes(p.replace(/A$/, ''))))) {
      errors.push(`${track} R${raceNo}: finish order mismatch HRN vs heelsdown (${ourOrder.length} vs ${hdOrder.length} runners)`);
    } else if (hdOrder.length && hdOrder.some((p, k) => p.replace(/A$/, '') !== ourOrder[k].replace(/A$/, ''))) {
      // Same runners + winner, different minor order: DQ / dead-heat listing
      // difference. HRN official order + payouts win; flag it, don't hold.
      h.orderNote = 'Finish minor-order differs HRN vs heelsdown (DQ/dead-heat listing); HRN official order used.';
    }
    if (!hd.postTimeET) errors.push(`${track} R${raceNo}: no post time from heelsdown`);
    // Pools / dead heat.
    const exRows = h.pools.filter(p => p.pool === 'exacta');
    const triRows = h.pools.filter(p => p.pool === 'trifecta');
    const deadHeat = exRows.length > 1 || triRows.length > 1;
    const pickPool = (rows, wantPosts) => {
      if (!rows.length) return { primary: null, alternates: [] };
      const want = wantPosts.join('-');
      const primary = rows.find(r => r.combination === want) || rows[0];
      return { primary: { combination: primary.combination,
          posts: primary.combination.split('-').map(p => postValue(p)),
          payout: primary.payout, base: primary.base },
        alternates: rows.filter(r => r !== primary) };
    };
    for (const row of [...exRows, ...triRows]) {
      const combo = row.combination.split('-');
      const want = finishPosts.slice(0, combo.length);
      const alt = [finishPosts[0], finishPosts[2], finishPosts[1]].slice(0, combo.length);
      if (combo.join('-') !== want.join('-') && combo.join('-') !== alt.join('-')) {
        errors.push(`${track} R${raceNo}: ${row.pool} combination does not match finish order`);
      }
      if (row.payout == null) errors.push(`${track} R${raceNo}: ${row.pool} payout missing`);
    }
    const ex = pickPool(exRows, finishPosts.slice(0, 2));
    const tri = pickPool(triRows, finishPosts.slice(0, 3));
    const notes = [];
    if (deadHeat) {
      notes.push('Dead heat: dual Exacta/Trifecta payouts; primary fields follow finishOrder sequence, alternates preserved here.' +
        ex.alternates.map(r => ` Exacta ${r.combination} $${r.payout.toFixed(2)}`).join('') +
        tri.alternates.map(r => ` Trifecta ${r.combination} $${r.payout.toFixed(2)}`).join('') +
        ' (all $2 Payout column).');
    }
    races.push({
      race: raceNo, postTimeET: hd.postTimeET,
      surface: hd.surface || h.surface || null,
      distance: hd.distance || (h.distance
        ? h.distance.replace(/M$/i, ' miles').replace(/F$/i, ' furlongs').replace(/\s+/g, ' ')
        : null),
      horses: h.entries.map(e => ({ post: e.post, name: e.name, jockey: e.jockey,
        trainer: e.trainer, morningLine: e.morningLine, scratched: !!e.scratched })),
      finishOrder: h.finish.slice(0, 4).map((f, k) => ({ position: k + 1, post: f.post,
        name: normName(f.name), winPayout: f.win, placePayout: f.place, showPayout: f.show })),
      alsoRan: h.alsoRanNames.map((nm, k) => {
        const e = byName.get(nameKey(nm));
        return { position: h.finish.length + k + 1, post: e ? e.post : null, name: normName(nm) };
      }),
      payoutBase: 2, exacta: ex.primary, trifecta: tri.primary,
      deadHeat, notes: h.orderNote ? [...notes, h.orderNote] : notes,
      scratchedList: h.entries.filter(e => e.scratched).map(e => ({ post: e.post, name: e.name })),
    });
  }
  return races;
}


// ---------- Equibase parser (cross-check fallback) ----------
// Entries page: "Race N POST Time - H:MM AM ET" + P#/PP/Horse/.../M/L table.
// Gives post times ET + entries/ML cross-check when heelsdown is unavailable.
// Scratches/finish order are not on this page; those checks are skipped and
// the fallback is flagged in warnings (HRN internal consistency still gates).
function parseEquibase(html, track, date) {
  const lines = htmlToLines(html);
  const races = [];
  let cur = null;
  for (const line of lines) {
    const head = line.match(/Race (\d+)\s+POST Time - (\d{1,2}:\d{2}\s*[AP]M) ET/i);
    if (head) {
      cur = { race: +head[1], postTimeET: head[2].replace(/\s+/, ' ').toUpperCase(),
        distance: null, surface: null, result: [], scratchedNames: null, card: [] };
      races.push(cur); continue;
    }
    if (!cur || !line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (cells.length >= 6 && postValue(cells[0]) != null && /\d+\/\d+/.test(cells[cells.length - 2] || '')) {
      const name = normName(cells[2]);
      if (name) cur.card.push({ post: postValue(cells[0]), name,
        morningLine: (cells[cells.length - 2].match(/\d+\/\d+/) || [])[0] || null });
    }
  }
  const real = races.filter(r => r.card.length);
  if (!real.length) throw new FetchHold(`Equibase ${track} ${date}: no races parsed`);
  return real;
}
function equibaseUrl(cand, date) {
  const [y, m, d] = date.split('-');
  return `https://www.equibase.com/static/entry/${cand.equibase}${m}${d}${y.slice(2)}USA-EQB.html`;
}

// ---------- network ----------
async function fetchText(url, opts) {
  // Optional polite cache (proof runs / re-runs): FREDS_FUN_CACHE=/dir
  const cacheDir = process.env.FREDS_FUN_CACHE;
  let cacheFile = null;
  if (cacheDir) {
    const fs = require('fs'), path = require('path'), crypto = require('crypto');
    fs.mkdirSync(cacheDir, { recursive: true });
    cacheFile = path.join(cacheDir, crypto.createHash('sha256').update(url).digest('hex') + '.txt');
    if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, 'utf8');
  }
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(url, Object.assign({ headers: { 'user-agent': UA, 'accept-language': 'en-US' } }, opts || {}));
      if (!r.ok) { const e = new Error('HTTP ' + r.status + ' ' + url); e.status = r.status; throw e; }
      const text = await r.text();
      if (cacheFile) require('fs').writeFileSync(cacheFile, text);
      return text;
    } catch (e) {
      lastErr = e;
      if (e.status === 404) throw e;
      await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// Captions (Actions failure 2026-12-30, proof run #2): the old order scraped
// the watch page FIRST and threw "no caption track" before yt-dlp ever ran.
// From GitHub Actions' datacenter IPs the watch page is bot-walled (no
// captionTracks), while locally it loads — but direct timedtext returns an
// empty body without a proof-of-origin token, and innertube player /
// get_transcript return UNPLAYABLE / precondition-failed (all verified
// 2026-12-30). So: yt-dlp FIRST, across player clients, then watch+timedtext.
// Single non-default clients list subtitles but die on format selection
// (PO-token: no formats) BEFORE writing them — --ignore-no-formats-error is
// what lets android/ios/tv/web_embedded actually write the caption file
// (verified locally: tv/web_embedded/default 19,125 cues, android 4,840).
// No cookies/secrets. Every attempt's reason is kept for the hold message.
const YTDLP_CLIENTS = [null, 'tv', 'web_embedded', 'android', 'ios', 'android_vr'];
function ytDlpArgs(videoId, out, client) {
  const args = ['--skip-download', '--no-simulate', '--ignore-no-formats-error',
    '--write-auto-subs', '--write-subs', '--sub-langs', 'en.*',
    '--sub-format', 'json3', '--no-warnings', '--print', 'DUR:%(duration)s'];
  if (client) args.push('--extractor-args', 'youtube:player_client=' + client);
  args.push('-o', out, 'https://www.youtube.com/watch?v=' + videoId);
  return args;
}
function captionsViaYtDlp(videoId, runner) {
  const { execFileSync } = require('child_process');
  const fs = require('fs'), os = require('os'), path = require('path');
  const cmds = process.env.YT_DLP ? [[process.env.YT_DLP, []]]
    : [['yt-dlp', []], ['python3', ['-m', 'yt_dlp']]];
  const reasons = [];
  for (const client of YTDLP_CLIENTS) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freds-cap-'));
    const out = path.join(dir, 'cap.%(ext)s');
    for (const [cmd, pre] of cmds) {
      try {
        const stdout = runner
          ? runner(cmd, [...pre, ...ytDlpArgs(videoId, out, client)], dir)
          : execFileSync(cmd, [...pre, ...ytDlpArgs(videoId, out, client)],
              { timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
        const file = fs.readdirSync(dir).filter(f => f.endsWith('.json3'))
          .sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)[0];
        if (file) {
          const captions = parseJson3Captions(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
          if (captions.length >= 50) {
            const dur = String(stdout).match(/DUR:(\d+)/);
            return { captions, durationSeconds: dur ? +dur[1] : null,
              via: 'yt-dlp' + (client ? ':' + client : ':default') };
          }
          reasons.push(`${client || 'default'}: only ${captions.length} cues`);
        } else reasons.push(`${client || 'default'}: no caption file`);
        break; // command ran; other command would repeat the same client
      } catch (e) {
        const tail = String((e.stderr || e.message || '')).replace(/\s+/g, ' ').trim().slice(-160);
        reasons.push(`${client || 'default'}: ${tail || 'failed'}`);
        if (e.code !== 'ENOENT') break; // only fall through if binary missing
      }
    }
  }
  const err = new Error('yt-dlp all clients failed [' + reasons.join(' | ') + ']');
  err.reasons = reasons;
  throw err;
}

async function fetchCaptions(videoId, fetchFn, runner) {
  const get = fetchFn || fetchText;
  const reasons = [];
  if (!fetchFn || runner) { // live: yt-dlp first — watch page is bot-walled in Actions
    try {
      const r = captionsViaYtDlp(videoId, runner);
      if (r.durationSeconds) return { ...r, language: 'en', kind: 'asr' };
      reasons.push('yt-dlp captions ok but duration unknown');
      var ytCaptions = r;
    } catch (e) { reasons.push(e.message); }
  }
  // Watch page + timedtext (fixture path, and live fallback for duration).
  let watch = '';
  try {
    watch = await get('https://www.youtube.com/watch?v=' + videoId,
      { headers: { 'user-agent': BROWSER_UA, 'accept-language': 'en-US' } });
  } catch (e) { reasons.push('watch fetch: ' + e.message); }
  const { tracks, durationSeconds } = extractCaptionTracks(watch || '');
  if (typeof ytCaptions !== 'undefined' && ytCaptions) {
    if (durationSeconds) return { ...ytCaptions, durationSeconds, language: 'en', kind: 'asr' };
    reasons.push('watch page gave no duration either');
  }
  const en = tracks.find(t => /^en/i.test(t.languageCode || '')) || tracks[0];
  if (!en || !en.baseUrl) {
    reasons.push(/not a bot|Sign in to confirm/i.test(watch || '')
      ? 'watch page bot wall (sign-in to confirm)'
      : 'watch page has no captionTracks');
    throw new FetchHold('captions unavailable for ' + videoId + ' [' +
      reasons.join(' | ').slice(0, 600) + '] — hold for manual timestamps');
  }
  let captions = null;
  try {
    const url = en.baseUrl.replace(/\\u0026/g, '&') + (en.baseUrl.includes('fmt=') ? '' : '&fmt=json3');
    captions = parseJson3Captions(JSON.parse(await get(url)));
    if (captions.length < 50) captions = null;
  } catch (e) { captions = null; }
  if (!captions) {
    throw new FetchHold('captions unavailable for ' + videoId +
      ' [timedtext empty (PO token)' + (reasons.length ? ' | ' + reasons.join(' | ') : '') +
      '] — hold for manual timestamps');
  }
  return { captions, durationSeconds, language: en.languageCode, kind: en.kind || 'manual', via: 'timedtext' };
}

// Track inclusion from caption evidence. Strong clusters (>=4 distinct
// entered names in one window) are primary; track-name mentions corroborate.
// Small-field tracks (Gulfstream 2026-12-31: 5-8 runners, 4 strong races,
// 2 garbled name mentions, but 8/10 races with >=3-name clusters in
// broadcast sequence) must not be excluded for field size alone: a majority
// of the card clustering at >=3 names is proof the track aired. A track
// that did not air shows ~0 clusters (Fair Grounds same day: 0).
function trackIncluded(p) {
  const moderate = p.clusters.filter(c => c.window && c.window.distinct >= 3).length;
  p.moderateRaces = moderate;
  if (p.strongRaces < 3) return false;
  return p.trackMentions >= 3 || p.strongRaces >= 6 ||
    moderate >= Math.max(4, Math.ceil(p.hrnRaces.length * 0.6));
}

// Main: fetchShow(date, videoId, title, opts{fetchText}) -> {initial, post, index, report}
async function fetchShow(date, videoId, title, opts) {
  opts = opts || {};
  const get = opts.fetchText || fetchText;
  const errors = [], warnings = [];
  const { captions, durationSeconds } = await fetchCaptions(videoId, opts.fetchText);
  if (!durationSeconds) errors.push('video duration unknown');

  // Probe candidate tracks on HRN; a 404 / no-card page = not racing.
  // heelsdown is fetched later, only for caption-proved tracks (polite).
  const probed = [];
  for (const cand of CANDIDATE_TRACKS) {
    let hrnHtml;
    try {
      hrnHtml = await get(`https://entries.horseracingnation.com/entries-results/${cand.hrn}/${date}`);
    } catch (e) { continue; }
    let hrnRaces;
    try { hrnRaces = parseHrn(hrnHtml, cand.track, date); }
    catch (e) { continue; } // no card that day
    probed.push({ cand, hrnRaces, noResults: !hrnRaces.some(r => r.finish.length >= 3) });
  }
  if (!probed.length) throw new FetchHold(`no candidate track cards found for ${date}`);

  // Caption evidence per race, then track inclusion.
  for (const p of probed) {
    p.trackMentions = trackMentionCount(captions, p.cand.track);
    p.clusters = p.hrnRaces.map(r => raceCluster(captions,
      r.entries.filter(e => true).map(e => e.name)));
    p.strongRaces = p.clusters.filter(c => c.window && c.window.distinct >= 4).length;
  }
  const included = probed.filter(trackIncluded);
  const report = { date, videoId, durationSeconds,
    probed: probed.map(p => ({ track: p.cand.track, races: p.hrnRaces.length,
      strongRaces: p.strongRaces, moderateRaces: p.moderateRaces,
      trackMentions: p.trackMentions, included: included.includes(p) })) };
  if (!included.length) {
    throw new FetchHold('no track proved by captions for ' + date + ': ' +
      report.probed.map(p => `${p.track} strong=${p.strongRaces} mentions=${p.trackMentions}`).join(', '));
  }
  for (const p of included) {
    if (p.noResults) { errors.push(`${p.cand.track}: results not posted yet`); continue; }
    try {
      const heelsHtml = await get(`https://heelsdownmag.com/racing/${date}/${p.cand.heels}/`);
      p.heelsRaces = parseHeels(heelsHtml, p.cand.track, date);
      if (p.heelsRaces.some(r => r.result.length)) {
        p.crossCheck = 'heelsdown';
      } else {
        // Card-only heelsdown page: entries/post-time cross-check only,
        // scratch/finish cross-check skipped — same level as the Equibase
        // fallback below, and flagged, never silent.
        p.crossCheck = 'heelsdown-card-only';
        warnings.push(`${p.cand.track}: heelsdown results not posted yet (card only); entries/post-time cross-check used, scratch/finish cross-check skipped`);
        p.heelsRaces.forEach((hd, i) => {
          const hrn = p.hrnRaces[i];
          if (!hrn) return;
          const hdKeys = new Set(hd.card.map(c => String(c.post) + '|' + nameKey(c.name)));
          const hrnKeys = new Set(hrn.entries.map(e => String(e.post) + '|' + nameKey(e.name)));
          if (hdKeys.size !== hrnKeys.size || [...hdKeys].some(k => !hrnKeys.has(k))) {
            errors.push(`${p.cand.track} R${i + 1}: entry posts/names mismatch HRN ${hrnKeys.size} vs heelsdown card ${hdKeys.size}`);
          }
        });
      }
    } catch (heelsErr) {
      try {
        const eqHtml = await get(equibaseUrl(p.cand, date));
        p.heelsRaces = parseEquibase(eqHtml, p.cand.track, date);
        p.crossCheck = 'equibase-fallback';
        warnings.push(`${p.cand.track}: heelsdown unavailable (${String(heelsErr.message).slice(0, 60)}); Equibase entries/post-time cross-check used, scratch/finish cross-check skipped`);
        // Entries cross-check HRN vs Equibase (posts + names).
        p.heelsRaces.forEach((eq, i) => {
          const hrn = p.hrnRaces[i];
          if (!hrn) return;
          const eqPosts = new Set(eq.card.map(c => String(c.post)));
          const hrnPosts = new Set(hrn.entries.map(e => String(e.post)));
          if (eqPosts.size !== hrnPosts.size || [...eqPosts].some(x => !hrnPosts.has(x))) {
            errors.push(`${p.cand.track} R${i + 1}: entry posts mismatch HRN ${hrnPosts.size} vs Equibase ${eqPosts.size}`);
          }
        });
      } catch (eqErr) {
        errors.push(`${p.cand.track}: cross-check unavailable (heelsdown: ${String(heelsErr.message).slice(0, 60)}; equibase: ${String(eqErr.message).slice(0, 60)})`);
      }
    }
  }
  if (errors.length) throw new FetchHold(errors);

  // Assemble + decide included races per track.
  const showRaces = []; // {track, raceData, cluster}
  for (const p of included) {
    const assembled = assembleTrack(p.cand.track, date, p.hrnRaces, p.heelsRaces, errors);
    // Broadcast window from >=3-name clusters (small fields rarely reach 4).
    const strongIdx = assembled.map((r, i) => p.clusters[i].window && p.clusters[i].window.distinct >= 3 ? i : -1)
      .filter(i => i >= 0);
    const first = Math.min(...strongIdx), last = Math.max(...strongIdx);
    assembled.forEach((r, i) => {
      if (i >= first && i <= last) {
        showRaces.push({ track: p.cand.track, data: r, cluster: p.clusters[i] });
      } else {
        warnings.push(`${p.cand.track} R${r.race} outside broadcast window — excluded (partial card)`);
      }
    });
  }
  if (errors.length) throw new FetchHold(errors);

  // Broadcast order by post time; seek/reveal from clusters, interpolated
  // (low confidence) where the caption cluster is weak.
  showRaces.sort((a, b) => (postMinutes(a.data.postTimeET) || 0) - (postMinutes(b.data.postTimeET) || 0));
  let prevSeek = -120;
  for (const sr of showRaces) {
    const w = sr.cluster.window;
    if (w && w.distinct >= 3) {
      sr.callStart = w.start; sr.callEnd = w.end;
      sr.seek = Math.max(prevSeek + 60, Math.round(w.start - 240));
      sr.reveal = Math.round(w.end + 120);
      sr.confidence = w.distinct >= 7 ? 'high' : (w.distinct >= 4 ? 'medium' : 'low');
      sr.basis = 'caption';
    } else {
      sr.seek = null; sr.reveal = null; sr.confidence = 'low'; sr.basis = 'anchor-estimate';
    }
    if (sr.seek != null) prevSeek = sr.seek;
  }
  // Interpolate weak races between neighbours by post-time fraction.
  for (let i = 0; i < showRaces.length; i++) {
    const sr = showRaces[i];
    if (sr.seek != null) continue;
    const before = [...showRaces.slice(0, i)].reverse().find(x => x.seek != null);
    const after = showRaces.slice(i + 1).find(x => x.seek != null);
    const t = postMinutes(sr.data.postTimeET) || 0;
    if (before && after) {
      const tb = postMinutes(before.data.postTimeET) || 0, ta = postMinutes(after.data.postTimeET) || 0;
      const frac = ta > tb ? (t - tb) / (ta - tb) : 0.5;
      sr.seek = Math.round(before.seek + frac * (after.seek - before.seek));
    } else if (before) sr.seek = before.seek + 900;
    else if (after) sr.seek = Math.max(0, after.seek - 900);
    else throw new FetchHold('no caption clusters at all — cannot build timestamp index');
    sr.reveal = sr.seek + 600;
    warnings.push(`${sr.track} R${sr.data.race} weak caption cluster — seek estimated from post time (low confidence)`);
  }
  // Enforce strictly increasing seeks, reveal > seek, within duration.
  let prev = -1;
  for (const sr of showRaces) {
    if (sr.seek <= prev) sr.seek = prev + 60;
    prev = sr.seek;
    if (sr.reveal <= sr.seek) sr.reveal = sr.seek + 300;
    if (durationSeconds && sr.reveal > durationSeconds) sr.reveal = durationSeconds;
    if (durationSeconds && sr.seek >= durationSeconds) {
      throw new FetchHold(`${sr.track} R${sr.data.race} seek beyond video duration`);
    }
  }

  const initial = { show: title, date, tracks: [] };
  for (const p of included) {
    const races = showRaces.filter(s => s.track === p.cand.track).map(s => ({
      race: s.data.race, postTimeET: s.data.postTimeET, surface: s.data.surface,
      distance: s.data.distance, horses: s.data.horses }));
    if (races.length) initial.tracks.push({ track: p.cand.track, races });
  }
  const post = { show: title, date, videoId, durationSeconds,
    sources: Object.fromEntries(included.map(p => [p.cand.track,
      `https://entries.horseracingnation.com/entries-results/${p.cand.hrn}/${date}`])),
    payoutNote: 'HRN pool tables are headed "$2 Payout": Exacta/Trifecta base 2; Win/Place/Show standard $2 base.',
    revealNote: 'Reveal = caption race-call cluster end + ~2 min buffer (minute-precision estimate).',
    races: showRaces.map(s => ({ track: s.track, race: s.data.race,
      postTimeET: s.data.postTimeET, seekSeconds: s.seek,
      resultRevealSeconds: s.reveal, resultRevealTimestamp: fmtClock(s.reveal),
      revealConfidence: s.confidence, revealBasis: s.basis,
      revealNote: s.basis === 'caption'
        ? `Race call in captions ${fmtClock(s.callStart)}-${fmtClock(s.callEnd)}; reveal 2 min after cluster end. Estimate.`
        : 'Weak caption mentions; reveal estimated from post time. Estimate.',
      finishOrder: s.data.finishOrder, alsoRan: s.data.alsoRan,
      payoutBase: 2, exacta: s.data.exacta, trifecta: s.data.trifecta,
      deadHeat: s.data.deadHeat, notes: s.data.notes, scratched: s.data.scratchedList })) };
  const index = { videoId, title, durationSeconds,
    races: showRaces.map(s => ({ track: s.track, race: s.data.race,
      postTimeET: s.data.postTimeET, seekSeconds: s.seek, seekTimestamp: fmtClock(s.seek),
      basis: s.basis, confidence: s.confidence,
      note: s.basis === 'caption'
        ? `Dense name mentions; race call ${fmtClock(s.callStart)}-${fmtClock(s.callEnd)}. Seek a few minutes before the call.`
        : 'Weak isolated name mentions; seek estimated from post time/broadcast order.' })) };
  report.warnings = warnings;
  report.counts = { tracks: initial.tracks.length, races: showRaces.length,
    horses: showRaces.reduce((a, s) => a + s.data.horses.length, 0),
    scratched: showRaces.reduce((a, s) => a + s.data.scratchedList.length, 0),
    deadHeats: showRaces.filter(s => s.data.deadHeat).length,
    seekConfidence: { high: showRaces.filter(s => s.confidence === 'high').length,
      medium: showRaces.filter(s => s.confidence === 'medium').length,
      low: showRaces.filter(s => s.confidence === 'low').length } };
  return { initial, post, index, report };
}

if (require.main === module) {
  const [date, videoId, title] = process.argv.slice(2);
  if (!date || !videoId) { console.error('usage: node scripts/fetch.js YYYY-MM-DD VIDEOID [title]'); process.exit(1); }
  fetchShow(date, videoId, title || `America's Day at the Races - ${date}`)
    .then(({ report }) => console.log(JSON.stringify(report, null, 2)))
    .catch(e => { console.error(e.message); process.exit(2); });
}

module.exports = { fetchShow, fetchCaptions, captionsViaYtDlp, ytDlpArgs, YTDLP_CLIENTS, parseHrn, parseHeels, parseEquibase, equibaseUrl, htmlToLines,
  extractCaptionTracks, parseJson3Captions, raceCluster, densestWindow,
  assembleTrack, FetchHold, CANDIDATE_TRACKS, normName, postMinutes, trackIncluded };
