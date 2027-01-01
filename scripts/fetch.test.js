// Permanent tests for the automated fetcher. Run: node scripts/fetch.test.js
// Fixture HTML mirrors the live HRN/heelsdown shapes verified 2026-12-30
// (thead without <tr>, program-number images, blank-# scratches, pool table).
'use strict';
const assert = require('assert');
const F = require('./fetch');
const { validateDay } = require('./pipeline');
const { compareDay } = require('./compare');
let n = 0;
const t = (name, fn) => { let r; try { r = fn(); } catch(e) { e.message = name + ': ' + e.message; throw e; } if (r && r.then) return r.then(() => { n++; console.log('ok -', name); }, e => { e.message = name + ': ' + e.message; throw e; }); n++; console.log('ok -', name); };

function hrnRace({ entries, finish, also, pools }) {
  const entryRows = entries.map(e => `<tr><td><img src="/static/images/lanes/${String(e.post).toLowerCase()}_pp-x.png" alt="${e.post}"></td>` +
    `<td>${String(e.post).replace('A', '')}</td><td><h4><a>${e.name}</a> <span>(${e.speed == null ? 80 : e.speed})</span></h4><p>Sire</p></td>` +
    `<td><p>${e.trainer || 'Trainer One'}</p><p>${e.jockey || 'Jockey One'}</p></td><td></td>` +
    `<td><p>${e.ml || '5/1'}</p>${e.ae ? '<p>AE</p>' : ''}</td></tr>`).join('');
  const finishRows = finish.map(f => `<tr><td>${f.name} (80)</td><td><img alt="${f.post}"></td>` +
    `<td>${f.win == null ? '-' : '$' + f.win}</td><td>${f.place == null ? '-' : '$' + f.place}</td>` +
    `<td>${f.show == null ? '-' : '$' + f.show}</td></tr>`).join('');
  const poolRows = (pools || []).map(p =>
    `<tr><td>${p[0]}</td><td>${p[1]}</td><td>$${p[2]}</td><td>$1,000.00</td></tr>`).join('');
  return `<div>1M,</div><div>Dirt,</div><p>Purse: $50,000</p>` +
    `<table><thead><th><abbr title="Program Number">#</abbr></th><th>PP</th>` +
    `<th>Horse (last) / Sire</th><th>Trainer / Jockey</th><th></th>` +
    `<th><abbr title="Morning Line Odds">ML</abbr></th></thead>${entryRows}</table>` +
    `<table><tr><th>Runner (Speed)</th><th></th><th>Win</th><th>Place</th><th>Show</th></tr>${finishRows}</table>` +
    (also && also.length ? `<p>Also rans: ${also.join(', ')}</p>` : '') +
    `<table><tr><th>Pool</th><th>Finish</th><th>$2 Payout</th><th>Total Pool</th></tr>${poolRows}</table>`;
}
function hrnPage(track, racesHtml) {
  return `<html><body><h1>${track} Entries &amp; Results for Sunday, 12-27-2026</h1>${racesHtml.join('')}</body></html>`;
}
function heelsPage(races) {
  return '<html><body>' + races.map(r =>
    `<h2>${r.time} Claiming</h2><p>1 Miles · Dirt · ${r.result.length} runners · Purse $50,000</p>` +
    `<h3>Result</h3><table><tr><th>Pos</th><th>No.</th><th>Horse</th></tr>` +
    r.result.map((x, i) => `<tr><td>${i + 1}</td><td>${x[0]}</td><td>${x[1]}</td></tr>`).join('') +
    `</table><p><strong>Racecard</strong></p><table><tr><th>#</th><th>Horse</th><th>Jockey / trainer</th><th>Wgt (lb)</th><th>Morning line</th></tr>` +
    r.card.map(x => `<tr><td>${x[0] == null ? '' : x[0]}</td><td>${x[1]}</td><td>J OneT One</td><td>120</td><td>5-1</td></tr>`).join('') +
    `</table>`).join('') + '</body></html>';
}
const E = (post, name, extra) => Object.assign({ post, name }, extra || {});

(async () => {
  await t('HRN parse: entries, finish, also-rans, pools, AE flag, negative speed fig', () => {
    const html = hrnPage('Belmont Park', [hrnRace({
      entries: [E(1, 'Alpha'), E(2, 'Beta'), E(3, 'Gamma'), E(4, 'Delta', { ae: true, speed: -1 })],
      finish: [{ post: 2, name: 'Beta', win: 10.00, place: 5.00, show: 3.00 },
               { post: 1, name: 'Alpha', place: 4.00, show: 2.80 },
               { post: 3, name: 'Gamma', show: 2.60 },
               { post: 4, name: 'Delta' }],
      also: [], pools: [['Exacta', '2-1', '40.00'], ['Trifecta', '2-1-3', '120.00']],
    })]);
    const races = F.parseHrn(html, 'Belmont Park', '2026-12-27');
    assert.strictEqual(races.length, 1);
    assert.strictEqual(races[0].entries.length, 4);
    assert.strictEqual(races[0].entries[3].name, 'Delta');
    assert.strictEqual(races[0].entries[3].alsoEligible, true);
    assert.strictEqual(races[0].finish[0].win, 10);
    assert.strictEqual(races[0].pools.length, 2);
  });

  await t('HRN layout change refuses (no races parsed)', () => {
    assert.throws(() => F.parseHrn('<html><body><h1>Belmont Park Entries &amp; Results</h1><p>new layout</p></body></html>',
      'Belmont Park', '2026-12-27'), /no races parsed/);
  });

  await t('assemble: scratches derived + heels cross-check, dead heat dual pools', () => {
    const hrn = F.parseHrn(hrnPage('Belmont Park', [hrnRace({
      entries: [E(1, 'Alpha'), E(2, 'Beta'), E(3, 'Gamma'), E(4, 'Delta'), E(5, 'Echo')],
      finish: [{ post: 1, name: 'Alpha', win: 8.00, place: 4.00, show: 3.00 },
               { post: 2, name: 'Beta', place: 3.00, show: 2.60 },
               { post: 3, name: 'Gamma', place: 3.20, show: 2.80 },
               { post: 4, name: 'Delta' }],
      also: [], pools: [['Exacta', '1-2', '30.00'], ['Exacta', '1-3', '22.00'],
                        ['Trifecta', '1-2-3', '90.00'], ['Trifecta', '1-3-2', '80.00']],
    })]), 'Belmont Park', '2026-12-27');
    const heels = F.parseHeels(heelsPage([{ time: '13:00',
      result: [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma'], [4, 'Delta']],
      card: [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma'], [4, 'Delta'], [null, 'Echo']] }]),
      'Belmont Park', '2026-12-27');
    const errors = [];
    const races = F.assembleTrack('Belmont Park', '2026-12-27', hrn, heels, errors);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(races[0].deadHeat, true);
    assert.strictEqual(races[0].exacta.combination, '1-2');
    assert.ok(races[0].notes.join(' ').includes('1-3'));
    assert.strictEqual(races[0].horses.find(h => h.post === 5).scratched, true);
    assert.strictEqual(races[0].postTimeET, '1:00 PM');
  });

  await t('assemble: scratch mismatch holds (error, not silent)', () => {
    const hrn = F.parseHrn(hrnPage('Belmont Park', [hrnRace({
      entries: [E(1, 'Alpha'), E(2, 'Beta'), E(3, 'Gamma'), E(4, 'Delta')],
      finish: [{ post: 1, name: 'Alpha', win: 8, place: 4, show: 3 },
               { post: 2, name: 'Beta', place: 3, show: 2.6 },
               { post: 3, name: 'Gamma', show: 2.8 },
               { post: 4, name: 'Delta' }],
      also: [], pools: [['Exacta', '1-2', '30.00']],
    })]), 'Belmont Park', '2026-12-27');
    const heels = F.parseHeels(heelsPage([{ time: '13:00',
      result: [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma'], [4, 'Delta']],
      card: [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma'], [null, 'Delta']] }]),
      'Belmont Park', '2026-12-27');
    const errors = [];
    F.assembleTrack('Belmont Park', '2026-12-27', hrn, heels, errors);
    assert.ok(errors.some(e => /scratch mismatch/.test(e)), errors.join(';'));
  });

  await t('assemble: coupled 1/1A one interest, short field null trifecta/show', () => {
    const hrn = F.parseHrn(hrnPage('Oaklawn Park', [hrnRace({
      entries: [E(1, 'Alpha'), E('1A', 'Alpha Mate'), E(2, 'Beta'), E(3, 'Gamma'), E(4, 'Delta')],
      finish: [{ post: 1, name: 'Alpha', win: 6.00, place: 3.00 },
               { post: 2, name: 'Beta', place: 2.80 },
               { post: 3, name: 'Gamma' },
               { post: 4, name: 'Delta' }],
      also: [], pools: [['Exacta', '1-2', '18.00']],
    })]), 'Oaklawn Park', '2026-12-27');
    const heels = F.parseHeels(heelsPage([{ time: '14:00',
      result: [[1, 'Alpha'], [2, 'Beta'], [3, 'Gamma'], [4, 'Delta']],
      card: [[1, 'Alpha'], ['1A', 'Alpha Mate'], [2, 'Beta'], [3, 'Gamma'], [4, 'Delta']] }]),
      'Oaklawn Park', '2026-12-27');
    const errors = [];
    const races = F.assembleTrack('Oaklawn Park', '2026-12-27', hrn, heels, errors);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(races[0].trifecta, null);
    assert.strictEqual(races[0].finishOrder[0].showPayout, null);
    assert.strictEqual(races[0].horses.find(h => h.post === '1A').scratched, true);
  });

  await t('heels card-only page (no Result/Racecard headings) parses; scratch check deferred', () => {
    // Live shape 2026-12-31: heelsdown card posted, results not yet, so no
    // headings and scratched horses still carry program numbers.
    const html = '<html><body><h2>11:40 Maiden</h2>' +
      '<p>1 1/16 Miles &middot; All Weather Track &middot; 5 runners &middot; Purse $75,000</p>' +
      '<table><tr><th>#</th><th>Horse</th><th>Jockey / trainer</th><th>Wgt (lb)</th><th>Morning line</th></tr>' +
      ['Alpha', 'Beta', 'Gamma', 'Delta', 'Echo'].map((nm, i) =>
        `<tr><td>${i + 1}</td><td>${nm}</td><td>J One T One</td><td>123</td><td>5-1</td></tr>`).join('') +
      '</table></body></html>';
    const heels = F.parseHeels(html, 'Belmont Park', '2026-12-31');
    assert.strictEqual(heels.length, 1);
    assert.strictEqual(heels[0].postTimeET, '11:40 AM');
    assert.strictEqual(heels[0].card.length, 5);
    assert.strictEqual(heels[0].result.length, 0);
    assert.strictEqual(heels[0].distance, '1 1/16 miles');
    assert.strictEqual(heels[0].surface, 'All Weather Track');
    const hrn = F.parseHrn(hrnPage('Belmont Park', [hrnRace({
      entries: [E(1, 'Alpha'), E(2, 'Beta'), E(3, 'Gamma'), E(4, 'Delta'), E(5, 'Echo')],
      finish: [{ post: 1, name: 'Alpha', win: 8, place: 4, show: 3 },
               { post: 2, name: 'Beta', place: 3, show: 2.6 },
               { post: 3, name: 'Gamma', show: 2.8 },
               { post: 4, name: 'Delta' }],
      also: [], pools: [['Exacta', '1-2', '30.00'], ['Trifecta', '1-2-3', '90.00']],
    })]), 'Belmont Park', '2026-12-31');
    const errors = [];
    const races = F.assembleTrack('Belmont Park', '2026-12-31', hrn, heels, errors);
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(races[0].horses.find(h => h.post === 5).scratched, true);
  });

  await t('captions: captionTracks extraction + json3 parse + cluster', () => {
    const watch = '<html>"lengthSeconds":"3600","captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=x\\u0026lang=en","languageCode":"en","kind":"asr"}]</html>';
    const { tracks, durationSeconds } = F.extractCaptionTracks(watch);
    assert.strictEqual(durationSeconds, 3600);
    assert.strictEqual(tracks[0].languageCode, 'en');
    const caps = F.parseJson3Captions({ events: [
      { tStartMs: 600000, segs: [{ utf8: 'Alpha leads Beta and Gamma' }] },
      { tStartMs: 660000, segs: [{ utf8: 'Delta closing, Alpha holds' }] },
    ] });
    assert.strictEqual(caps.length, 2);
    const cluster = F.raceCluster(caps, ['Alpha', 'Beta', 'Gamma', 'Delta']);
    assert.strictEqual(cluster.window.distinct, 4);
  });

  await t('fetchShow: partial card + track derivation from captions (fixture sources)', async () => {
    // Two candidate tracks have cards; captions only prove Belmont, and only
    // races 2-3 of 4 (partial card). Gulfstream must be excluded.
    const mkRace = (names, winner) => hrnRace({
      entries: names.map((nm, i) => E(i + 1, nm)),
      finish: [0, 1, 2, 3].map(k => ({ post: ((winner + k - 1) % 4) + 1,
        name: names[(winner + k - 1) % 4],
        win: k === 0 ? 9.00 : null, place: k < 2 ? 4.00 : null, show: k < 3 ? 3.00 : null })),
      also: [], pools: [['Exacta', `${winner}-${(winner % 4) + 1}`, '25.00'],
                        ['Trifecta', `${winner}-${(winner % 4) + 1}-${((winner + 1) % 4) + 1}`, '80.00']],
    });
    const belNames = [['Aone', 'Atwo', 'Athree', 'Afour'], ['Bone', 'Btwo', 'Bthree', 'Bfour'],
                      ['Cone', 'Ctwo', 'Cthree', 'Cfour'], ['Done', 'Dtwo', 'Dthree', 'Dfour']];
    const pages = {
      'belmont-park': hrnPage('Belmont Park', belNames.map((ns, i) => mkRace(ns, 1))),
      'gulfstream-park': hrnPage('Gulfstream Park', [mkRace(['Gone', 'Gtwo', 'Gthree', 'Gfour'], 1)]),
    };
    const heelsBel = heelsPage(belNames.map((ns, i) => ({
      time: `${12 + i}:00`,
      result: ns.map((nm, k) => [k + 1, nm]),
      card: ns.map((nm, k) => [k + 1, nm]),
    })));
    const captionEvents = [];
    // Strong clusters for Belmont R2 (~20min) and R3 (~50min) only.
    for (const [base, ns] of [[1200, belNames[1]], [3000, belNames[2]]]) {
      ns.forEach((nm, k) => captionEvents.push({ tStartMs: (base + k * 30) * 1000,
        segs: [{ utf8: `Belmont ${nm} running well` }] }));
    }
    for (let s = 0; s < 5400; s += 120) {
      captionEvents.push({ tStartMs: s * 1000, segs: [{ utf8: 'welcome back to Belmont Park racing' }] });
    }
    const fetchText = async url => {
      if (url.includes('youtube.com/watch')) {
        return '"lengthSeconds":"5400","captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=x&lang=en","languageCode":"en","kind":"asr"}]';
      }
      if (url.includes('timedtext')) return JSON.stringify({ events: captionEvents });
      if (url.includes('heelsdownmag')) {
        if (url.includes('belmont')) return heelsBel;
        const e = new Error('HTTP 404'); e.status = 404; throw e;
      }
      for (const slug of Object.keys(pages)) if (url.includes(slug)) return pages[slug];
      const e = new Error('HTTP 404'); e.status = 404; throw e;
    };
    // Only 2 strong races here; lower the bar via 3rd weak-but-present race:
    // R2/R3 strong + track mentions; inclusion needs >=3 strong, so add R4 cluster.
    belNames[3].forEach((nm, k) => captionEvents.push({ tStartMs: (4200 + k * 30) * 1000,
      segs: [{ utf8: `${nm} at Belmont` }] }));
    const { initial, post, index, report } = await F.fetchShow('2026-12-27', 'vid123',
      "America's Day at the Races - Sunday, December 27th", { fetchText });
    assert.strictEqual(initial.tracks.length, 1);
    assert.strictEqual(initial.tracks[0].track, 'Belmont Park');
    // Partial card: R1 before broadcast window excluded, R2-R4 included.
    assert.deepStrictEqual(initial.tracks[0].races.map(r => r.race), [2, 3, 4]);
    assert.strictEqual(report.probed.find(p => p.track === 'Gulfstream Park').included, false);
    const v = validateDay('2026-12-27', initial, post, index);
    assert.ok(v.ok, v.errors.join('; '));
  });

  await t('fetchShow: no caption-proved track holds, publishes nothing', async () => {
    const fetchText = async url => {
      if (url.includes('youtube.com/watch')) {
        return '"lengthSeconds":"5400","captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=x&lang=en","languageCode":"en","kind":"asr"}]';
      }
      if (url.includes('timedtext')) {
        return JSON.stringify({ events: Array.from({ length: 60 }, (_, i) =>
          ({ tStartMs: i * 60000, segs: [{ utf8: 'studio talk only' }] })) });
      }
      const e = new Error('HTTP 404'); e.status = 404; throw e;
    };
    await assert.rejects(() => F.fetchShow('2026-12-27', 'vid123', 't', { fetchText }),
      /no candidate track|no track proved/);
  });

  await t('captions: yt-dlp args ignore missing formats (PO-token clients)', () => {
    const a = F.ytDlpArgs('vid123', '/tmp/cap.%(ext)s', 'android');
    assert.ok(a.includes('--ignore-no-formats-error'));
    assert.ok(a.includes('--no-simulate'));
    assert.ok(a.join(' ').includes('player_client=android'));
    assert.ok(F.YTDLP_CLIENTS.includes('tv') && F.YTDLP_CLIENTS.includes('ios'));
  });

  await t('captions: yt-dlp client fallback — bot-walled clients, android writes', () => {
    const fs = require('fs'), path = require('path');
    const tried = [];
    const runner = (cmd, args, dir) => {
      const client = (args.join(' ').match(/player_client=(\w+)/) || [])[1] || 'default';
      tried.push(client);
      if (client !== 'android') {
        const e = new Error('ERROR: Sign in to confirm you are not a bot');
        e.stderr = 'ERROR: Sign in to confirm you are not a bot'; throw e;
      }
      const events = Array.from({ length: 80 }, (_, i) =>
        ({ tStartMs: i * 60000, segs: [{ utf8: 'race call ' + i }] }));
      fs.writeFileSync(path.join(dir, 'cap.en.json3'), JSON.stringify({ events }));
      return 'DUR:23750\n';
    };
    const r = F.captionsViaYtDlp('vid123', runner);
    assert.strictEqual(r.via, 'yt-dlp:android');
    assert.strictEqual(r.durationSeconds, 23750);
    assert.strictEqual(r.captions.length, 80);
    assert.deepStrictEqual(tried, ['default', 'tv', 'web_embedded', 'android']);
  });

  await t('captions: all routes fail -> hold with per-client diagnostics', async () => {
    const runner = () => { const e = new Error('bot'); e.stderr = 'Sign in to confirm'; throw e; };
    await assert.rejects(
      () => F.fetchCaptions('vid123', async () => 'Sign in to confirm you are not a bot', runner),
      /captions unavailable.*yt-dlp all clients failed.*bot wall/);
  });

  await t('track inclusion: small-field track aired vs not-aired track', () => {
    const mk = (distincts, mentions) => ({
      hrnRaces: distincts.map(() => ({})),
      clusters: distincts.map(d => ({ window: d ? { distinct: d } : null })),
      strongRaces: distincts.filter(d => d >= 4).length,
      trackMentions: mentions,
    });
    // Gulfstream 2026-12-31 shape: 4 strong, 8 moderate, 2 mentions -> in.
    assert.strictEqual(F.trackIncluded(mk([3, 2, 5, 3, 6, 3, 1, 3, 5, 4], 2)), true);
    // Not aired: no clusters -> out. Sparse collisions -> out.
    assert.strictEqual(F.trackIncluded(mk([0, 0, 0, 1, 0, 0, 1, 0, 0], 0)), false);
    assert.strictEqual(F.trackIncluded(mk([4, 4, 4, 0, 0, 0, 0, 0, 0, 0], 0)), false);
    // Classic: strong + mentions -> in.
    assert.strictEqual(F.trackIncluded(mk([7, 5, 6, 8], 93)), true);
  });

  await t('compare: counts only, material equality', () => {
    const day = { initial: { tracks: [{ track: 'Belmont Park', races: [{ race: 1, postTimeET: '1:00 PM',
        surface: 'Dirt', distance: '1 miles', horses: [{ post: 1, name: 'Alpha', jockey: 'J One',
        trainer: 'T One', morningLine: '5/1', scratched: false }] }] }] },
      post: { races: [{ track: 'Belmont Park', race: 1, resultRevealSeconds: 900, deadHeat: false,
        finishOrder: [{ post: 1, winPayout: 9, placePayout: 4, showPayout: 3 }], alsoRan: [],
        exacta: null, trifecta: null }] },
      index: { races: [{ track: 'Belmont Park', race: 1, seekSeconds: 600 }] } };
    const cmp = compareDay(JSON.parse(JSON.stringify(day)), day);
    assert.strictEqual(cmp.materialOk, true);
    assert.ok(!JSON.stringify(cmp).includes('Alpha'));
  });

  console.log(`\n${n} passed, 0 failed`);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
