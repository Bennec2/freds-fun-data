// Discover today's America's Day at the Races show on NYRA YouTube.
// Method: channel RSS feed (no API key) -> candidate videos -> accept ONLY
// on exact expected title for the date + @thenyra author via oEmbed.
// Never guesses a video ID. No match = clean no-op (dark day / not posted).
'use strict';
const { expectedTitles, acceptDiscoveredVideo } = require('./pipeline');
const CHANNEL_ID = 'UCxRmRUB3kX-X-_9YsNFhq3g'; // @thenyra

async function fetchText(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'freds-fun-data/1.0' } });
  if (!r.ok) throw new Error('fetch ' + url + ' -> HTTP ' + r.status);
  return r.text();
}
function parseRss(xml) {
  const out = [];
  const entries = xml.split('<entry>').slice(1);
  for (const e of entries) {
    const id = (e.match(/<yt:videoId>([\w-]+)<\/yt:videoId>/) || [])[1];
    const title = (e.match(/<title>([^<]+)<\/title>/) || [])[1];
    if (id && title) out.push({ videoId: id, title: title.replace(/&amp;/g, '&').replace(/&#39;/g, "'") });
  }
  return out;
}
async function discover(dateStr) {
  const xml = await fetchText('https://www.youtube.com/feeds/videos.xml?channel_id=' + CHANNEL_ID);
  const titles = expectedTitles(dateStr).map(t => t.toLowerCase());
  const candidates = parseRss(xml).filter(v => titles.includes(v.title.toLowerCase()));
  for (const c of candidates) {
    const oembed = JSON.parse(await fetchText(
      'https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=' + c.videoId + '&format=json'));
    const verdict = acceptDiscoveredVideo(dateStr, oembed);
    if (verdict.ok) return { found: true, date: dateStr, videoId: c.videoId, title: oembed.title };
  }
  return { found: false, date: dateStr, reason: 'no exact-title @thenyra show in channel feed (dark day or not posted yet)' };
}
if (require.main === module) {
  const date = process.argv[2] || new Date().toISOString().slice(0, 10);
  discover(date).then(r => { console.log(JSON.stringify(r)); process.exit(r.found ? 0 : 3); })
    .catch(e => { console.error('discover failed:', e.message); process.exit(1); });
}
module.exports = { discover, parseRss, CHANNEL_ID };
