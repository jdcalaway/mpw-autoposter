import { readContent } from './campaigns.mjs';
import { combinedHistory } from './concept-policy.mjs';
export async function loadNoveltyHistory(posts) {
  const drafts = await readContent('fresh-copy.json', []);
  const ledger = await readContent('copy-ledger.json', {attempts:[]});
  return combinedHistory(posts, drafts, ledger.attempts, ledger.reviews);
}
