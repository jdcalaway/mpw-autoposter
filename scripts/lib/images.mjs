import {brandedPhoto} from './branding.mjs';
import { unusedMedia, fileHash, priorContent } from "./content-policy.mjs";
import { petOf } from "./groomers.mjs";
// Hybrid image resolution. For a given post: if you've dropped real photos into
// images/photos/<pillar>/, use one (rotated deterministically by date). Otherwise
// generate an on-brand graphic. Returns a repo-relative path.

import { readdir, copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";
import { ROOT, loadPillars } from "./util.mjs";
import { renderGraphic } from "../make-graphic.mjs";

const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;

async function listPhotos(pillarKey) {
  const dir = join(ROOT, "images", "photos", pillarKey);
  if (!existsSync(dir)) return [];
  const files = await readdir(dir);
  return files.filter((f) => PHOTO_EXT.test(f)).sort();
}

// Deterministic index from the date so re-runs pick the same photo.
const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
function pick(list, seedStr) {
  return list[hash(seedStr) % list.length];
}

async function listReels() {
  const dir = join(ROOT, "images", "reels");
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => f.endsWith(".mp4")).sort();
}

// A manual test never overwrites the regular slot's generated file.
export function mediaStem(post) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date)) throw new Error('Invalid media date.');
  if (post.isTest) {
    if (post.id !== 'test-' + post.date) throw new Error('Invalid test media identity.');
    return post.id;
  }
  return post.date;
}

/** Resolves the image for a post, materializing it under images/generated when needed.
 *  Returns { relPath, source: "photo" | "graphic" }. */
export async function resolveImage({ cfg, post, posts = [] }) {
  const pillars = await loadPillars();
  const pillar = pillars.pillars[post.pillar];
  const genDir = join(ROOT, "images", "generated");
  await mkdir(genDir, { recursive: true });

  if (post.creativeAsset) {
    const asset = resolve(ROOT, post.creativeAsset);
    const relAsset = relative(resolve(ROOT, "images", "creative"), asset);
    if (relAsset.startsWith("..") || isAbsolute(relAsset) || !PHOTO_EXT.test(asset)) throw new Error("Invalid creative asset path.");
    const sharp = (await import("sharp")).default;
    const relPath = `images/generated/${mediaStem(post)}-creative.jpg`;
    await sharp(asset).resize(1080, 1080, { fit: "contain", background: "#fff8eb" }).jpeg({ quality: 92 }).toFile(join(ROOT, relPath));
    return { relPath, source: "illustration" };
  }
  if (post.forceGraphic || post.review || post.pillar === "testimonial" || post.pillar === "hiring") {
    const relPath = `images/generated/${mediaStem(post)}-${post.pillar}.jpg`;
    await renderGraphic({ cfg, pillar, pillarKey: post.pillar,
      bodyText: post.graphicText || "Grooming that comes to you", review: post.review, postFormat:post.postFormat, supportLines:post.supportLines,
      holiday: post.holiday,
      variantSeed: mediaStem(post), outPath: join(ROOT, relPath) });
    return { relPath, source: "graphic" };
  }

  // Transformation posts alternate between Reels (video) and static before/after
  // images. Media is never reused, and a dog already shown publicly is used again
  // (in its other format) only when no other dog is left. When nothing is left the
  // post falls back to a generic graphic and is flagged in the approval issue.
  if (post.pillar === "transformation") {
    const photos = (await listPhotos("transformation")).map(f => `images/photos/transformation/${f}`);
    const reels = (await listReels()).map(f => `images/reels/${f}`)
      .filter(f => existsSync(join(ROOT, f.replace(/\.mp4$/, ".jpg"))));
    const unusedPhotos = await unusedMedia(photos, post, posts);
    const unusedReels = await unusedMedia(reels, post, posts);
    const shown = await shownPets([...photos, ...reels], post, posts);
    const reelDay = hash(mediaStem(post)) % 2 === 0;
    const fresh = list => list.filter(f => !shown.has(petOf(f)));
    const repeat = list => list.filter(f => shown.has(petOf(f)));
    const tiers = reelDay
      ? [fresh(unusedReels), fresh(unusedPhotos), repeat(unusedReels), repeat(unusedPhotos)]
      : [fresh(unusedPhotos), fresh(unusedReels), repeat(unusedPhotos), repeat(unusedReels)];
    const tier = tiers.find(t => t.length);
    if (tier) {
      const chosen = pick(tier, mediaStem(post));
      const repeatPet = shown.has(petOf(chosen)) ? petName(chosen) : undefined;
      if (chosen.endsWith(".mp4")) {
        return { relPath: chosen.replace(/\.mp4$/, ".jpg"), videoRelPath: chosen, source: "reel",
          sourceName: chosen.split("/").pop(), mediaSource: chosen, repeatPet };
      }
      const name = chosen.split("/").pop();
      const ext = name.match(PHOTO_EXT)[0].toLowerCase();
      const rel = `images/generated/${mediaStem(post)}-${post.pillar}${ext}`;
      const sharp = (await import("sharp")).default;
      await (await brandedPhoto(sharp, join(ROOT, chosen))).toFile(join(ROOT, rel));
      return { relPath: rel, source: "photo", sourceName: name, mediaSource: chosen, repeatPet };
    }
    const fallback = await renderFallback({ cfg, post, pillar });
    return { ...fallback, mediaExhausted: true };
  }

  const photos = (await unusedMedia((await listPhotos(post.pillar)).map(f => `images/photos/${post.pillar}/${f}`), post, posts)).map(f => f.split("/").pop());
  if (photos.length) {
    const chosen = pick(photos, mediaStem(post));
    const ext = chosen.match(PHOTO_EXT)[0].toLowerCase();
    const rel = join("images", "generated", `${mediaStem(post)}-${post.pillar}${ext}`);
    const sharp = (await import("sharp")).default;
    await (await brandedPhoto(sharp,join(ROOT,"images","photos",post.pillar,chosen))).toFile(join(ROOT,rel));
    return { relPath: rel.replace(/\\/g, "/"), source: "photo", sourceName: chosen, mediaSource: `images/photos/${post.pillar}/${chosen}` };
  }

  return renderFallback({ cfg, post, pillar });
}

async function renderFallback({ cfg, post, pillar }) {
  const lines = pillar.graphicLines && pillar.graphicLines.length ? pillar.graphicLines : [post.caption];
  const bodyText = post.graphicText || pick(lines, mediaStem(post));
  const rel = join("images", "generated", `${mediaStem(post)}-${post.pillar}.jpg`);
  await renderGraphic({
    cfg,
    pillar,
    pillarKey: post.pillar,
    bodyText, postFormat:post.postFormat, supportLines:post.supportLines,
    variantSeed: mediaStem(post),
    outPath: join(ROOT, rel),
  });
  return { relPath: rel.replace(/\\/g, "/"), source: "graphic" };
}

const petName = (path) => petOf(path).split("-").map(w => w[0].toUpperCase() + w.slice(1)).join(" ");

/** Dogs already shown (posted, approved or waiting for approval) in an earlier post,
 *  matched by file fingerprint so older posts without a recorded file still count. */
export async function shownPets(paths, post, posts) {
  const petByHash = new Map();
  for (const path of paths) petByHash.set(await fileHash(path), petOf(path));
  const shown = new Set();
  for (const p of priorContent(post, posts)) {
    if (p.status === "skipped" || (p.status === "planned" && !p.image)) continue;
    if (p.mediaSource) shown.add(petOf(p.mediaSource));
    for (const h of p.mediaHashes || []) if (petByHash.has(h)) shown.add(petByHash.get(h));
  }
  return shown;
}
