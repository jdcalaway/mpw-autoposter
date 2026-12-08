import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {reviewNovelty,reviewBlock,REVIEW_LIMITS} from '../scripts/lib/novelty-review.mjs';
import {historyId,receiptHoldReason,combinedHistory} from '../scripts/lib/concept-policy.mjs';
import {generateCopy} from '../scripts/generate-copy.mjs';

const post={id:'2026-12-08',date:'2026-12-08',pillar:'transformation',status:'planned',awaitingCopy:true};
const old={id:'old',date:'2026-12-01',pillar:'transformation',status:'posted',caption:'A professional groom takes attention to small details.',graphicText:'The details'};
const draft={caption:'A haircut is a series of precise decisions.',headline:'The little things',topic:'Craft',postFormat:'punchline',supportLines:['One','Two','Three'],scene:'Illustration'};
const answer=value=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
test('reviewer compares actual creative, rejects unknown match IDs and malformed or failed decisions',async()=>{
 let payload;
 const args={candidate:{...post,...draft,graphicText:draft.headline},history:[old],apiKey:'fixture'};
 const verdict=await reviewNovelty({...args,fetchImpl:async(url,opts)=>{payload=JSON.parse(opts.body);return answer({verdict:'duplicate',matchedId:historyId(old),reason:'Same craft hook'});}});
 assert.equal(verdict.verdict,'duplicate');
 assert.equal(payload.store,false);
 assert.equal(payload.response_format.json_schema.strict,true);
 const data=JSON.parse(payload.messages[1].content);
 assert.equal(data.history[0].caption,old.caption);
 assert.equal(data.candidate.caption,draft.caption);
 await assert.rejects(reviewNovelty({...args,fetchImpl:async()=>answer({verdict:'duplicate',matchedId:'invented',reason:'Same'})}),/Invalid/);
 await assert.rejects(reviewNovelty({...args,fetchImpl:async()=>new Response('',{status:503})}),/HTTP 503/);
 await assert.rejects(reviewNovelty({...args,fetchImpl:async()=>Response.json({choices:[{finish_reason:'length'}]})}),/complete/);
});
async function fixture(fn){
 const root=await mkdtemp(join(tmpdir(),'mpw-novelty-'));
 try{
  await mkdir(join(root,'content'));
  await writeFile(join(root,'config.json'),JSON.stringify({business:{},timezone:'America/Los_Angeles'}));
  await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:[old,post]}));
  await fn(root);
 }finally{await rm(root,{recursive:true,force:true});}
}
const read=(root,name)=>readFile(join(root,'content',name+'.json'),'utf8').then(JSON.parse);
test('semantic rejection retries with feedback; receipt and review ledger are persisted before approval',async()=>fixture(async root=>{
 let calls=0,writes=0;
 await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},
   writer:async({rejectionFeedback})=>{writes++;if(writes===2)assert.ok(rejectionFeedback.some(f=>f.reason.includes('Same craft')));return writes===1?draft:{...draft,caption:'An ordinary day is worth a little extra care.',headline:'Everyday care',topic:'Ordinary days'};},
   reviewer:async({history})=>{calls++;const ledger=await read(root,'copy-ledger');assert.equal(ledger.reviews.at(-1).status,'requesting');if(calls===1)return {verdict:'duplicate',matchedId:historyId(old),reason:'Same craft'};assert.ok(history.some(p=>p.status==='rejected'));return {verdict:'original',matchedId:'',reason:'New premise'};}
 });
 const ledger=await read(root,'copy-ledger'),drafts=await read(root,'fresh-copy');
 assert.equal(calls,2);assert.equal(drafts.length,1);
 assert.deepEqual(ledger.reviews.map(a=>a.status),['rejected','complete']);
 const accepted={...post,...drafts[0],graphicText:drafts[0].headline};
 assert.equal(receiptHoldReason(accepted,combinedHistory([old,post],drafts,ledger.attempts,ledger.reviews)),null);
 await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>{throw Error('unexpected rewrite');},reviewer:async()=>{throw Error('unexpected review');}});
}));
test('an unsure or failed check keeps the draft and flags it; no unbounded retries',async()=>{
 await fixture(async root=>{
  let calls=0;
  await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>draft,reviewer:async()=>{calls++;return {verdict:'uncertain',reason:'Ambiguous',matchedId:''};}});
  assert.equal(calls,1);
  const saved=await read(root,'fresh-copy');
  assert.equal(saved.length,1);assert.equal(saved[0].noveltyReview.verdict,'flagged');assert.match(saved[0].noveltyReview.warning,/unsure/);
  assert.equal((await read(root,'copy-ledger')).reviews[0].status,'flagged');
 });
 await fixture(async root=>{
  await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>draft,reviewer:async()=>{throw Error('Invalid originality review decision.');}});
  const saved=await read(root,'fresh-copy');
  assert.equal(saved.length,1);assert.match(saved[0].noveltyReview.warning,/did not run: Invalid/);
 });
});
test('a repeat on the last try is kept and flagged with the matched date',async()=>fixture(async root=>{
 let calls=0;
 await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>draft,
   reviewer:async()=>{calls++;return {verdict:'duplicate',matchedId:historyId(old),reason:'Same craft idea.'};}});
 assert.equal(calls,2);
 const saved=await read(root,'fresh-copy'),ledger=await read(root,'copy-ledger');
 assert.equal(saved.length,1);
 assert.equal(saved[0].noveltyReview.verdict,'flagged');
 assert.match(saved[0].noveltyReview.warning,new RegExp('May repeat the '+old.date+' post. Same craft idea.'));
 assert.deepEqual(ledger.reviews.map(a=>a.status),['rejected','flagged']);
}));
test('when the daily check limit is used up the draft is kept and marked unchecked',async()=>fixture(async root=>{
 const full=Array.from({length:REVIEW_LIMITS.perDay},(_,i)=>({day:post.date,date:'other'+i,status:'complete'}));
 await writeFile(join(root,'content/copy-ledger.json'),JSON.stringify({attempts:[],reviews:full}));
 await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>draft,reviewer:async()=>assert.fail('no review over the limit')});
 const saved=await read(root,'fresh-copy');
 assert.equal(saved.length,1);assert.match(saved[0].noveltyReview.warning,/Daily originality review limit/);
}));
test('daily monthly and per-date review caps count failed requests too',()=>{
 const day=post.date;
 assert.match(reviewBlock(Array.from({length:REVIEW_LIMITS.perDay},(_,i)=>({day,date:'other'+i,status:'held'})),day,day),/Daily/);
 assert.match(reviewBlock(Array.from({length:REVIEW_LIMITS.perMonth},(_,i)=>({day:'2026-12-01',date:'other'+i,status:'requesting'})),day,day),/Monthly/);
 assert.match(reviewBlock(Array.from({length:REVIEW_LIMITS.perDate},()=>({day:'2026-12-01',date:day,status:'rejected'})),day,day),/exhausted/);
});

test('existing pending post is left as approved, with no new check',async()=>fixture(async root=>{
 const saved={...draft,date:post.date,pillar:post.pillar,revision:1};
 const pending={...post,...draft,graphicText:draft.headline,status:'pending_approval',issueNumber:123,awaitingCopy:false,freshCopy:true};
 await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:[old,pending]}));
 await writeFile(join(root,'content/fresh-copy.json'),JSON.stringify([saved]));
 await generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>assert.fail('must not rewrite approval'),
   reviewer:async()=>assert.fail('no re-review of an issued post')});
 assert.equal((await read(root,'fresh-copy'))[0].caption,saved.caption);
 assert.equal((await read(root,'calendar')).posts[1].issueNumber,123);
}));
test('checkpoint failure prevents reviewer request',async()=>fixture(async root=>{
 let checkpoints=0,reviews=0;
 await assert.rejects(generateCopy({root,today:post.date,apiKey:'fixture',writer:async()=>draft,
  checkpoint:async()=>{if(++checkpoints===2)throw Error('review checkpoint failed');},
  reviewer:async()=>{reviews++;return {verdict:'original',reason:'New'};}}),/held/);
 assert.equal(reviews,0);
 assert.equal((await read(root,'copy-ledger')).reviews[0].status,'requesting');
}));
