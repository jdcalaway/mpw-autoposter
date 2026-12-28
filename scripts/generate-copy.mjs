import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {ROOT,todayLocal,addDays} from './lib/util.mjs';
import {writeFreshCopy,copyBlock,MODEL} from './lib/fresh-copy.mjs';
import {combinedHistory,historyFor,creativeDigest,historyDigest,conceptHoldReason,receiptHoldReason,makeReceipt,flaggedReceipt,reviewWarning,slotId,revision} from './lib/concept-policy.mjs';
import {reviewNovelty,reviewBlock,REVIEW_MODEL,REVIEW_LIMITS} from './lib/novelty-review.mjs';
const read=async(root,path,fallback)=>{try{return JSON.parse(await readFile(join(root,path),'utf8'));}catch(e){if(e.code==='ENOENT'&&fallback!==undefined)return fallback;throw e;}};
const candidateFor=(post,draft)=>({...post,...draft,copyRevision:revision(post),graphicText:draft.headline});
const rejectedFields=d=>({caption:d.caption,headline:d.headline??d.graphicText,topic:d.topic,postFormat:d.postFormat,supportLines:d.supportLines});
function rejected(reason,draft){const e=new Error(reason);e.code='CONTENT_REJECTED';e.rejectedDraft=rejectedFields(draft);return e;}

export async function generateCopy({root=ROOT,apiKey,today,checkpoint,writer=writeFreshCopy,reviewer=reviewNovelty,testOnly=false}) {
 const cfg=await read(root,'config.json');today ||= todayLocal(cfg.timezone);
 const cal=await read(root,'content/calendar.json');
 const ledger=await read(root,'content/copy-ledger.json',{attempts:[]});
 ledger.reviews ||= [];
 const drafts=await read(root,'content/fresh-copy.json',[]);
 const persist=async()=>{await writeFile(join(root,'content/copy-ledger.json'),JSON.stringify(ledger,null,2)+'\n');await writeFile(join(root,'content/fresh-copy.json'),JSON.stringify(drafts,null,2)+'\n');await checkpoint();};
 const history=()=>combinedHistory(cal.posts,drafts,ledger.attempts,ledger.reviews);
 const savedFor=post=>drafts.find(d=>slotId(d)===slotId(post)&&d.date===post.date&&d.pillar===post.pillar&&revision(d)===revision(post));
 const targets=cal.posts.filter(p=>!p.review&&!p.holiday&&(testOnly
   ? p.isTest&&p.date===today&&['planned','pending_approval'].includes(p.status)
   : !p.isTest&&p.date<=addDays(today,1)&&
     (p.status==='planned'&&p.date>=today||p.status==='pending_approval'&&p.date>=addDays(today,-1))))
   .sort((a,b)=>a.date.localeCompare(b.date));
 if(!targets.length) return;
 if(!apiKey||!checkpoint) throw new Error('Writing requires the existing API secret and durable checkpoints.');
 const unresolved=[];
 // The originality check is advisory. While another writing try is left, a
 // suspected repeat sends the writer back once; on the last try the draft is
 // kept and the concern is flagged on the approval issue for Jacob to judge.
 // A check that cannot run (limit reached, bad answer, API error) never holds a post.
 async function check(post,candidate,archive,final=true) {
   const local=conceptHoldReason(candidate,archive);
   if(local){ if(!final)throw rejected(local,candidate); return flaggedReceipt(candidate,archive,local.replace(/^Concept already used on/,'A similar idea ran on')); }
   const blocked=reviewBlock(ledger.reviews,post.date,today,slotId(post),testOnly&&post.ownerExtraReview===true,revision(post));
   if(blocked)return flaggedReceipt(candidate,archive,'The originality check did not run: '+blocked);
   const hash=creativeDigest(candidate), h=historyDigest(candidate,archive);
   const attempt={date:post.date,slotId:slotId(post),pillar:post.pillar,revision:revision(post),day:today,model:REVIEW_MODEL,status:'requesting',creativeHash:hash,historyHash:h};
   if(testOnly&&post.ownerExtraReview===true&&ledger.reviews.filter(a=>a.day===today).length>=REVIEW_LIMITS.perDay) attempt.ownerExtra=true;
   ledger.reviews.push(attempt);
   await persist(); // Charge the review budget durably BEFORE any external request.
   try {
     let result;
     try { result=await reviewer({candidate,history:archive,apiKey}); }
     catch(e) { attempt.status='held';attempt.reason=e.message; return flaggedReceipt(candidate,archive,'The originality check did not run: '+e.message); }
     attempt.verdict=result.verdict;
     attempt.matchedId=result.matchedId||'';
     attempt.reason=result.reason;
     if(result.correction)attempt.correction=result.correction;
     if(result.verdict==='original'){
       attempt.status='complete';
       return {...makeReceipt(candidate,archive),method:result.correction?'corrected-ai-review':'ai-review',...(result.correction?{correction:result.correction}:{})};
     }
     const warning=result.verdict==='duplicate'?reviewWarning(result.matchedId,result.reason):'The originality check was unsure: '+(result.reason||'no clear verdict.');
     if(result.verdict==='duplicate'&&!final){
       attempt.status='rejected';attempt.reason='Concept already used: '+result.reason;attempt.rejectedDraft=rejectedFields(candidate);
       throw rejected(attempt.reason,candidate);
     }
     attempt.status='flagged';attempt.reason=warning;
     return {...flaggedReceipt(candidate,archive,warning),method:'ai-review'};
   } finally {await persist();}
 }
 for(const post of targets){
  let complete=false, reason='No fresh draft created.';
  const saved=savedFor(post);
  if(saved){
   // Never silently rewrite an issued or media-resolved caption. Re-review the
   // exact saved creative; if it conflicts with the in-flight post, hold it.
   const candidate=candidateFor(post,saved);
   const frozen=post.status==='pending_approval'||(post.freshCopy&&post.image);
   if(frozen&&creativeDigest(post)!==creativeDigest(candidate)){
     unresolved.push(post.date+': Saved copy differs from approval/media; explicit revision required.');continue;
   }
   const archive=history();
   if(!receiptHoldReason(candidate,archive,saved.noveltyReview))continue;
   try {
     saved.noveltyReview=await check(post,candidate,archive);
     await persist();
   }catch(e){unresolved.push(post.date+': '+e.message);}
   continue;
  }
  if(post.status!=='planned'||post.image||post.issueNumber){
    unresolved.push(post.date+': Existing approval has no saved draft; explicit revision required.');continue;
  }
  // At most two passes this run; permanent write and review caps still apply.
  for(let pass=0;pass<2;pass++){
   // Only the writing limits stop a try; a used-up check limit just leaves the draft unchecked.
   const blocked=copyBlock(ledger.attempts,post.date,today,revision(post),slotId(post));
   if(blocked){reason=blocked;break;}
   const feedback=[...ledger.attempts,...ledger.reviews].filter(a=>slotId(a)===slotId(post)&&a.reason&&a.status!=='complete').map(a=>({reason:a.reason,draft:a.rejectedDraft}));
   const attempt={date:post.date,slotId:slotId(post),pillar:post.pillar,day:today,status:'requesting',model:MODEL,revision:revision(post)};
   ledger.attempts.push(attempt);await persist();
   try{
    const archive=history();
    const draft=await writer({post,history:historyFor(post,archive),business:cfg.business,apiKey,rejectionFeedback:feedback});
    const candidate=candidateFor(post,draft);
    // Last try for this run when no further writing try is allowed after this one.
    const final=pass===1||!!copyBlock(ledger.attempts.map(a=>a===attempt?{...a,status:'rejected'}:a),post.date,today,revision(post),slotId(post));
    const noveltyReview=await check(post,candidate,archive,final);
    drafts.push({...draft,noveltyReview,date:post.date,slotId:slotId(post),isTest:!!post.isTest,pillar:post.pillar,revision:revision(post),model:MODEL,createdAt:new Date().toISOString()});
    attempt.status='complete';complete=true;
   }catch(e){
    attempt.status=e.status===401?'auth_error':e.code==='CONTENT_REJECTED'?'rejected':'held';attempt.httpStatus=e.status||null;if(e.apiCode)attempt.apiCode=e.apiCode;
    reason=e.status?'Writing API HTTP '+e.status+(e.apiCode?' ('+e.apiCode+')':''):e.message;attempt.reason=reason;
    if(e.rejectedDraft)attempt.rejectedDraft=e.rejectedDraft;
    console.log(post.date+': fresh writing held ('+reason+').');
   }
   await persist();
   if(complete||attempt.status!=='rejected')break;
  }
  if(!complete)unresolved.push(post.date+': '+reason);
 }
 if(unresolved.length)throw new Error('Fresh writing held for '+unresolved.length+' post(s): '+unresolved.join('; '));
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!=='jdcalaway/mpw-autoposter'||process.env.GITHUB_REF!=='refs/heads/main') throw new Error('Run fresh writing in this repository’s main-branch workflow.');
 const git=args=>execFileSync('git',args,{cwd:ROOT,stdio:['ignore','pipe','pipe']});
 const checkpoint=async()=>{git(['add','--','content/fresh-copy.json','content/copy-ledger.json']);if(git(['diff','--cached','--name-only']).toString().trim())git(['commit','-m','Checkpoint fresh post writing [skip ci]']);git(['push','origin','HEAD:main']);};
 generateCopy({apiKey:process.env.OPENAI_API_KEY,checkpoint,testOnly:process.argv.includes('--test-only')}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
