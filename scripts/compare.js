// Field-by-field comparison of a fetched trio vs a known-good day file.
// Report is COUNTS ONLY — no horse names, finish orders or payout amounts
// ever leave this script (no-spoiler rule). Material fields: tracks/races,
// posts, names, morning line, scratches, post times, finish posts, WPS/EX/TRI
// payouts+base, dead heats. Non-material: jockey/trainer name format
// (full vs abbreviated), surface/distance wording, notes. Seek/reveal are
// minute-precision estimates: reported as tolerance buckets, not equality.
'use strict';

function compareDay(fetched, known) {
  const c = {
    tracks: { match: 0, diff: 0 }, races: { match: 0, diff: 0 },
    horses: 0, postMatch: 0, nameMatch: 0, mlMatch: 0, scratchMatch: 0,
    postTimeMatch: 0, finishPostMatch: 0, finishRows: 0,
    wpsPayoutMatch: 0, wpsPayoutRows: 0, exactaMatch: 0, trifectaMatch: 0,
    deadHeatMatch: 0, seekWithin5Min: 0, seekWithin10Min: 0, seekCompared: 0,
    revealWithin10Min: 0, jockeyFormatDiff: 0, surfaceDiff: 0, distanceDiff: 0,
    diffRaces: [],
  };
  const knownTracks = new Map(known.initial.tracks.map(t => [t.track, t]));
  const fetchedTracks = new Map(fetched.initial.tracks.map(t => [t.track, t]));
  for (const t of new Set([...knownTracks.keys(), ...fetchedTracks.keys()])) {
    if (knownTracks.has(t) && fetchedTracks.has(t)) c.tracks.match++; else c.tracks.diff++;
  }
  const knownPost = new Map(known.post.races.map(r => [r.track + '|' + r.race, r]));
  const fetchedPost = new Map(fetched.post.races.map(r => [r.track + '|' + r.race, r]));
  const knownIndex = new Map(known.index.races.map(r => [r.track + '|' + r.race, r]));
  const fetchedIndex = new Map(fetched.index.races.map(r => [r.track + '|' + r.race, r]));

  for (const [track, kt] of knownTracks) {
    const ft = fetchedTracks.get(track);
    for (const kr of kt.races) {
      const key = track + '|' + kr.race;
      const fr = ft && ft.races.find(r => r.race === kr.race);
      if (!fr) { c.races.diff++; c.diffRaces.push(key + ' missing'); continue; }
      c.races.match++;
      const raceDiffs = [];
      if (kr.postTimeET === fr.postTimeET) c.postTimeMatch++; else raceDiffs.push('postTime');
      if ((kr.surface || '') !== (fr.surface || '')) c.surfaceDiff++;
      if ((kr.distance || '') !== (fr.distance || '')) c.distanceDiff++;
      const fHorses = new Map(fr.horses.map(h => [String(h.post), h]));
      if (kr.horses.length !== fr.horses.length) raceDiffs.push(`horseCount ${kr.horses.length}!=${fr.horses.length}`);
      for (const kh of kr.horses) {
        c.horses++;
        const fh = fHorses.get(String(kh.post));
        if (!fh) { raceDiffs.push('missingPost'); continue; }
        c.postMatch++;
        if (kh.name === fh.name) c.nameMatch++; else raceDiffs.push('name');
        if (kh.morningLine === fh.morningLine) c.mlMatch++; else raceDiffs.push('morningLine');
        if (kh.scratched === fh.scratched) c.scratchMatch++; else raceDiffs.push('scratched');
        if (kh.jockey !== fh.jockey || kh.trainer !== fh.trainer) c.jockeyFormatDiff++;
      }
      const kp = knownPost.get(key), fp = fetchedPost.get(key);
      if (kp && fp) {
        const kFin = [...kp.finishOrder, ...kp.alsoRan].map(x => String(x.post));
        const fFin = [...fp.finishOrder, ...fp.alsoRan].map(x => String(x.post));
        c.finishRows += kFin.length;
        kFin.forEach((p, i) => { if (fFin[i] === p) c.finishPostMatch++; });
        if (kFin.join() !== fFin.join()) raceDiffs.push('finishOrder');
        for (let i = 0; i < Math.max(kp.finishOrder.length, fp.finishOrder.length); i++) {
          for (const f of ['winPayout', 'placePayout', 'showPayout']) {
            c.wpsPayoutRows++;
            if ((kp.finishOrder[i] || {})[f] === (fp.finishOrder[i] || {})[f]) c.wpsPayoutMatch++;
            else raceDiffs.push(f);
          }
        }
        const poolEq = (a, b) => (a == null && b == null) ||
          (a && b && a.combination === b.combination && a.payout === b.payout && a.base === b.base);
        if (poolEq(kp.exacta, fp.exacta)) c.exactaMatch++; else raceDiffs.push('exacta');
        if (poolEq(kp.trifecta, fp.trifecta)) c.trifectaMatch++; else raceDiffs.push('trifecta');
        if (!!kp.deadHeat === !!fp.deadHeat) c.deadHeatMatch++; else raceDiffs.push('deadHeat');
        if (Math.abs((kp.resultRevealSeconds || 0) - (fp.resultRevealSeconds || 0)) <= 600) c.revealWithin10Min++;
      }
      const ki = knownIndex.get(key), fi = fetchedIndex.get(key);
      if (ki && fi) {
        c.seekCompared++;
        const d = Math.abs(ki.seekSeconds - fi.seekSeconds);
        if (d <= 300) c.seekWithin5Min++;
        if (d <= 600) c.seekWithin10Min++;
      }
      if (raceDiffs.length) c.diffRaces.push(key + ': ' + [...new Set(raceDiffs)].join(','));
    }
  }
  c.materialOk = c.tracks.diff === 0 && c.races.diff === 0 &&
    c.nameMatch === c.horses && c.scratchMatch === c.horses &&
    c.finishPostMatch === c.finishRows && c.wpsPayoutMatch === c.wpsPayoutRows &&
    c.exactaMatch === c.races.match && c.trifectaMatch === c.races.match &&
    c.deadHeatMatch === c.races.match;
  return c;
}

if (require.main === module) {
  // node scripts/compare.js <known-day.json> <fetched-trio.json>
  const fs = require('fs');
  const known = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const fetched = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  console.log(JSON.stringify(compareDay(fetched, known), null, 2));
}
module.exports = { compareDay };
