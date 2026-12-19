import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT} from '../scripts/lib/util.mjs';
import {validateHolidays} from '../scripts/lib/holidays.mjs';
import {sameCopy,contentHoldReason} from '../scripts/lib/content-policy.mjs';
import {originalityWarning} from '../scripts/lib/concept-policy.mjs';
import {generateCopy} from '../scripts/generate-copy.mjs';
import {renderGraphic} from '../scripts/make-graphic.mjs';

const holidays=JSON.parse(await readFile(join(ROOT,'content/holidays.json'),'utf8'));
const cfg=JSON.parse(await readFile(join(ROOT,'config.json'),'utf8'));
const date='2026-12-25';

async function fixture(posts,fn){
 const root=await mkdtemp(join(tmpdir(),'mpw-holiday-'));
 try{
  await cp(join(ROOT,'scripts'),join(root,'scripts'),{recursive:true});
  await mkdir(join(root,'content'));
  for(const f of ['pillars.json','holidays.json'])await cp(join(ROOT,'content',f),join(root,'content',f));
  await writeFile(join(root,'package.json'),'{"type":"module"}');
  await writeFile(join(root,'config.json'),JSON.stringify({business:{name:'Mobile Pet Works',serviceArea:'Tri-Cities'},timezone:'America/Los_Angeles'}));
  await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts}));
  await fn(root,()=>{execFileSync(process.execPath,[join(root,'scripts/generate-calendar.mjs'),'--start','2026-12-24','--days','3'],{cwd:root});
   return readFile(join(root,'content/calendar.json'),'utf8').then(s=>JSON.parse(s).posts);});
 }finally{await rm(root,{recursive:true,force:true});}
}

test('holiday list is valid, and no two holiday posts share wording',()=>{
 const posts=validateHolidays(holidays);
 assert.ok(posts.some(h=>h.date===date));
 for(const [i,a] of posts.entries())for(const b of posts.slice(i+1)){
  assert.ok(!sameCopy(a.caption,b.caption),`${a.date} and ${b.date} captions match`);
  assert.ok(!sameCopy(a.headline,b.headline),`${a.date} and ${b.date} headlines match`);
 }
 assert.throws(()=>validateHolidays({posts:[...posts,{...posts[0]}]}),/two holiday posts/);
 assert.throws(()=>validateHolidays({posts:[{...posts[0],theme:'unknown'}]}),/unknown theme/);
});

test('a holiday post takes its date slot with fixed wording and never waits for AI copy',async()=>fixture([],async(root,run)=>{
 const posts=await run();
 const xmas=posts.find(p=>p.date===date);
 const h=holidays.posts.find(h=>h.date===date);
 assert.equal(xmas.pillar,'holiday');
 assert.equal(xmas.caption,h.caption);
 assert.equal(xmas.graphicText,h.headline);
 assert.equal(xmas.datetimeLocal,`${date}T${h.time}:00`);
 assert.equal(xmas.awaitingCopy,false);
 assert.equal(xmas.forceGraphic,true);
 assert.match(xmas.hashtags,/#MerryChristmas/);
 assert.equal(new Set(xmas.hashtags.split(' ')).size,xmas.hashtags.split(' ').length);
 assert.notEqual(posts.find(p=>p.date==='2026-12-26').pillar,'holiday');
 assert.equal(originalityWarning(xmas,[]),null);
 assert.equal(contentHoldReason(xmas,posts),null);
}));

test('a post already waiting for approval keeps its slot, and an owner pillar override wins',async()=>{
 const sent={id:date,date,pillar:'hiring',status:'pending_approval',issueNumber:200,caption:'Kept as sent.'};
 await fixture([sent],async(root,run)=>{
  const kept=(await run()).find(p=>p.date===date);
  assert.equal(kept.pillar,'hiring');assert.equal(kept.caption,'Kept as sent.');
 });
 await fixture([{id:date,date,pillar:'booking',status:'planned',pillarOverride:'booking'}],async(root,run)=>{
  assert.equal((await run()).find(p=>p.date===date).pillar,'booking');
 });
});

test('the AI writer skips holiday posts',async()=>fixture([],async(root,run)=>{
 const posts=await run();
 await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:posts.filter(p=>p.pillar==='holiday')}));
 let requests=0;
 await generateCopy({root,today:'2026-12-24',apiKey:'fixture',checkpoint:async()=>{},writer:async()=>{requests++;}});
 assert.equal(requests,0);
}));

test('every holiday card renders with its text inside the layout',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mpw-holiday-card-'));
 try{
  for(const h of holidays.posts){
   await renderGraphic({cfg,pillarKey:'holiday',bodyText:h.headline,variantSeed:h.date,
    holiday:{name:h.holiday,theme:h.theme,kicker:h.kicker,line:h.line||''},outPath:join(dir,h.date+'.jpg')});
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
