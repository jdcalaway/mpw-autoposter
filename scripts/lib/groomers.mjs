// Groomer credit for before/after (transformation) posts. The groomer for each
// photo or Reel lives in images/groomers.json, keyed by the media file name
// without its extension (e.g. "aummi-2026-08-28" covers both the .jpg photo and
// the .mp4 Reel). Unknown media gets no credit; the approval issue says so.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./util.mjs";

export const GROOMERS_PATH = join(ROOT, "images", "groomers.json");

export async function loadGroomers(path = GROOMERS_PATH) {
  try { return JSON.parse(await readFile(path, "utf8")).byMedia || {}; }
  catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}

/** "images/reels/lil-bit-2026-08-28.mp4" -> "lil-bit-2026-08-28" */
export const mediaStem = (path) => String(path || "").split("/").pop().replace(/\.[a-z0-9]+$/i, "");
/** "lil-bit-2026-08-28" -> "lil-bit" (the same dog across photo and Reel). */
export const petOf = (path) => mediaStem(path).replace(/-\d{4}-\d{2}-\d{2}$/, "");

export function groomerFor(mediaSource, byMedia) {
  const name = byMedia[mediaStem(mediaSource)];
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

export const creditLine = (name) => `Groomed by ${name} ✂️`;

/** Adds the credit as the caption's last line, once. */
export function withCredit(caption, name) {
  const line = creditLine(name);
  const text = String(caption || "").trimEnd();
  if (text.includes(line)) return text;
  return text ? `${text}\n\n${line}` : line;
}

/** Lines for the approval issue, so the credit can be checked before approving. */
export function groomerIssueLines(post) {
  if (post.pillar !== "transformation") return [];
  const lines = [];
  if (post.mediaExhausted) {
    lines.push("**Before/after media:** ⚠️ every before/after photo and Reel has already been used, so this is a generic graphic with no groomer credit. Run the MoeGo pull to add new ones, or 👎 to skip.");
    return lines;
  }
  if (!post.mediaSource) return lines;
  if (post.groomer) lines.push(`**Groomer:** ${post.groomer} (credited at the end of the caption). Check this is right before approving.`);
  else lines.push(`**Groomer:** ⚠️ not on file for \`${mediaStem(post.mediaSource)}\`, so the caption has no credit. Add it to \`images/groomers.json\`, or 👎 to skip.`);
  if (post.repeatPet) lines.push(`**Note:** every unused photo or Reel left is of a dog that was already shown, so this shows ${post.repeatPet} again in a different format.`);
  return lines;
}
