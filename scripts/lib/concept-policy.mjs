import { createHash } from 'node:crypto';

export const POLICY_VERSION = 1;
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const isJobAd = p => p?.pillar === 'hiring' && p?.postFormat === 'job_ad';
const revision = p => p.copyRevision || p.revision || 1;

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
  return [p.date, p.pillar || '', revision(p), p.isTest ? p.id : ''].join('|');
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
  const saved = drafts.map(d => ({...d, id: 'draft-' + d.date + '-' + revision(d), graphicText: d.headline, status: 'draft', freshCopy: true}));
  const rejected = [...attempts, ...reviews].filter(a => a.rejectedDraft).map((a,i) => ({
    ...a.rejectedDraft, date: a.date, pillar: a.pillar || a.rejectedDraft.pillar,
    revision: a.revision || 1, id: 'rejected-' + a.date + '-' + i,
    status: 'rejected', graphicText: a.rejectedDraft.headline ?? a.rejectedDraft.graphicText
  }));
  // Old rejection records lack a pillar; recover it from the matching slot.
  for (const p of rejected) {
    p.pillar ||= posts.find(q => q.date === p.date && !q.isTest)?.pillar || '';
    // Legacy hiring attempts predate the persisted postFormat field; hiring has
    // always been assigned job_ad since the intentional exception was added.
    if (p.pillar === 'hiring' && !p.postFormat) p.postFormat = 'job_ad';
  }
  return deduplicateHistory([...posts, ...saved, ...rejected]);
}

// Compare all earlier ideas, plus already-published later dates. Same-date
// rejected attempts and superseded revisions are valid negative examples.
export function historyFor(post, history) {
  return deduplicateHistory(history.filter(p => {
    if (p.status === 'rejected' && p.date === post.date) return true;
    if (identity(p) === identity(post)) return false;
    return p.date < post.date || p.status === 'posted' ||
      (p.date === post.date && revision(p) < revision(post));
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
  const signature = /\b(signature (move|moment|ritual)|grooming move|post[- ]groom (style|personality|ritual|behavior))\b/.test(text);
  const motifs = [
    /\b(tail wag\w*|wag\w* (?:their |its |a )?tail)\b/,
    /\b(zoom\w*|victory lap|sprint\w*|ready to run|race\w* around)\b/,
    /\b(flop\w*|bask\w*|loung\w*|stretch\w*|nap\w*)\b/,
    /\b(proud pose|strut\w*|show off)\b/
  ];
  const count = motifs.filter(p => p.test(text)).length;
  return grooming && (count >= 2 || (signature && count >= 1))
    ? 'post-groom-behavior' : null;
}
export function conceptHoldReason(post, history) {
  const hook = knownHook(post);
  if (!hook) return null;
  const match = historyFor(post, history).find(p => knownHook(p) === hook);
  return match ? 'Concept already used on ' + match.date + ': ' + hook + '.' : null;
}

export function makeReceipt(post, history) {
  return { version: POLICY_VERSION, verdict: 'original',
    creativeHash: creativeDigest(post), historyHash: historyDigest(post, history),
    reviewedAt: new Date().toISOString() };
}
export function receiptHoldReason(post, history, receipt = post.noveltyReview) {
  // Verified customer quotations have independent immutable quote/ID checks.
  if (post.review?.verified === true) return null;
  const localHold = conceptHoldReason(post, history);
  if (localHold) return localHold;
  if (!receipt || receipt.version !== POLICY_VERSION || receipt.verdict !== 'original')
    return 'Waiting for originality review.';
  if (receipt.creativeHash !== creativeDigest(post)) return 'Creative wording changed after originality review.';
  if (receipt.historyHash !== historyDigest(post, history)) return 'Originality review is stale; history changed.';
  return null;
}
