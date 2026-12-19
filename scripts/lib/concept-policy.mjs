import { createHash } from 'node:crypto';

export const POLICY_VERSION = 2;
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const slotId = p => p.slotId || (p.isTest ? p.id : p.date);
export const revision = p => p.copyRevision || p.revision || 1;

// Before format metadata was introduced, published recruiting ads used the
// hiring pillar and a call/contact CTA. Classify only explicit ads, not every
// hiring-related story, and never override an explicit non-job-ad format.
export function isJobAd(p) {
  if (p?.pillar !== 'hiring') return false;
  if (p.postFormat) return p.postFormat === 'job_ad';
  const caption = String(p.caption || '');
  // Older drafts were saved without a format. One that names the groomer role
  // and states the commission rate is a job ad however it opens ("on the
  // lookout for a Mobile Dog Groomer ... 40% commission").
  if (/\bgroomer\b/i.test(caption) && /\b\d+%\s*commission\b/i.test(caption) && /\bapply\b/i.test(caption)) return true;
  return /\b(?:hiring|looking for (?:our |a |the )?(?:next |new )?groomer|groomer (?:wanted|opening))\b/i.test(caption) &&
    /\bgroom(?:er|ers|ing)\b/i.test(caption) &&
    /\b(?:apply|call|contact|ask about|learn about|let.s talk)\b/i.test(caption);
}

// Only the verified footer is ignored; the actual published caption stays intact.
export function creativeCaption(post) {
  const caption = String(post.caption || '').trimEnd();
  if (!post.groomer) return caption;
  const footer = 'Groomed by ' + post.groomer + ' ✂️';
  return caption.endsWith('\n\n' + footer)
    ? caption.slice(0, -footer.length).trimEnd() : caption;
}
export function creativeFields(post) {
  return {
    pillar: post.pillar || '',
    caption: creativeCaption(post),
    headline: String(post.graphicText ?? post.headline ?? ''),
    supportLines: Array.isArray(post.supportLines) ? post.supportLines : [],
    postFormat: post.postFormat || '',
    topic: post.topic || ''
  };
}
export const creativeDigest = post => sha(creativeFields(post));
function identity(p) {
  return [p.date, p.pillar || '', revision(p), slotId(p) === p.date ? '' : slotId(p)].join('|');
}
export const historyId = p => identity(p) + '|' + creativeDigest(p);

// Calendar is first so the canonical copy retains publication and media metadata.
// Distinct revisions/content and rejected drafts are retained. Exact duplicates
// are counted once even if one copy has its verified groomer credit appended.
export function deduplicateHistory(posts) {
  const seen = new Set();
  return posts.filter(p => {
    if (!p || !p.date || !(p.caption || p.graphicText || p.headline || p.topic)) return false;
    const id = historyId(p);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
export function combinedHistory(posts, drafts = [], attempts = [], reviews = []) {
  const saved = drafts.map(d => ({...d, slotId:slotId(d), id: 'draft-' + slotId(d) + '-' + revision(d),
    graphicText: d.headline, status: 'draft', freshCopy: true}));
  const rejected = [...attempts, ...reviews].filter(a => a.rejectedDraft).map((a,i) => ({
    ...a.rejectedDraft, date: a.date, pillar: a.pillar || a.rejectedDraft.pillar,
    slotId:slotId(a), isTest:slotId(a)!==a.date,
    revision: a.revision || 1, id: 'rejected-' + slotId(a) + '-' + i,
    status: 'rejected', graphicText: a.rejectedDraft.headline ?? a.rejectedDraft.graphicText
  }));
  // Old rejection records lack a pillar; recover it from the matching slot.
  for (const p of rejected) p.pillar ||= posts.find(q => slotId(q) === slotId(p))?.pillar || '';
  return deduplicateHistory([...posts, ...saved, ...rejected]);
}

// Compare all earlier ideas, plus already-published later dates. Same-date
// rejected attempts and superseded revisions are valid negative examples.
export function historyFor(post, history) {
  return deduplicateHistory(history.filter(p => {
    // A re-review compares a candidate to other ideas, never to its own
    // exact rejected copy. Different rejected drafts remain negative examples;
    // the writer still receives rejected history when selecting a new idea.
    if (p.status === 'rejected' && identity(p) === identity(post) &&
        creativeDigest(p) === creativeDigest(post)) return false;
    if (p.status === 'rejected' && p.date === post.date) return true;
    if (identity(p) === identity(post)) return false;
    return p.date < post.date || p.status === 'posted' ||
      (p.date === post.date && (slotId(p) !== slotId(post) || revision(p) < revision(post))) ||
      // An extra manual post must not copy an already-written upcoming slot.
      (post.isTest && (p.status === 'pending_approval' || p.status === 'draft' || p.status === 'rejected' ||
        (p.status === 'planned' && p.freshCopy)));
  })).filter(p => !(isJobAd(post) && isJobAd(p)));
}
export const historyDigest = (post, history) => sha(historyFor(post, history).map(historyId).sort());

export function knownHook(post) {
  if (post.review) return null;
  const text = [
    creativeCaption(post).slice(0, 260),
    post.graphicText || post.headline || ''
  ].join(' ').normalize('NFKC').toLowerCase();
  const grooming = /\b(groom\w*|haircut|fresh coat|trim)\b/.test(text);
  const signature = /\b(signature (?:post[- ]groom(?:ing)? )?(?:move|moment|ritual|reaction)|grooming move|go[- ]to post[- ](?:groom|care) (?:move|ritual|reaction)|post[- ]groom (style|personality|ritual|behavior))\b/.test(text);
  const motifs = [
    /\b(tail wag\w*|wag\w* (?:their |its |a )?tail)\b/,
    /\b(zoom\w*|victory lap|sprint\w*|ready to run|race\w* around|bounce\w* (?:for|around))\b/,
    /\b(flop\w*|bask\w*|loung\w*|stretch\w*|nap\w*|unwind)\b/,
    /\b(proud pose|strut\w*|show off)\b/
  ];
  const count = motifs.filter(p => p.test(text)).length;
  if (grooming && (count >= 2 || (signature && count >= 1))) return 'post-groom-behavior';
  // The meaning of a named haircut is distinct from how a dog behaves after it.
  // Require an explicit haircut term AND a claim about its meaning/length/shape.
  if (/\b(?:puppy cut|teddy bear cut|haircut (?:name|term|terminology))\b/.test(text) &&
      /\b(?:mean\w*|different|length\w*|shape\w*|measurement\w*|var(?:y|ies|iation))\b/.test(text))
    return 'haircut-terminology';
  return null;
}
export function conceptHoldReason(post, history) {
  const hook = knownHook(post);
  if (!hook) return null;
  const match = historyFor(post, history).find(p => knownHook(p) === hook);
  return match ? 'Concept already used on ' + match.date + ': ' + hook + '.' : null;
}

export function makeReceipt(post, history) {
  return { version: POLICY_VERSION, verdict: 'original', slotId:slotId(post), revision:revision(post), date:post.date,
    creativeHash: creativeDigest(post), historyHash: historyDigest(post, history),
    reviewedAt: new Date().toISOString() };
}
// Since Dec 8 the originality check is advisory (Jacob's decision): a suspected
// repeat is flagged on the approval issue for him to judge, and never holds a
// post. Exact caption, graphic and media repeats are still held by
// contentHoldReason. This stays exported so older callers keep working.
export function receiptHoldReason() {
  return null;
}
const matchedDate = id => String(id || '').split('|')[0];
// One line for the approval issue, or null when there is nothing to flag.
export function originalityWarning(post, history, receipt = post.noveltyReview) {
  if (post.review?.verified === true) return null;
  // Holiday posts use fixed wording written ahead for that date (content/holidays.json).
  if (post.holiday) return null;
  const local = conceptHoldReason(post, history);
  if (local) return local.replace(/^Concept already used on/, 'A similar idea ran on');
  if (!receipt) return 'The originality check did not run for this post.';
  if (receipt.verdict === 'flagged') return receipt.warning || 'The originality check flagged this post.';
  return null;
}
export function flaggedReceipt(post, history, warning) {
  return { ...makeReceipt(post, history), verdict: 'flagged', warning: String(warning).slice(0, 400) };
}
export const reviewWarning = (matchedId, reason) =>
  (matchedDate(matchedId) ? `May repeat the ${matchedDate(matchedId)} post. ` : '') + String(reason || '').trim();

// The owner's exact test approval command is bound to the reviewed caption,
// hashtags, media files and receipt. It cannot be carried over to another draft.
export function testApprovalToken(post) {
  if (!post.isTest) return null;
  return sha({slot:slotId(post),revision:revision(post),creative:creativeDigest(post),
    caption:post.caption,hashtags:post.hashtags,imageUrl:post.imageUrl,videoUrl:post.videoUrl,
    mediaHashes:[...(post.mediaHashes||[])].sort(),receipt:post.noveltyReview});
}
