import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {ROOT} from '../scripts/lib/util.mjs';
import {copyBlock,LIMITS} from '../scripts/lib/fresh-copy.mjs';
import {reviewBlock,REVIEW_LIMITS} from '../scripts/lib/novelty-review.mjs';

// Dec 8: all three tries were spent by the older writer on Dec 7, so the post
// could never get an approval. A new copy revision is the owner's explicit retry.
const date='2026-12-08';
const spent=Array.from({length:3},()=>({date,day:'2026-12-07',status:'rejected',revision:1}));

test('an exhausted post stays exhausted until the owner starts a new copy revision',()=>{
 assert.match(copyBlock(spent,date,date,1),/exhausted/);
 assert.match(reviewBlock(spent,date,date,date,false,1),/exhausted/);
 assert.equal(copyBlock(spent,date,date,2),null);
 assert.equal(reviewBlock(spent,date,date,date,false,2),null);
 // Older ledger entries with no revision count as revision 1.
 const legacy=spent.map(({revision,...a})=>a);
 assert.match(copyBlock(legacy,date,date,1),/exhausted/);
 assert.equal(copyBlock(legacy,date,date,2),null);
});

test('a new revision never raises the daily, monthly or per-revision caps',()=>{
 const today=Array.from({length:LIMITS.perDay},(_,i)=>({date:'2026-12-1'+i,day:date,status:'complete'}));
 assert.match(copyBlock(today,date,date,2),/Daily writing limit/);
 assert.match(reviewBlock(today.slice(0,REVIEW_LIMITS.perDay),date,date,date,false,2),/Daily originality review limit/);
 const second=Array.from({length:3},()=>({date,day:'2026-12-01',status:'rejected',revision:2}));
 assert.match(copyBlock([...spent,...second],date,date,2),/exhausted/);
 const month=Array.from({length:LIMITS.perMonth},()=>({date:'2026-12-01',day:'2026-12-02',status:'complete'}));
 assert.match(copyBlock(month,date,date,2),/Monthly writing limit/);
});

test('copy-revisions.json starts a new revision only for a post that is still planned',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mpw-revision-'));
 try{
  await cp(join(ROOT,'scripts'),join(root,'scripts'),{recursive:true});
  await mkdir(join(root,'content'));
  await cp(join(ROOT,'content/pillars.json'),join(root,'content/pillars.json'));
  await writeFile(join(root,'config.json'),JSON.stringify({business:{serviceArea:'Tri-Cities'},timezone:'America/Los_Angeles'}));
  const planned={id:date,date,pillar:'transformation',status:'planned',copyRevision:1,caption:'',awaitingCopy:true};
  const sent={id:'2026-12-09',date:'2026-12-09',pillar:'booking',status:'pending_approval',copyRevision:1,issueNumber:120,caption:'Kept as approved.'};
  await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:[planned,sent]}));
  await writeFile(join(root,'content/copy-revisions.json'),JSON.stringify({[date]:2,'2026-12-09':2}));
  execFileSync(process.execPath,[join(root,'scripts/generate-calendar.mjs'),'--start',date,'--days','2'],{cwd:root});
  const posts=JSON.parse(await readFile(join(root,'content/calendar.json'),'utf8')).posts;
  assert.equal(posts.find(p=>p.date===date).copyRevision,2);
  const kept=posts.find(p=>p.date==='2026-12-09');
  assert.equal(kept.copyRevision,1);
  assert.equal(kept.caption,'Kept as approved.');
 }finally{await rm(root,{recursive:true,force:true});}
});
