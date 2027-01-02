import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT} from '../scripts/lib/util.mjs';
import {writeFreshCopy,validateCopy,copyBlock,withApplyLink} from '../scripts/lib/fresh-copy.mjs';
import {generateCopy} from '../scripts/generate-copy.mjs';
const reviewer=async()=>({verdict:'original',matchedId:'',reason:'Distinct idea.'});
const post={id:'2026-10-20',date:'2026-10-20',pillar:'tip',status:'planned',awaitingCopy:true};
const draft={postFormat:'question',supportLines:['A little more brushing?','A new appointment routine?','What would you like to ask?'],caption:'Bring your grooming questions to your next appointment. We can talk through a routine that fits your dog.',headline:'A routine for your dog',topic:'Planning a personal grooming routine',scene:'A thoughtful dog beside a calendar in a warm illustration'};
async function fixture(fn){const root=await mkdtemp(join(tmpdir(),'mpw-copy-'));try{await mkdir(join(root,'content'));await writeFile(join(root,'config.json'),JSON.stringify({business:{name:'Mobile Pet Works'},timezone:'America/Los_Angeles'}));await writeFile(join(root,'content/calendar.json'),JSON.stringify({posts:[post]}));await fn(root);}finally{await rm(root,{recursive:true,force:true});}}
test('writer uses structured output and history, rejects duplicates and incomplete responses',async()=>{
 let body;
 const good=await writeFreshCopy({post,history:[],business:{name:'Mobile Pet Works'},apiKey:'fixture',fetchImpl:async(url,options)=>{body=JSON.parse(options.body);return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(draft)}}]});}});
 assert.equal(good.caption,draft.caption);assert.equal(body.store,false);assert.equal(body.response_format.json_schema.strict,true);
 assert.throws(()=>validateCopy({...draft,caption:draft.caption+'\n\nGroomed by Kris ✂️'},post,[]),/verified media record/);
 assert.throws(()=>validateCopy(draft,post,[{id:'old',date:'2026-01-01',status:'posted',caption:draft.caption}]),/already used/);
 await assert.rejects(writeFreshCopy({post,history:[],business:{},apiKey:'fixture',fetchImpl:async()=>Response.json({choices:[{finish_reason:'length'}]})}),/complete draft/);
});
test('successful writing checkpoints before request and reruns reuse the saved draft',async()=>fixture(async root=>{
 let requests=0,checkpoints=0;
 const args={root,today:post.date,apiKey:'fixture',reviewer,checkpoint:async()=>{checkpoints++;},writer:async()=>{assert.ok(checkpoints);requests++;return draft;}};
 await generateCopy(args);await generateCopy(args);assert.equal(requests,1);
 assert.equal(JSON.parse(await readFile(join(root,'content/fresh-copy.json')))[0].date,post.date);
}));
test('checkpoint failure makes no API request; API failure holds without old-caption fallback',async()=>fixture(async root=>{
 let requests=0;
 await assert.rejects(generateCopy({root,today:post.date,apiKey:'fixture',checkpoint:async()=>{throw Error('push failed');},writer:async()=>{requests++;}}),/push failed/);assert.equal(requests,0);
 await rm(join(root,'content/copy-ledger.json'));
 const args={root,today:post.date,apiKey:'fixture',checkpoint:async()=>{},writer:async()=>{requests++;throw Error('temporary failure');}};
 await assert.rejects(generateCopy(args),/held/);await assert.rejects(generateCopy(args),/Already attempted/);assert.equal(requests,1);assert.deepEqual(JSON.parse(await readFile(join(root,'content/fresh-copy.json'))),[]);
}));
test('limits bound writing calls and do not reset on reruns',()=>{
 assert.ok(copyBlock(Array.from({length:4},(_,i)=>({day:post.date,date:`other${i}`})),post.date,post.date));
 assert.ok(copyBlock([{day:post.date,date:post.date}],post.date,post.date));
});
test('calendar starts empty, loads date-specific writing, and preserves it on rebuild',async()=>fixture(async root=>{
 await cp(join(ROOT,'scripts'),join(root,'scripts'),{recursive:true});
 await cp(join(ROOT,'content/pillars.json'),join(root,'content/pillars.json'));
 await writeFile(join(root,'package.json'),'{"type":"module"}');
 const run=()=>execFileSync(process.execPath,[join(root,'scripts/generate-calendar.mjs'),'--start',post.date,'--days','2'],{cwd:root});
 run();let cal=JSON.parse(await readFile(join(root,'content/calendar.json')));assert.equal(cal.posts[0].caption,'');assert.equal(cal.posts[0].awaitingCopy,true);
 await writeFile(join(root,'content/fresh-copy.json'),JSON.stringify([{...draft,date:post.date,pillar:cal.posts[0].pillar}]));
 run();run();cal=JSON.parse(await readFile(join(root,'content/calendar.json')));assert.equal(cal.posts[0].caption,draft.caption);assert.equal(cal.posts[0].freshCopy,true);assert.equal(cal.posts[0].awaitingCopy,false);
}));
test('booking posts must ask to book, stay on pillar and avoid recent themes',()=>{
 const business={name:'Mobile Pet Works',website:'mobilepetworks.com',phone:'(509) 591-5913'};
 const booking={id:'2026-11-20',date:'2026-11-20',pillar:'booking'};
 const base={postFormat:'punchline',supportLines:['one','two','three'],headline:'The salon comes to you',topic:'Skipping the drive to the groomer',scene:'A van in a driveway'};
 const ask={...base,caption:'Lint rollers handle the couch. We will handle the dog. Ask about your next appointment at mobilepetworks.com.'};
 assert.equal(validateCopy(ask,booking,[],business).caption,ask.caption);
 assert.equal(validateCopy({...ask,caption:'Your dog has an appointment. Text (509) 591-5913 to ask about availability.'},booking,[],business).postFormat,'punchline');
 assert.throws(()=>validateCopy({...base,caption:'Ever find dog fur in your shoes? Share your tips below!'},booking,[],business),/website or phone/);
 assert.throws(()=>validateCopy({...ask,caption:ask.caption+' Share your tips below!'},booking,[],business),/comments instead/);
 assert.throws(()=>validateCopy({...base,postFormat:'checklist',caption:ask.caption},booking,[],business),/assigned format/);
 const bts={id:'2026-11-19',date:'2026-11-19',pillar:'bts'};
 assert.throws(()=>validateCopy({...ask,postFormat:'question',topic:'Hiring groomers: a close look at mobile life'},bts,[],business),/Hiring content/);
 const fur=[{date:'2026-11-11',topic:'Unexpected places dog fur ends up around the house'},{date:'2026-11-12',topic:'Unexpected dog fur hideouts around your home'},{date:'2026-11-17',topic:'The invisible places dog fur loves to hide'}];
 assert.equal(validateCopy({...ask,topic:'Everyday tricks to manage dog fur between grooming'},booking,fur,business).caption,ask.caption); // keywords are advisory
 const unique=[{date:'2026-11-08',topic:'Unique coats need unique care'},{date:'2026-11-09',topic:'What makes each pup unique'},{date:'2026-11-10',topic:'Unique personalities on the table'}];
 assert.equal(validateCopy({...ask,topic:'The unique joys of a driveway groom'},booking,unique,business).caption,ask.caption);
 assert.equal(validateCopy({...ask,topic:'Fur on the couch again'},booking,fur.slice(0,2),business).caption,ask.caption);
});
test('hiring posts must be direct job ads with the confirmed pay and the form link',()=>{
 const hiring={pay:'40% commission plus tips',applyUrl:'https://docs.google.com/forms/d/e/TESTFORM/viewform'};
 const biz={name:'Mobile Pet Works',website:'mobilepetworks.com',phone:'(509) 591-5913',hiring};
 const hp={id:'2026-11-28',date:'2026-11-28',pillar:'hiring',status:'planned',awaitingCopy:true};
 const ad={postFormat:'job_ad',supportLines:['40% commission plus tips','Full-time, grooming Monday to Saturday','Apply online: link in the post'],
  caption:`Mobile Pet Works is hiring a full-time mobile dog groomer in the Tri-Cities.\n\nPay: 40% commission plus tips.\nSchedule: grooming Monday to Saturday.\n\nApply here, with photos of recent grooms: ${hiring.applyUrl}`,
  headline:'Mobile dog groomer wanted',topic:'Full-time mobile groomer opening with commission pay',scene:'A clean grooming van parked outside a Tri-Cities home'};
 assert.equal(validateCopy(ad,hp,[],biz),ad);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption.replace(hiring.applyUrl,'')},hp,[],biz),/form link/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption.replace('Pay: 40% commission','Pay: commission')},hp,[],biz),/state the pay/);
 assert.throws(()=>validateCopy({...ad,caption:'Love working with dogs? '+ad.caption},hp,[],biz),/open with the role/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption+'\nTag a groomer friend below!'},hp,[],biz),/engagement/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption+'\nMedical included.'},hp,[],biz),/benefit/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption.replace('40%','up to 40%')},hp,[],biz),/flat rate/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption+'\n1 week of paid time off after one year.'},hp,[],biz),/time off or training/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption+'\nRange of breeds and coats (no training offered).'},hp,[],biz),/time off or training/);
 assert.throws(()=>validateCopy({...ad,caption:ad.caption+'\nYoung, energetic team!'},hp,[],biz),/personal traits/);
 // The form link is only allowed on hiring posts.
 const bp={id:'2026-11-29',date:'2026-11-29',pillar:'booking',status:'planned',awaitingCopy:true};
 const book={...ad,postFormat:'punchline',caption:`Book at mobilepetworks.com ${hiring.applyUrl}`,topic:'Weekend booking reminder',headline:'Book your groom'};
 assert.throws(()=>validateCopy(book,bp,[],biz),/external link/);
});
test('a job ad that leaves out the form address gets it added, not rejected',async()=>{
 const hiring={pay:'40% commission plus tips',applyUrl:'https://docs.google.com/forms/d/e/TESTFORM/viewform'};
 const biz={name:'Mobile Pet Works',website:'mobilepetworks.com',phone:'(509) 591-5913',hiring};
 const hp={id:'2026-12-21',date:'2026-12-21',pillar:'hiring',status:'planned',awaitingCopy:true};
 // Wording close to the Dec 21 drafts that were rejected three times for the missing link.
 const noLink={postFormat:'job_ad',supportLines:['40% commission plus tips','Full-time, Monday to Saturday','Apply online: short form link'],
  caption:"We're seeking a seasoned Mobile Dog Groomer to join our Tri-Cities team! You'll groom Monday through Saturday and earn 40% commission plus tips. Requirements include 2+ years of grooming experience and a valid Washington driver's license. Apply online now with our short form.",
  headline:'Hiring Mobile Dog Groomer in Tri-Cities, WA',topic:'Hiring groomers: Mobile Dog Groomer role in Tri-Cities, WA',scene:'A clean grooming van parked outside a Tri-Cities home'};
 const fetchImpl=async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(noLink)}}]});
 const written=await writeFreshCopy({post:hp,history:[],business:biz,apiKey:'fixture',fetchImpl});
 assert.ok(written.caption.startsWith(noLink.caption));
 assert.ok(written.caption.endsWith(`Apply here: ${hiring.applyUrl}`));
 // A caption that already has the link is left alone, and other pillars never get it.
 const withLink={...noLink,caption:`${noLink.caption} ${hiring.applyUrl}`};
 assert.equal(withApplyLink(withLink,hp,biz),withLink);
 assert.equal(withApplyLink(noLink,{...hp,pillar:'booking'},biz),noLink);
});
test('a job ad that leaves out the pay gets the pay line added ahead of the form link',()=>{
 const hiring={pay:'40% commission plus tips',applyUrl:'https://docs.google.com/forms/d/e/TESTFORM/viewform'};
 const biz={name:'Mobile Pet Works',website:'mobilepetworks.com',phone:'(509) 591-5913',hiring};
 const hp={id:'2026-12-21',date:'2026-12-21',pillar:'hiring',status:'planned',awaitingCopy:true};
 // Wording close to the Dec 20 try that was rejected for leaving out the pay.
 const noPay={postFormat:'job_ad',supportLines:['40% commission plus tips','Full-time, Monday to Saturday','Apply online: short form link'],
  caption:`Take your grooming craft to the road with Mobile Pet Works! Work full-time Monday to Saturday in a fully equipped van. We need 2+ years of experience and a valid Washington driver's license. Ready to hit the road? Apply online with our short form today: ${hiring.applyUrl}`,
  headline:'Hiring Mobile Dog Groomer in Tri-Cities, WA',topic:'Hiring groomers: Mobile Dog Groomer role in Tri-Cities, WA',scene:'A clean grooming van parked outside a Tri-Cities home'};
 assert.throws(()=>validateCopy(noPay,hp,[],biz),/state the pay/);
 const fixed=withApplyLink(noPay,hp,biz);
 assert.ok(fixed.caption.includes('Pay: 40% commission plus tips.'));
 assert.ok(fixed.caption.indexOf('Pay:')<fixed.caption.indexOf(hiring.applyUrl));
 assert.ok(fixed.caption.trimEnd().endsWith(hiring.applyUrl));
 // Missing both: pay, then the link, still ending on how to apply.
 const neither=withApplyLink({...noPay,caption:'Mobile Pet Works is hiring a mobile dog groomer in the Tri-Cities. Apply with our short form.'},hp,biz);
 assert.ok(neither.caption.endsWith(`Pay: 40% commission plus tips.\n\nApply here: ${hiring.applyUrl}`));
 // Booking posts are never touched.
 assert.equal(withApplyLink(noPay,{...hp,pillar:'booking'},biz),noPay);
});
test('hiring facts reach the writer only for hiring posts',async()=>{
 const biz={name:'Mobile Pet Works',hiring:{pay:'40% commission plus tips'}};
 const seen=[];const fetchImpl=async(url,options)=>{seen.push(JSON.parse(JSON.parse(options.body).messages[1].content));return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(draft)}}]});};
 await writeFreshCopy({post,history:[],business:biz,apiKey:'fixture',fetchImpl});
 assert.equal(seen[0].hiringFacts,null);assert.equal(seen[0].business.hiring,undefined);
 await assert.rejects(writeFreshCopy({post:{...post,pillar:'hiring'},history:[],business:biz,apiKey:'fixture',fetchImpl}));
 assert.deepEqual(seen[1].hiringFacts,biz.hiring);
});
test('a job ad may repeat an earlier job ad, but nothing else may repeat it',()=>{
 const hiring={pay:'40% commission plus tips',applyUrl:'https://docs.google.com/forms/d/e/TESTFORM/viewform'};
 const biz={name:'Mobile Pet Works',website:'mobilepetworks.com',phone:'(509) 591-5913',hiring};
 const caption=`Mobile Pet Works is hiring a full-time mobile dog groomer in the Tri-Cities, WA. You'll work Monday to Saturday, grooming one dog at a time in our fully equipped van at clients' homes. You'll earn 40% commission plus tips. Requirements: 2+ years of grooming experience and a valid Washington driver's license. Apply online: ${hiring.applyUrl}`;
 const lastAd={id:'2026-11-23',date:'2026-11-23',pillar:'hiring',status:'posted',postFormat:'job_ad',caption,graphicText:'Join Our Team as a Mobile Dog Groomer in the Tri-Cities',topic:'Hiring groomers: Mobile Dog Groomer role in Tri-Cities, WA',mediaHashes:['card']};
 const ad={postFormat:'job_ad',supportLines:['40% commission plus tips','Full-time, Monday to Saturday','Apply online: link in the post'],caption,headline:lastAd.graphicText,topic:lastAd.topic,scene:'A clean grooming van parked outside a Tri-Cities home'};
 const hp={id:'2026-11-30',date:'2026-11-30',pillar:'hiring',status:'planned',awaitingCopy:true};
 // Same caption, headline and topic as last week's job ad: allowed (the Nov 28 and Nov 30 holds).
 assert.equal(validateCopy(ad,hp,[lastAd],biz),ad);
 // A job ad still can't reuse wording from a non-hiring post.
 const booking={id:'2026-11-27',date:'2026-11-27',pillar:'booking',status:'posted',postFormat:'punchline',caption:'Book at mobilepetworks.com',graphicText:lastAd.graphicText,topic:'Booking'};
 assert.throws(()=>validateCopy(ad,hp,[booking],biz),/Graphic wording already used/);
 // And a non-job-ad post can't copy the job ad.
 const bp={id:'2026-12-01',date:'2026-12-01',pillar:'booking',status:'planned',awaitingCopy:true};
 assert.throws(()=>validateCopy({...ad,postFormat:'punchline'},bp,[lastAd],biz));
});
test('every draft held for Nov 28 and Nov 30 passes now',async()=>{
 const {posts}=JSON.parse(await readFile(join(ROOT,'content/calendar.json'),'utf8'));
 const {attempts}=JSON.parse(await readFile(join(ROOT,'content/copy-ledger.json'),'utf8'));
 const cfg=JSON.parse(await readFile(join(ROOT,'config.json'),'utf8'));
 const held=attempts.filter(a=>['2026-11-28','2026-11-30'].includes(a.date)&&a.status==='rejected'&&a.rejectedDraft);
 assert.ok(held.length>=6);
 for(const a of held){
  const post=posts.find(p=>p.date===a.date&&p.pillar==='hiring');
  const draft={...a.rejectedDraft,postFormat:'job_ad',supportLines:['40% commission plus tips','Full-time, Monday to Saturday','Apply online: link in the post'],scene:'A clean grooming van parked outside a Tri-Cities home'};
  const history=posts.filter(p=>p.date<a.date);
  assert.doesNotThrow(()=>validateCopy(draft,post,history,cfg.business),`${a.date}: ${a.reason}`);
 }
});
test('a refused writing request records OpenAI\'s error code and nothing else from the reply',async()=>{
 const biz={name:'Mobile Pet Works'};
 const quota=async()=>new Response(JSON.stringify({error:{code:'insufficient_quota',message:'You exceeded your current quota, please check your plan and billing details.'}}),{status:429});
 await assert.rejects(writeFreshCopy({post,history:[],business:biz,apiKey:'fixture',fetchImpl:quota}),e=>e.status===429&&e.apiCode==='insufficient_quota'&&/HTTP 429 \(insufficient_quota\)/.test(e.message)&&!/billing details/.test(e.message));
 const odd=async()=>new Response('not json',{status:429});
 await assert.rejects(writeFreshCopy({post,history:[],business:biz,apiKey:'fixture',fetchImpl:odd}),e=>e.apiCode===null&&/HTTP 429;/.test(e.message));
 const junk=async()=>new Response(JSON.stringify({error:{code:'see https://evil.example now'}}),{status:429});
 await assert.rejects(writeFreshCopy({post,history:[],business:biz,apiKey:'fixture',fetchImpl:junk}),e=>e.apiCode===null);
});
test('writing requests use the supported model with reasoning off',async()=>{
 const seen=[];const fetchImpl=async(url,options)=>{seen.push(JSON.parse(options.body));return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(draft)}}]});};
 await writeFreshCopy({post,history:[],business:{name:'Mobile Pet Works'},apiKey:'fixture',fetchImpl}).catch(()=>{});
 assert.equal(seen[0].model,'gpt-6-luna');assert.equal(seen[0].reasoning_effort,'none');
});
