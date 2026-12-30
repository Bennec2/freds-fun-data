// Fred's Fun daily race-adding service — validation + publish pipeline.
// Steps: discover -> validate -> publish. Dry-run by default: validates
// existing prepared data and emits publishable catalog + day JSON to out/.
// It never fabricates races/results and never publishes anywhere.
// Live fetching (NYRA video discovery, entries/results sources, captions)
// is specified in ../../DAILY-SERVICE-PLAN.md and stubbed here as pure
// parsers so the shape is testable without network.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DATA_DIR = process.env.FREDS_FUN_DATA_DIR || path.join(__dirname, '..', 'inbox');
const FREE_WINDOW_DAYS = 14;

// ---------- discover (pure parts) ----------
// Expected NYRA title variants for a show date, e.g. 2026-12-27 ->
// ["America's Day at the Races - Sunday, December 27th", ...]. A discovered
// video is accepted only if oEmbed title matches a variant AND author is
// @thenyra (channel UCxRmRUB3kX-X-_9YsNFhq3g). Never guess a video ID.
const WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function ordinal(d){const s=['th','st','nd','rd'],v=d%100;return d+(s[(v-20)%10]||s[v]||s[0]);}
function expectedTitles(dateStr){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr||''); if(!m) return [];
  const dt=new Date(Date.UTC(+m[1],+m[2]-1,+m[3]));
  const wd=WEEKDAYS[dt.getUTCDay()], mon=MONTHS[+m[2]-1], day=+m[3];
  return [
    `America's Day at the Races - ${wd}, ${mon} ${ordinal(day)}`,
    `America's Day at the Races - ${wd} ${mon} ${day}, ${m[1]}`,
    `America's Day at the Races - ${wd}, ${mon} ${day}, ${m[1]}`,
  ];
}
function acceptDiscoveredVideo(dateStr, oembed){
  if(!oembed || !oembed.title) return {ok:false, reason:'no oEmbed title'};
  if(!/thenyra/i.test(oembed.author_url||'') && !/NYRA/i.test(oembed.author_name||''))
    return {ok:false, reason:'author is not NYRA (@thenyra)'};
  const norm=s=>s.replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
  const t=norm(oembed.title);
  if(!expectedTitles(dateStr).some(x=>norm(x)===t))
    return {ok:false, reason:'title does not match show date: '+oembed.title};
  return {ok:true};
}

// ---------- validate ----------
function validateDay(dateStr, initial, post, index){
  const errors=[], warnings=[];
  const err=m=>errors.push(m), warn=m=>warnings.push(m);
  if(!initial||initial.date!==dateStr) err('initial data missing or date mismatch');
  if(!post||post.date!==dateStr) err('post-results missing or date mismatch');
  if(!index||!Array.isArray(index.races)) err('timestamp index missing');
  if(errors.length) return {ok:false,errors,warnings,counts:null};
  if(post.videoId!==index.videoId) err('videoId mismatch post vs index');
  const duration=index.durationSeconds||post.durationSeconds||0;
  if(!duration) warn('no durationSeconds; seek bounds unchecked');

  const races=new Map(); // track|race -> {horses, scratched:Set, runners}
  let horses=0, scratched=0;
  for(const t of initial.tracks||[]){
    const seen=new Set();
    for(const r of t.races||[]){
      if(seen.has(r.race)) err(`${t.track} R${r.race} duplicated`);
      seen.add(r.race);
      const posts=new Set(), scr=new Set();
      for(const h of r.horses||[]){
        horses++;
        const p=String(h.post);
        if(posts.has(p)) err(`${t.track} R${r.race} post ${p} duplicated`);
        posts.add(p);
        if(typeof h.scratched!=='boolean') err(`${t.track} R${r.race} #${p} scratched not boolean`);
        if(h.scratched){scr.add(p);scratched++;}
        if(h.morningLine==null) warn(`${t.track} R${r.race} #${p} no morning line`);
        if(!h.name) err(`${t.track} R${r.race} #${p} no name`);
      }
      races.set(t.track+'|'+r.race,{track:t.track,race:r.race,posts,scr,
        // Betting interests: coupled 1/1A is one interest.
        runners:new Set((r.horses||[]).filter(h=>!h.scratched)
          .map(h=>String(h.post).replace(/A$/,''))).size});
    }
  }
  // post-results: every race present, finishers are non-scratched entries,
  // finishOrder+alsoRan accounts for every runner, payouts present.
  const postKeys=new Set();
  for(const r of post.races||[]){
    const k=r.track+'|'+r.race; postKeys.add(k);
    const init=races.get(k);
    if(!init){err(`post ${k} has no initial race`);continue;}
    const accounted=new Set();
    for(const f of [...(r.finishOrder||[]),...(r.alsoRan||[])]){
      const p=String(f.post).replace(/A$/,''); // coupled 1A pays as interest 1
      // Coupled interest: finisher is valid if either partner ran
      // (e.g. 1A scratched but #1 ran and pays the interest).
      const partners=[String(f.post),p,p+'A'];
      if(!partners.some(x=>init.posts.has(x)&&!init.scr.has(x)))
        err(`${k} finisher #${f.post} was scratched`);
      if(!init.posts.has(String(f.post))&&!init.posts.has(p)) err(`${k} finisher #${f.post} not in entries`);
      accounted.add(p);
    }
    if(accounted.size!==init.runners)
      err(`${k} accounted ${accounted.size} != runners ${init.runners}`);
    const fo=r.finishOrder||[];
    if(fo.length<3) err(`${k} finishOrder <3`);
    if(fo[0]&&fo[0].winPayout==null) err(`${k} no win payout`);
    if(!r.exacta) warn(`${k} no exacta pool/payout`);
    if(!r.trifecta) warn(`${k} no trifecta pool/payout`);
    if(r.resultRevealSeconds!=null&&r.seekSeconds!=null&&r.resultRevealSeconds<=r.seekSeconds)
      err(`${k} reveal <= seek`);
    if(duration&&r.resultRevealSeconds>duration) err(`${k} reveal beyond duration`);
  }
  for(const k of races.keys()) if(!postKeys.has(k)) err(`initial ${k} has no post-results`);
  // timestamps: seek per race, strictly increasing in broadcast order, in bounds
  let prev=-1;
  for(const r of index.races){
    const k=r.track+'|'+r.race;
    if(!races.has(k)) err(`index ${k} not in initial data`);
    if(typeof r.seekSeconds!=='number') err(`index ${k} no seekSeconds`);
    else{
      if(r.seekSeconds<=prev) err(`index seeks not strictly increasing at ${k}`);
      prev=r.seekSeconds;
      if(duration&&r.seekSeconds>=duration) err(`index ${k} seek beyond duration`);
    }
    if(r.confidence==='low') warn(`index ${k} low-confidence seek`);
  }
  if(index.races.length!==races.size)
    err(`index races ${index.races.length} != initial races ${races.size}`);
  const counts={tracks:(initial.tracks||[]).length,races:races.size,horses,scratched,
    runners:horses-scratched,deadHeats:(post.races||[]).filter(r=>r.deadHeat).length};
  return {ok:errors.length===0,errors,warnings,counts};
}

// ---------- publish (dry-run emission) ----------
function sha256(s){return crypto.createHash('sha256').update(s).digest('hex');}
function buildPublishable(dateStr, initial, post, index, validation){
  if(!validation.ok) throw new Error('refusing to publish invalid day: '+validation.errors.join('; '));
  const day={schema:1,date:dateStr,videoId:post.videoId,fullData:true,
    counts:validation.counts,initial,post,index};
  const dayJson=JSON.stringify(day);
  const entry={date:dateStr,videoId:post.videoId,fullData:true,
    races:validation.counts.races,tracks:validation.counts.tracks,
    sha256:sha256(dayJson),bytes:Buffer.byteLength(dayJson),
    file:`days/${dateStr}.json`};
  return {day,dayJson,entry};
}
function mergeCatalog(existing, entry){
  const days=(existing&&existing.days||[]).filter(d=>d.date!==entry.date);
  days.push(entry); days.sort((a,b)=>a.date<b.date?-1:1);
  return {schema:1,generatedAt:new Date().toISOString(),freeWindowDays:FREE_WINDOW_DAYS,days};
}
// Free window: listed dates are [today-(FREE_WINDOW_DAYS-1), today];
// older days stay in catalog (premium retention), just unlisted.
function listedDates(catalog, todayStr){
  const t=Date.parse(todayStr+'T00:00:00Z'), day=86400000;
  return catalog.days.filter(d=>{const x=Date.parse(d.date+'T00:00:00Z');
    return x<=t && x>=t-(FREE_WINDOW_DAYS-1)*day;}).map(d=>d.date);
}

function loadDay(dateStr, dataDir){
  const dir=dataDir||DATA_DIR, read=n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));
  return {initial:read(`initial-races-${dateStr}.json`),
          post:read(`post-results-${dateStr}.json`),
          index:read(`timestamp-index-${dateStr}.json`)};
}

if(require.main===module){
  const date=process.argv[2]||'2026-12-27';
  const outDir=path.join(__dirname,'out');
  const {initial,post,index}=loadDay(date);
  const v=validateDay(date,initial,post,index);
  console.log(`DRY-RUN ${date}: ok=${v.ok} counts=${JSON.stringify(v.counts)}`);
  v.warnings.forEach(w=>console.log('  warn:',w));
  if(!v.ok){v.errors.forEach(e=>console.log('  ERROR:',e));process.exit(1);}
  const {dayJson,entry}=buildPublishable(date,initial,post,index,v);
  fs.mkdirSync(path.join(outDir,'days'),{recursive:true});
  fs.writeFileSync(path.join(outDir,'days',date+'.json'),dayJson);
  let catalog={days:[]};
  const catPath=path.join(outDir,'catalog.json');
  if(fs.existsSync(catPath)) catalog=JSON.parse(fs.readFileSync(catPath,'utf8'));
  catalog=mergeCatalog(catalog,entry);
  fs.writeFileSync(catPath,JSON.stringify(catalog,null,2));
  console.log(`  wrote out/days/${date}.json (${entry.bytes} bytes, sha256 ${entry.sha256.slice(0,12)}…)`);
  console.log(`  catalog days: ${catalog.days.map(d=>d.date).join(', ')}`);
  console.log('  NOT published anywhere — dry-run only.');
}
module.exports={expectedTitles,acceptDiscoveredVideo,validateDay,buildPublishable,
  mergeCatalog,listedDates,loadDay,FREE_WINDOW_DAYS};
