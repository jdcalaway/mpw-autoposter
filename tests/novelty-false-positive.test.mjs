import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {knownHook,historyId,creativeDigest,historyDigest,historyFor,combinedHistory,receiptHoldReason} from '../scripts/lib/concept-policy.mjs';
import {correctKnownFalsePositive,reviewNovelty} from '../scripts/lib/novelty-review.mjs';
import {recoverTestDraft,applyTestDraft} from '../scripts/prepare-test.mjs';

const fixture=JSON.parse(await readFile(new URL('./fixtures/novelty-false-positive.json',import.meta.url)));
const {post,matched,review}=fixture;
const draft=review.rejectedDraft;
const candidate={...post,...draft,graphicText:draft.headline};
const genuine={...matched,id:'2026-11-09',date:'2026-11-09',caption:'The name teddy bear cut describes different lengths and shapes for different coats.',graphicText:'What a teddy bear cut means',topic:'Haircut terminology'};
test('actual false-positive match is corrected, not every duplicate verdict',()=>{
 assert.equal(knownHook(candidate),'haircut-terminology');
 assert.equal(knownHook(matched),'post-groom-behavior');
 assert.equal(historyId(matched),review.matchedId);
 const result=correctKnownFalsePositive(candidate,[matched],review);
 assert.equal(result.verdict,'original');
 assert.equal(result.correction.matchedId,review.matchedId);
 assert.equal(correctKnownFalsePositive(candidate,[matched,genuine],review).verdict,'duplicate');
 assert.equal(correctKnownFalsePositive(candidate,[matched],{...review,verdict:'uncertain'}).verdict,'uncertain');
 assert.equal(correctKnownFalsePositive({...matched,date:post.date,id:post.id},[matched],review).verdict,'duplicate');
});
test('live reviewer prompt and structured result use same correction',async()=>{
 let prompt;
 const result=await reviewNovelty({candidate,history:[matched],apiKey:'fixture',fetchImpl:async(_,opts)=>{
   prompt=JSON.parse(opts.body).messages[0].content;
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({verdict:'duplicate',matchedId:review.matchedId,reason:'Both mention individuality.'})}}]});
 }});
 assert.match(prompt,/different subjects and claims/);
 assert.equal(result.verdict,'original');
});
test('re-review excludes only its exact rejected copy and keeps other rejected concepts',()=>{
 const other={...review,rejectedDraft:{...draft,caption:'A different rejected idea.'}};
 const archive=combinedHistory([post,matched],[],[],[review,other]);
 const h=historyFor(candidate,archive);
 assert.equal(h.length,2);
 assert.ok(h.some(p=>p.status==='rejected'&&p.caption===other.rejectedDraft.caption));
 assert.equal(historyDigest(candidate,combinedHistory([post,matched],[],[],[review])),historyDigest(candidate,[matched]));
});
test('recover the exact known false-positive test without paid calls or changing prior decision',async()=>{
 const root=await mkdtemp(join(tmpdir(),'mpw-recover-'));
 try{
  await mkdir(join(root,'content'));
  const write=(name,obj)=>writeFile(join(root,'content',name+'.json'),JSON.stringify(obj));
  const read=name=>readFile(join(root,'content',name+'.json'),'utf8').then(JSON.parse);
  const old={...review,historyHash:historyDigest(candidate,[matched]),creativeHash:creativeDigest(candidate)};
  const req={date:post.date,slotId:post.id,ownerLogin:'jdcalaway',recovery:{creativeHash:old.creativeHash,historyHash:old.historyHash,matchedId:old.matchedId}};
  await writeFile(join(root,'config.json'),JSON.stringify({approverLogin:'jdcalaway',timezone:'America/Los_Angeles',business:{website:'mobilepetworks.com'}}));
  await write('calendar',{posts:[matched,post]});await write('copy-ledger',{attempts:[old],reviews:[old]});await write('manual-test-request',req);
  await write('calendar',{posts:[matched,genuine,post]});
  await assert.rejects(recoverTestDraft({root,today:post.date}),/history changed/);
  await write('calendar',{posts:[matched,post]});
  const saved=await recoverTestDraft({root,today:post.date});
  assert.equal(saved.caption,draft.caption);
  assert.equal(saved.noveltyReview.method,'corrected-ai-review');
  assert.equal((await read('copy-ledger')).reviews[0].verdict,'duplicate');
  assert.equal((await read('copy-ledger')).adjudications.length,1);
  await recoverTestDraft({root,today:post.date});
  assert.equal((await read('copy-ledger')).adjudications.length,1);
  const applied=await applyTestDraft({root,today:post.date});
  assert.equal(applied.caption,draft.caption);
  assert.equal(applied.issueNumber,null);
  assert.equal(receiptHoldReason(applied,combinedHistory([matched,applied],[saved],[old],[old])),null);
 }finally{await rm(root,{recursive:true,force:true});}
});
