import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { contentHoldReason, sameCopy, fingerprint, unusedMedia } from '../scripts/lib/content-policy.mjs';
import { chooseConcept } from '../scripts/lib/campaigns.mjs';
const old = {id:'old',date:'2026-01-01',status:'posted',caption:'A full grooming salon at your door.'};
const next = {id:'next',date:'2026-10-16',status:'planned'};
test('caption protection is permanent, includes skipped previews and ignores punctuation/case', () => {
  for (const status of ['posted','skipped','pending_approval']) {
    assert.match(contentHoldReason({...next,caption:'A FULL grooming salon at your door! 🚐'}, [{...old,status}]), /Caption/);
  }
  assert.equal(contentHoldReason({...old}, [old]), null);
  assert.equal(contentHoldReason({...next,caption:'Ask us about your puppy’s first appointment.'}, [old]), null);
});
test('minor copy edits do not bypass protection', () => {
  assert.ok(sameCopy('We bring the grooming salon to your home in the Tri Cities. Ask about an appointment today.', 'We bring the grooming salon to your home in the Tri Cities. Ask about an appointment now.'));
});
test('headlines and media fingerprints block reuse even with new filenames and captions', () => {
  assert.match(contentHoldReason({...next,graphicText:'Salon on wheels'}, [{...old,graphicText:'Salon on wheels!'}]), /Graphic/);
  assert.match(contentHoldReason({...next,mediaHashes:['abc']}, [{...old,mediaHashes:['abc'],image:'different.jpg'}]), /Media/);
});
test('legacy photo fingerprints exclude identical source files', async () => {
  const cal = JSON.parse(await readFile(new URL('../content/calendar.json',import.meta.url)));
  const photo = cal.posts.find(p=>p.imageSource==='photo' && p.image);
  await fingerprint(photo);
  assert.ok(photo.mediaHashes.length);
  assert.deepEqual(await unusedMedia([photo.image], next, [photo]), []);
});
test('reviews cannot return after the former 30-day cooldown', () => {
  const review={id:'r',text:'A verified example review.',author:'Example',rating:5,sourceUrl:'https://example.com',verified:true};
  const chosen=chooseConcept({key:'testimonial',date:next.date,concepts:[],reviews:[review],history:[{...old,review}]});
  assert.ok(chosen.awaitingCreative);
});
test('actual repeated booking and tip records are blocked', async () => {
  const {posts}=JSON.parse(await readFile(new URL('../content/calendar.json',import.meta.url)));
  for (const date of ['2026-10-16','2026-10-14']) assert.ok(contentHoldReason(posts.find(p=>p.date===date),posts));
});
test('job ads are not held for matching an earlier job ad', () => {
  const ad = {id:'ad1',date:'2026-11-23',status:'posted',pillar:'hiring',postFormat:'job_ad',caption:'Hiring a mobile dog groomer. 40% commission plus tips. Monday to Saturday. Apply online.',graphicText:'Now hiring a mobile groomer',imageSource:'graphic',mediaHashes:['card']};
  const next = {id:'ad2',date:'2026-11-30',status:'planned',pillar:'hiring',postFormat:'job_ad',caption:ad.caption,graphicText:ad.graphicText,imageSource:'graphic',mediaHashes:['card']};
  assert.equal(contentHoldReason(next, [ad]), null);
  // A real photo or video still never repeats, even between job ads.
  assert.match(contentHoldReason({...next,mediaSource:'photos/van.jpg'}, [{...ad,mediaSource:'photos/van.jpg'}]), /Photo/);
  assert.match(contentHoldReason({...next,imageSource:'photo',mediaSource:'photos/renamed.jpg'}, [{...ad,imageSource:'photo',mediaSource:'photos/van.jpg'}]), /Media/);
  assert.match(contentHoldReason({...next,imageSource:'illustration',creativeAsset:'images/creative/new.jpg'}, [{...ad,imageSource:'illustration',creativeAsset:'images/creative/old.jpg'}]), /Media/);
  // Other posts are still checked against the job ad, and the job ad against them.
  assert.match(contentHoldReason({...next,pillar:'booking',postFormat:'punchline'}, [ad]), /Caption/);
  assert.match(contentHoldReason(next, [{...ad,pillar:'booking',postFormat:'punchline'}]), /Caption/);
});
