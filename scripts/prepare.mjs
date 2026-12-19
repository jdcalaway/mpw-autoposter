import { contentHoldReason, fingerprint } from "./lib/content-policy.mjs";
import { receiptHoldReason, originalityWarning, testApprovalToken } from "./lib/concept-policy.mjs";
import { loadNoveltyHistory } from "./lib/novelty-history.mjs";
// Runs daily (morning PT), in two phases so the approval issue never references
// an image that isn't public yet:
//
//   --images-only : resolve tomorrow's image (photo or generated graphic) and
//                   record its path. The workflow commits these first.
//   --issues-only : for posts whose image is now committed but have no issue,
//                   open a GitHub Issue with an inline preview to 👍 / 👎.
//
// It handles any planned post dated today or tomorrow, so a missed run self-heals.

import {
  loadConfig, loadCalendar, saveCalendar, todayLocal, addDays, rawUrl, log,
} from "./lib/util.mjs";
import { creativeHoldReason } from "./lib/creative-policy.mjs";
import { resolveImage } from "./lib/images.mjs";
import { createIssue } from "./lib/github.mjs";
import { loadGroomers, groomerFor, withCredit, groomerIssueLines } from "./lib/groomers.mjs";

const IMAGES_ONLY = process.argv.includes("--images-only");
const ISSUES_ONLY = process.argv.includes("--issues-only");
const TEST_ONLY = process.argv.includes("--test-only");

function inHorizon(cfg, post) {
  const today = todayLocal(cfg.timezone);
  return TEST_ONLY ? !!post.isTest && post.date === today : !post.isTest && (post.date === today || post.date === addDays(today, 1));
}

async function resolveImages(cfg, cal, history) {
  let changed = false;
  const groomers = await loadGroomers();
  for (const post of cal.posts) {
    if (post.status !== "planned" || post.image || !inHorizon(cfg, post)) continue;
    const hold = receiptHoldReason(post, history) || creativeHoldReason(post, cal.posts);
    if (hold) { log(`${post.date}: ${hold}`); continue; }
    const { relPath, source, sourceName, videoRelPath, mediaSource, repeatPet, mediaExhausted } = await resolveImage({ cfg, post, posts: cal.posts });
    post.mediaSource = mediaSource;
    if (post.pillar === "transformation") {
      post.groomer = mediaSource ? groomerFor(mediaSource, groomers) : null;
      if (post.groomer) post.caption = withCredit(post.caption, post.groomer);
      if (repeatPet) post.repeatPet = repeatPet; else delete post.repeatPet;
      if (mediaExhausted) post.mediaExhausted = true; else delete post.mediaExhausted;
    }
    post.videoRelPath = videoRelPath;
    post.image = relPath;
    post.imageUrl = rawUrl(relPath);
    post.imageSource = source;
    if (source === "reel") {
      post.mediaType = "reel";
      post.videoUrl = rawUrl(videoRelPath);
    } else {
      delete post.mediaType;
      delete post.videoUrl;
    }
    await fingerprint(post);
    post.contentHold = contentHoldReason(post, cal.posts);
    changed = true;
    log(`Resolved image for ${post.date} (${post.pillar}, ${source}).`);
  }
  return changed;
}

async function openIssues(cfg, cal, history) {
  let changed = false;
  for (const post of cal.posts) {
    if (post.status !== "planned" || !post.image || post.issueNumber || !inHorizon(cfg, post)) continue;

    const hold = receiptHoldReason(post, history) || creativeHoldReason(post, cal.posts) || contentHoldReason(post, cal.posts);
    if (hold) { log(`${post.date}: ${hold}`); continue; }
    const title = `📅 Approve ${post.date} — ${post.isTest ? 'Test post: ' : ''}${post.pillarLabel} (${post.time})`;
    const body = [
      `**Scheduled:** ${post.datetimeLocal.replace("T", " ")} (${cfg.timezone})`,
      post.illustration ? "**Creative:** AI illustration — not an actual client pet or employee photograph. Check the van branding, animal/groomer details, headline and contact information before approving." : "",
      post.holiday ? `**Holiday post:** ${post.holiday.name}. Written ahead for this date (content/holidays.json), so it skips the AI writer and originality check. Check the card and caption before approving.` : "",
      post.review ? `**Review source:** ${post.review.sourceUrl}\n**Reviewer:** ${post.review.author} · ${post.review.rating}/5\nVerify the quote and attribution before approving.` : "",
      ...groomerIssueLines(post),
      originalityWarning(post, history) ? `⚠️ **Possible repeat:** ${originalityWarning(post, history)} Give it a thumbs-down to skip it if it feels too similar.` : "",
      `**Pillar:** ${post.pillarLabel}${post.imageSource === "reel" ? " · 🎬 Reel (video)" : post.imageSource === "graphic" ? (post.holiday ? " · holiday card" : " · auto-generated graphic") : post.imageSource === "illustration" ? " · AI campaign artwork" : " · your photo"}`,
      "",
      `![preview](${post.imageUrl})`,
      post.mediaType === "reel" ? `\n▶️ **[Watch the Reel](${post.videoUrl})** before approving` : "",
      "",
      "**Caption**",
      "",
      post.caption,
      "",
      post.hashtags,
      "",
      "---",
      "👍 **React with a thumbs-up on this issue to approve** — it posts to Facebook **and** Instagram at the scheduled time.",
      "👎 React with thumbs-down to skip it.",
      post.isTest ? "Alternatively the owner may explicitly approve this exact test preview by commenting: `Approve test post " + testApprovalToken(post) + "`." : "",
      "_No reaction by post time = it holds and won't publish._",
    ].join("\n");

    const issue = await createIssue({ title, body, labels: ["approval-pending"], assignees: [cfg.approverLogin] });
    post.issueNumber = issue.number;
    post.status = "pending_approval";
    changed = true;
    log(`Opened approval issue #${issue.number} for ${post.date}.`);
  }
  return changed;
}

async function main() {
  const cfg = await loadConfig();
  const cal = await loadCalendar();
  for (const post of cal.posts) await fingerprint(post);

  const history = await loadNoveltyHistory(cal.posts);
  let changed = false;
  if (IMAGES_ONLY || !ISSUES_ONLY) changed = (await resolveImages(cfg, cal, history)) || changed;
  if (ISSUES_ONLY || !IMAGES_ONLY) changed = (await openIssues(cfg, cal, await loadNoveltyHistory(cal.posts))) || changed;

  if (changed) {
    await saveCalendar(cal);
    log("Calendar updated.");
  } else {
    log("Nothing to do.");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
