// Owner-triggered extra post, separate from the daily calendar. No stock copy,
// pre-selected asset, separate budget, or approval bypass.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT,nowLocalString} from './lib/util.mjs';
import {slotId,revision,combinedHistory,creativeDigest,historyDigest,historyFor,makeReceipt,receiptHoldReason} from './lib/concept-policy.mjs';
import {copyBlock,validateCopy} from './lib/fresh-copy.mjs';
import {reviewBlock,correctKnownFalsePositive} from './lib/novelty-review.mjs';

const read=async(root,name,fallback)=>{try{return JSON.parse(await readFile(join(root,'content',name+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT'&&fallback!==undefined)return fallback;throw e;}};
const save=async(root,cal)=>writeFile(join(root,'content/calendar.json'),JSON.stringify(cal,null,2)+'\n');
const config=async root=>JSON.parse(await readFile(join(root,'config.json'),'utf8'));
export function makeTestSlot(now) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(now)) throw new Error('Invalid test time.');
  const date=now.slice(0,10),id='test-'+date;
  return {id,slotId:id,date,isTest:true,copyRevision:1,time:now.slice(11,16),datetimeLocal:now,
    pillar:'transformation',pillarLabel:'Transformation',caption:'',graphicText:'',
    hashtags:'#MobilePetWorks #MobileDogGrooming #DogGrooming #BeforeAndAfter #GroomingTransformation #TriCities #TriCitiesDogs',
    prefersPhoto:true,freshCopy:false,awaitingCopy:true,image:null,imageUrl:null,issueNumber:null,status:'planned'};
}
export async function createTestSlot({root=ROOT,now,ownerRequest=false}={}) {
  const cfg=await config(root);now ||= nowLocalString(cfg.timezone);
  const slot=makeTestSlot(now);
  if(ownerRequest){
    const req=await read(root,'manual-test-request');
    if(req.date!==slot.date||req.slotId!==slot.id||req.ownerLogin!==cfg.approverLogin||req.extraReview!==true)
      throw Error('Manual test request is missing, expired or not for the configured owner.');
    slot.ownerExtraReview=true;
    slot.creativeBrief=String(req.creativeBrief||'').slice(0,900);
  }
  const cal=await read(root,'calendar');
  const existing=cal.posts.find(p=>p.id===slot.id);
  if(existing){
    if(!existing.isTest)throw Error('Test identity is already in use.');
    return existing; // One manual test per day, never overwrite a prior approval.
  }
  const ledger=await read(root,'copy-ledger',{attempts:[],reviews:[]});
  const blocked=copyBlock(ledger.attempts,slot.date,slot.date,1,slot.id)||
    reviewBlock(ledger.reviews||[],slot.date,slot.date,slot.id,slot.ownerExtraReview===true);
  if(blocked)throw Error(blocked+' No test slot created; existing budgets apply.');
  cal.posts.push(slot);
  await save(root,cal);
  return slot;
}
// Recover only the exact, previously validated test draft and original AI
// decision on the exact same archive. Retain the paid rejection in the ledger;
// record the separate deterministic correction. No new API requests or budgets.
export async function recoverTestDraft({root=ROOT,today}={}) {
  const cfg=await config(root);today ||= nowLocalString(cfg.timezone).slice(0,10);
  const req=await read(root,'manual-test-request');
  if(req.date!==today||req.slotId!=='test-'+today||req.ownerLogin!==cfg.approverLogin||!req.recovery)
    throw Error('Exact dated owner recovery request required.');
  const cal=await read(root,'calendar');
  const post=cal.posts.find(p=>p.isTest&&p.id===req.slotId);
  const ledger=await read(root,'copy-ledger');
  const drafts=await read(root,'fresh-copy',[]);
  const saved=drafts.find(d=>slotId(d)===req.slotId&&revision(d)===revision(post||{}));
  if(saved) {
    if(saved.noveltyReview?.creativeHash!==req.recovery.creativeHash||
       receiptHoldReason({...post,...saved,graphicText:saved.headline},combinedHistory(cal.posts,drafts,ledger.attempts,ledger.reviews),saved.noveltyReview))
      throw Error('Existing test draft differs or has stale review.');
    return saved;
  }
  if(!post||post.status!=='planned'||post.issueNumber||post.image||post.caption)
    throw Error('Recovery requires an untouched planned test slot.');
  const old=ledger.reviews.find(a=>slotId(a)===req.slotId&&a.status==='rejected'&&a.verdict==='duplicate'&&
    a.creativeHash===req.recovery.creativeHash&&a.historyHash===req.recovery.historyHash&&
    a.matchedId===req.recovery.matchedId&&revision(a)===revision(post));
  if(!old?.rejectedDraft)throw Error('Original rejected review not found.');
  // Scene is not used by this real-media transformation and was not retained in
  // old rejectedDraft fields. The caption/headline/topic/supportLines stay exact.
  const draft={...old.rejectedDraft,scene:'Real-media transformation; no generated illustration requested.'};
  const candidate={...post,...draft,graphicText:draft.headline};
  const archive=combinedHistory(cal.posts,drafts,ledger.attempts,ledger.reviews);
  if(creativeDigest(candidate)!==old.creativeHash||historyDigest(candidate,archive)!==old.historyHash)
    throw Error('Creative or reviewed history changed; a new review is required.');
  const result=correctKnownFalsePositive(candidate,archive,old);
  if(result.verdict!=='original'||!result.correction)throw Error('Rejection is not a proven known false positive.');
  validateCopy(draft,post,historyFor(candidate,archive),cfg.business);
  const receipt={...makeReceipt(candidate,archive),method:'corrected-ai-review',correction:result.correction};
  const savedDraft={...draft,noveltyReview:receipt,date:today,slotId:post.id,isTest:true,
    pillar:post.pillar,revision:revision(post),model:old.model,createdAt:new Date().toISOString()};
  ledger.adjudications ||= [];
  ledger.adjudications.push({date:today,slotId:post.id,revision:revision(post),creativeHash:receipt.creativeHash,
    historyHash:receipt.historyHash,method:receipt.method,correction:result.correction,
    reason:result.reason,ownerRequest:true,reviewedAt:receipt.reviewedAt});
  drafts.push(savedDraft);
  await writeFile(join(root,'content/copy-ledger.json'),JSON.stringify(ledger,null,2)+'\n');
  await writeFile(join(root,'content/fresh-copy.json'),JSON.stringify(drafts,null,2)+'\n');
  return savedDraft;
}
export async function applyTestDraft({root=ROOT,today}={}) {
  const cfg=await config(root);today ||= nowLocalString(cfg.timezone).slice(0,10);
  const cal=await read(root,'calendar');
  const post=cal.posts.find(p=>p.isTest&&p.id==='test-'+today);
  if(!post)throw Error('No manual test slot.');
  if(['posted','skipped'].includes(post.status))return post;
  const drafts=await read(root,'fresh-copy',[]);
  const ledger=await read(root,'copy-ledger',{attempts:[],reviews:[]});
  const d=drafts.find(d=>slotId(d)===slotId(post)&&d.date===post.date&&d.pillar===post.pillar&&revision(d)===revision(post));
  if(!d)throw Error('No reviewed fresh test draft; nothing will publish.');
  const candidate={...post,caption:d.caption,graphicText:d.headline,topic:d.topic,
    freshScene:d.scene,postFormat:d.postFormat,supportLines:d.supportLines,noveltyReview:d.noveltyReview,
    freshCopy:true,awaitingCopy:false};
  const hold=receiptHoldReason(candidate,combinedHistory(cal.posts,drafts,ledger.attempts,ledger.reviews));
  if(hold)throw Error(hold+' Nothing will publish.');
  if(post.status!=='planned'||post.issueNumber||post.image){
    if(creativeDigest(post)!==creativeDigest(candidate))throw Error('Test media or approval already exists; explicit revision required.');
    post.noveltyReview=d.noveltyReview;
  }else Object.assign(post,candidate);
  await save(root,cal);
  return post;
}
export async function verifyTestPost({root=ROOT,today}={}) {
  const cfg=await config(root);today ||= nowLocalString(cfg.timezone).slice(0,10);
  const cal=await read(root,'calendar');
  const post=cal.posts.find(p=>p.isTest&&p.id==='test-'+today);
  if(post?.status==='posted'||post?.status==='skipped')return post;
  if(post?.status!=='pending_approval'||!post.issueNumber||!post.image)throw Error('Manual test approval was not created.');
  const drafts=await read(root,'fresh-copy',[]);
  const ledger=await read(root,'copy-ledger',{attempts:[],reviews:[]});
  const hold=receiptHoldReason(post,combinedHistory(cal.posts,drafts,ledger.attempts,ledger.reviews));
  if(hold)throw Error(hold);
  return post;
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const actions={'--create':createTestSlot,'--recover':recoverTestDraft,'--apply':applyTestDraft,'--verify':verifyTestPost};
  const action=actions[process.argv[2]];
  if(!action)throw Error('Use --create, --recover, --apply or --verify.');
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!=='jdcalaway/mpw-autoposter'||process.env.GITHUB_REF!=='refs/heads/main')throw Error('Run the owner-triggered test workflow on main.');
  action({ownerRequest:process.argv.includes('--owner-request')}).then(post=>console.log(post.id+': '+post.status+(post.issueNumber?' (approval #'+post.issueNumber+')':'')+'. Owner approval required.')).catch(e=>{console.error(e.message);process.exitCode=1;});
}
