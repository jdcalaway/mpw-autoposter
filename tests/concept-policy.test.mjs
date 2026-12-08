import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sameCopy,contentHoldReason } from '../scripts/lib/content-policy.mjs';
import { knownHook,conceptHoldReason,combinedHistory,historyFor,historyDigest,creativeDigest,makeReceipt,receiptHoldReason,originalityWarning,flaggedReceipt } from '../scripts/lib/concept-policy.mjs';
import { withCredit } from '../scripts/lib/groomers.mjs';
const historical=JSON.parse(await readFile(new URL('./fixtures/concept-history.json',import.meta.url)));
const [nov24,dec1,dec3,dec5]=historical;
const next={id:'next',date:'2027-04-05',pillar:'transformation',status:'planned',postFormat:'punchline'};
const unique=[
  'Professional grooming is a collection of small decisions, not one big haircut. Coat length and finishing touches matter. Ask about an appointment at mobilepetworks.com.',
  'Everyone deserves a spot in the family photo, including the dog who never agreed to matching pajamas. Ask about a mobile groom at mobilepetworks.com.',
  'No special occasion necessary. An ordinary Tuesday is a good reason to make time for your dog. Ask about your next appointment at mobilepetworks.com.'
];
test('real December 1 and 5 duplicate passes lexical but fails conceptual protection',()=>{
 assert.equal(sameCopy(dec1.caption,dec5.caption),false);
 assert.equal(knownHook(dec1),'post-groom-behavior');
 assert.equal(knownHook(dec5),knownHook(dec1));
 // A repeated idea is flagged on the approval issue, not held (owner decision, Dec 8).
 assert.equal(contentHoldReason(dec5,[dec1]),null);
 assert.match(originalityWarning({...dec5,noveltyReview:makeReceipt(dec5,[dec1])},[dec1]),/similar idea ran on/);
 assert.match(conceptHoldReason(dec1,[nov24]),/Concept already used/);
 assert.equal(knownHook(dec3),null);
});
test('paraphrases, changed topic/format, and old concepts remain blocked',()=>{
 const p={...next,caption:'After a haircut, does your pup sprint across the lawn or flop on the sofa?',topic:'A fresh perspective',postFormat:'mini_story'};
 assert.match(conceptHoldReason(p,[dec1]),/Concept already used/);
 assert.match(conceptHoldReason(p,[{...dec1,status:'skipped'}]),/Concept already used/);
 assert.match(conceptHoldReason(p,[{...dec1,date:p.date,status:'rejected',id:'rejected'}]),/Concept already used/);
});
test('three different premises and incidental tail wag pass targeted local guard',()=>{
 const history=[...historical];
 for(const [i,caption] of unique.entries()){
   const p={...next,id:'distinct'+i,date:'2027-04-0'+(5+i),caption:withCredit(caption,'Kris'),groomer:'Kris'};
   assert.equal(contentHoldReason(p,history),null);history.push(p);
 }
 assert.equal(conceptHoldReason({...next,caption:'A wagging tail is a nice bonus. A well-planned haircut starts with coat type and length.'},history),null);
});
test('calendar/draft duplicate counts once; revisions and rejected drafts remain',()=>{
 const d={...dec1,caption:dec1.caption.split('\n\nGroomed by ')[0],groomer:undefined,headline:dec1.graphicText,revision:1};
 const archive=combinedHistory([dec1],[d,{...d,copyRevision:2,revision:2}], [{date:dec1.date,pillar:dec1.pillar,revision:2,rejectedDraft:{caption:'Different rejected text'}}]);
 assert.equal(archive.length,3);
 assert.equal(historyFor(next,archive).length,3);
});
test('originality never holds a post; the approval issue shows any concern instead',()=>{
 const p={...next,caption:unique[0],graphicText:'Details',topic:'Craft'};
 const h=combinedHistory([dec1,dec3]);
 const receipt=makeReceipt(p,h);
 assert.equal(receiptHoldReason({...p,noveltyReview:receipt},h),null);
 assert.equal(receiptHoldReason(p,h),null);
 assert.equal(receiptHoldReason({...p,caption:p.caption+' Changed.',noveltyReview:receipt},[...h,nov24]),null);
 assert.equal(originalityWarning({...p,noveltyReview:receipt},h),null);
 assert.match(originalityWarning(p,h),/did not run/);
 assert.equal(originalityWarning({...p,noveltyReview:flaggedReceipt(p,h,'May repeat the 2026-12-03 post.')},h),'May repeat the 2026-12-03 post.');
 assert.equal(originalityWarning({...p,review:{verified:true}},h),null);
 const credited={...p,caption:withCredit(p.caption,'Kris'),groomer:'Kris',noveltyReview:receipt};
 assert.equal(creativeDigest(credited),creativeDigest(p));
 assert.equal(historyDigest(p,[...h,{...dec5,date:'2027-05-01',status:'planned'}]),historyDigest(p,h));
});
test('job ad exemption is pair-specific, not a general semantic bypass',()=>{
 const ad={...next,pillar:'hiring',postFormat:'job_ad',caption:'Hiring facts'};
 const prior={...ad,id:'old-ad',date:'2026-12-01'};
 assert.equal(historyFor(ad,[prior,dec1]).length,1);
 assert.equal(historyFor({...ad,pillar:'booking'},[prior,dec1]).length,2);
});
