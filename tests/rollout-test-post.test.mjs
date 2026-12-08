import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {ROOT} from '../scripts/lib/util.mjs';
import {isJobAd,historyFor,combinedHistory,historyId,makeReceipt,receiptHoldReason,knownHook,slotId,creativeDigest,testApprovalToken} from '../scripts/lib/concept-policy.mjs';
import {contentHoldReason} from '../scripts/lib/content-policy.mjs';
import {copyBlock,writeFreshCopy} from '../scripts/lib/fresh-copy.mjs';
import {reviewBlock,reviewNovelty} from '../scripts/lib/novelty-review.mjs';
import {nextFormat} from '../scripts/lib/post-formats.mjs';
import {makeTestSlot,createTestSlot,applyTestDraft,verifyTestPost} from '../scripts/prepare-test.mjs';
import {generateCopy} from '../scripts/generate-copy.mjs';
import {mediaStem} from '../scripts/lib/images.mjs';

const date='2026-12-09',now=date+'T15:24:00';
const scheduled={id:date,date,pillar:'transformation',status:'planned',caption:'A simple morning groom.',graphicText:'Morning groom',freshCopy:true,postFormat:'punchline',topic:'Morning appointment',supportLines:['A','B','C']};
const draft={caption:'A haircut involves choices about length and balance. Ask about an appointment at mobilepetworks.com.',headline:'Small decisions',topic:'Coat shaping decisions',scene:'A stylized dog illustration',postFormat:'question',supportLines:['First','Second','Third']};
const reviewer=async()=>({verdict:'original',matchedId:'',reason:'New specific idea'});
const legacy={id:'2026-09-12',date:'2026-09-12',status:'posted',pillar:'hiring',
 caption:'You’ve seen our vans around town. Ever pictured yourself working in one?\n\nMobile Pet Works is hiring groomers in the Tri-Cities. Call (509) 591-5913 to talk about the role.',
 graphicText:'Curious about mobile grooming?',imageSource:'illustration',mediaSource:'old-photo.jpg',mediaHashes:['real']};
const ad={id:date,date,pillar:'hiring',postFormat:'job_ad',caption:legacy.caption,graphicText:legacy.graphicText,imageSource:'graphic',mediaHashes:['card']};

test('actual Sept 12 legacy ad receives narrow hiring exception, not a story or cross-pillar post',async()=>{
 assert.equal(isJobAd(legacy),true);
 assert.equal(isJobAd({...legacy,postFormat:'mini_story'}),false);
 assert.equal(isJobAd({...legacy,caption:'Life in a van brings a new neighborhood each day.'}),false);
 assert.equal(isJobAd({...legacy,pillar:'transformation'}),false);
 assert.deepEqual(historyFor(ad,[legacy]),[]);
 assert.equal(contentHoldReason(ad,[legacy]),null);
 assert.match(contentHoldReason({...ad,mediaSource:'renamed.jpg',mediaHashes:['real']},[legacy]),/Media/);
 assert.match(contentHoldReason({...ad,pillar:'booking'},[legacy]),/Caption/);
 const story={...legacy,id:'story',caption:'A groomer spends the day driving between neighborhoods.',postFormat:'mini_story'};
 assert.equal(historyFor(ad,[legacy,story]).length,1);
 let payload;
 await reviewNovelty({candidate:ad,history:[legacy,story],apiKey:'fixture',fetchImpl:async(_,opts)=>{
  payload=JSON.parse(JSON.parse(opts.body).messages[1].content);
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({verdict:'original',matchedId:'',reason:'Job facts differ from a story'})}}]});
 }});
 assert.equal(payload.history.length,1);assert.equal(payload.history[0].id,historyId(story));
});
test('targeted guard catches the first live signature-ritual paraphrase',()=>{
 assert.equal(knownHook({caption:"When your dog’s groom is done, what's their go-to post-care move? Do they strut with pride, bounce for a quick play, or find a cozy spot to unwind?",graphicText:"What’s Your Dog’s Unique Move After a Groom?"}),'post-groom-behavior');
 assert.equal(knownHook({caption:'An occasional wag is sweet. A haircut is a set of careful decisions about coat length.',graphicText:'The craft of a groom'}),null);
});
test('format rotation ignores rejected candidates and writer explicitly plans new premises',async()=>{
 const rejected={date:'2026-12-08',postFormat:'question',status:'rejected'};
 assert.equal(nextFormat([rejected],date,'transformation'),nextFormat([],date,'transformation'));
 let payload;
 await writeFreshCopy({post:makeTestSlot(now),history:[],business:{},apiKey:'fixture',fetchImpl:async(_,opts)=>{
   payload=JSON.parse(opts.body);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(draft)}}]});
 }});
 assert.match(payload.messages[0].content,/invent at least six/);
 assert.match(payload.messages[0].content,/generic before-and-after confidence/);
 assert.match(payload.messages[0].content,/abandon each rejected premise/);
});
async function fixture(fn){
 const root=await mkdtemp(join(tmpdir(),'mpw-rollout-'));
 try{
  await mkdir(join(root,'content'));
  await writeFile(join(root,'config.json'),JSON.stringify({business:{website:'mobilepetworks.com'},timezone:'America/Los_Angeles'}));
  await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:[scheduled]}));
  await fn(root);
 }finally{await rm(root,{recursive:true,force:true});}
}
const read=(root,name)=>readFile(join(root,'content',name+'.json'),'utf8').then(JSON.parse);
const write=(root,name,value)=>writeFile(join(root,'content',name+'.json'),JSON.stringify(value));
test('test identity, receipts, history and generated asset stems are distinct',()=>{
 const extra=makeTestSlot(now);
 const normal={...scheduled,caption:draft.caption,graphicText:draft.headline,topic:draft.topic,postFormat:draft.postFormat,supportLines:draft.supportLines};
 const testDraft={...extra,...draft,graphicText:draft.headline};
 assert.equal(mediaStem(extra),'test-'+date);assert.equal(mediaStem(normal),date);
 assert.throws(()=>mediaStem({...extra,id:'../../bad'}),/Invalid test/);
 const archive=combinedHistory([normal],[{...draft,date,pillar:'transformation',revision:1,slotId:extra.id,isTest:true}]);
 assert.equal(archive.length,2);
 assert.equal(historyFor(testDraft,archive).length,1);
 assert.equal(historyFor(normal,archive).length,1);
 assert.equal(contentHoldReason(testDraft,[normal]),'Caption already used on '+date+'.');
 const r=makeReceipt(normal,[]);
 assert.equal(receiptHoldReason(testDraft,[],r),null); // advisory since Dec 8
 const future={...normal,id:'2026-12-10',date:'2026-12-10',status:'pending_approval'};
 assert.equal(historyFor(testDraft,[future]).length,1);
});
test('manual workflow writes and applies only the extra slot, not the normal scheduled draft',async()=>fixture(async root=>{
 const normalDraft={caption:scheduled.caption,headline:scheduled.graphicText,topic:scheduled.topic,postFormat:scheduled.postFormat,supportLines:scheduled.supportLines,date,pillar:'transformation',revision:1};
 await write(root,'fresh-copy',[normalDraft]);
 const slot=await createTestSlot({root,now});
 assert.equal(slot.id,'test-'+date);assert.equal(slot.caption,'');assert.equal(slot.image,null);
 await createTestSlot({root,now});
 assert.equal((await read(root,'calendar')).posts.length,2);
 let writes=0,reviews=0;
 await generateCopy({root,today:date,testOnly:true,apiKey:'fixture',checkpoint:async()=>{},writer:async({post,history})=>{
   writes++;assert.equal(post.id,slot.id);assert.ok(history.some(p=>slotId(p)===date));return draft;
 },reviewer:async()=>{reviews++;return reviewer();}});
 const saved=await read(root,'fresh-copy');assert.equal(saved.length,2);assert.equal(saved[1].slotId,slot.id);
 const post=await applyTestDraft({root,today:date});
 assert.equal(post.caption,draft.caption);assert.equal(post.image,null);assert.equal(post.awaitingCopy,false);
 assert.equal((await read(root,'calendar')).posts[0].caption,scheduled.caption);
 assert.equal(writes,1);assert.equal(reviews,1);
 await assert.rejects(verifyTestPost({root,today:date}),/approval was not created/);
 const ledger=await read(root,'copy-ledger');assert.equal(ledger.attempts[0].slotId,slot.id);assert.equal(ledger.reviews[0].slotId,slot.id);
 const cal=await read(root,'calendar');cal.posts[1]={...post,image:'images/reels/fresh.jpg',status:'pending_approval',issueNumber:123};
 await write(root,'calendar',cal);
 assert.equal((await verifyTestPost({root,today:date})).issueNumber,123);
 await generateCopy({root,today:date,testOnly:true,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>assert.fail('must not rewrite'),reviewer:async()=>assert.fail('valid receipt must not be charged again')});
 assert.equal((await applyTestDraft({root,today:date})).issueNumber,123);
}));
test('normal calendar does not load the manual test draft on the same date',async()=>fixture(async root=>{
 await cp(join(ROOT,'scripts'),join(root,'scripts'),{recursive:true});
 await cp(join(ROOT,'content/pillars.json'),join(root,'content/pillars.json'));
 await writeFile(join(root,'package.json'),'{"type":"module"}');
 const slot=await createTestSlot({root,now});
 await write(root,'fresh-copy',[{...draft,date,pillar:'transformation',revision:1,slotId:slot.id,isTest:true}]);
 const calendar=await read(root,'calendar');calendar.posts[0].pillarOverride='transformation';await write(root,'calendar',calendar);
 execFileSync(process.execPath,[join(root,'scripts/generate-calendar.mjs'),'--start',date,'--days','1'],{cwd:root});
 const normal=(await read(root,'calendar')).posts.find(p=>!p.isTest);
 assert.equal(normal.awaitingCopy,true);assert.equal(normal.caption,'');
}));
test('shared daily and monthly budgets prevent paid manual test, with per-slot accounting',async()=>fixture(async root=>{
 const id='test-'+date;
 const a=Array.from({length:3},()=>({date,day:'2026-12-08',status:'rejected'}));
 assert.match(copyBlock(a,date,date),/exhausted/);
 assert.equal(copyBlock(a,date,date,1,id),null);
 assert.match(reviewBlock(a,date,date),/exhausted/);
 assert.equal(reviewBlock(a,date,date,id),null);
 const full=Array.from({length:4},(_,i)=>({date:'2026-12-0'+(i+1),day:date,status:'complete'}));
 await write(root,'copy-ledger',{attempts:[],reviews:full});
 await assert.rejects(createTestSlot({root,now}),/Daily originality review limit/);
 assert.equal((await read(root,'calendar')).posts.length,1);
 assert.match(copyBlock(full,date,date,1,id),/Daily/);
}));

test('one specifically authorized test review beyond daily cap, not a general budget increase',()=>{
 const full=Array.from({length:4},(_,i)=>({date:'2026-12-0'+(i+1),day:date,status:'complete'}));
 const id='test-'+date;
 assert.equal(reviewBlock(full,date,date,id,true),null);
 assert.match(reviewBlock(full,date,date,id),/Daily/);
 assert.match(reviewBlock(full,date,date,date,true),/Daily/);
 assert.match(reviewBlock(full,date,'2026-12-08','test-2026-12-08',false) || 'not blocked',/not blocked/);
 assert.match(reviewBlock([...full,{date,day:date,slotId:id,ownerExtra:true,status:'requesting'}],date,date,id,true),/Daily/);
 const monthly=Array.from({length:100},(_,i)=>({date:'other'+i,day:'2026-12-01'}));
 assert.match(reviewBlock(monthly,date,date,id,true),/Monthly/);
});
test('manual approval command binds the exact reviewed test creative and media',()=>{
 const post={...makeTestSlot(now),caption:draft.caption,graphicText:draft.headline,noveltyReview:makeReceipt({...makeTestSlot(now),...draft,graphicText:draft.headline},[]),mediaHashes:['xyz'],imageUrl:'https://example.test/image'};
 const token=testApprovalToken(post);
 assert.match(token,/^[a-f0-9]{64}$/);
 assert.notEqual(testApprovalToken({...post,caption:post.caption+' Different.'}),token);
 assert.notEqual(testApprovalToken({...post,imageUrl:'https://example.test/other'}),token);
 assert.equal(testApprovalToken({...post,isTest:false}),null);
});
