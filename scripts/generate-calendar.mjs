import { graphicMode } from './lib/post-formats.mjs';
import { creativeDigest, slotId } from './lib/concept-policy.mjs';
// Builds a rolling content calendar from the pillar engine and writes
// content/calendar.json. Preserves any status/image/issue data for dates that
// already exist, so re-running never clobbers posts already in flight.
//
// Usage:  node scripts/generate-calendar.mjs [--days 30] [--start YYYY-MM-DD] [--shuffle N]

import { loadConfig, loadPillars, loadCalendar, saveCalendar, todayLocal, addDays } from "./lib/util.mjs";
import { chooseConcept, readContent } from "./lib/campaigns.mjs";
import { contentHoldReason } from "./lib/content-policy.mjs";
import { validateHolidays, holidayFor } from "./lib/holidays.mjs";
import { writeFile } from "node:fs/promises";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function buildHashtags(pillars, key, area, date) {
  const p = pillars.pillars[key];
  // Before/afters now run Tue, Thu and Sat; #TransformationTuesday only fits Tuesday.
  const tuesday = date && new Date(`${date}T12:00:00Z`).getUTCDay() === 2;
  let tags = pillars.baseTags.concat(p.tags.filter(t => tuesday || t !== "#TransformationTuesday"));
  if (area) {
    const clean = area.replace(/[^a-zA-Z0-9]/g, "");
    if (clean) tags.push("#" + clean, "#" + clean + "Dogs");
  }
  return tags.join(" ");
}

// Fixed, owner-reviewable wording: no AI writing, AI artwork or originality check.
function holidayPost({ holiday, pillars, area, prior }) {
  const p = pillars.pillars.holiday;
  const tags = [...new Set([...pillars.baseTags, ...holiday.tags,
    ...buildHashtags(pillars, "holiday", area, holiday.date).split(" ").filter(t => !pillars.baseTags.includes(t))])];
  return {
    ...(prior?.supersededIssueNumbers ? {supersededIssueNumbers: prior.supersededIssueNumbers} : {}),
    copyRevision: prior?.copyRevision || 1,
    id: holiday.date,
    date: holiday.date,
    time: holiday.time,
    datetimeLocal: `${holiday.date}T${holiday.time}:00`,
    pillar: "holiday",
    pillarLabel: `${p.label}: ${holiday.holiday}`,
    caption: holiday.caption,
    hashtags: tags.join(" "),
    imageIdea: p.imageIdea,
    prefersPhoto: false,
    graphicText: holiday.headline,
    holiday: { name: holiday.holiday, theme: holiday.theme, kicker: holiday.kicker, line: holiday.line || "" },
    conceptId: `holiday-${holiday.date}`,
    objective: "holiday",
    freshCopy: false,
    awaitingCopy: false,
    forceGraphic: true,
    illustration: false,
    creativeAsset: null,
    image: null,
    imageUrl: null,
    issueNumber: null,
    status: "planned",
  };
}

async function main() {
  const cfg = await loadConfig();
  const pillars = await loadPillars();
  const days = parseInt(arg("days", "30"), 10);
  const start = arg("start", todayLocal(cfg.timezone));
  const area = cfg.business.serviceArea || "";

  const existing = await loadCalendar();
  const concepts = await readContent("campaigns.json", []);
  const drafts = await readContent("fresh-copy.json", []);
  const { reviews } = await readContent("reviews.json", { reviews: [] });
  const copyRevisions = await readContent("copy-revisions.json", {});
  const holidays = validateHolidays(await readContent("holidays.json", { posts: [] }));
  const byDate = new Map(existing.posts.filter(p => !p.isTest).map((p) => [p.date, p]));
  const posts = [];

  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    const override = byDate.get(date)?.pillarOverride;
    let key = override && pillars.pillars[override] ? override : pillars.weekdayMap[dow];
    const history = [...existing.posts.filter(p => p.date < start || p.isTest ||
      (p.status !== "planned" && p.date !== date)), ...posts];
    const concept = chooseConcept({ key, date, concepts: concepts.filter(c => c.targetDate === date && c.freshCopy), reviews, history });
    if (key === "testimonial" && !concept?.review) key = "booking";
    const p = pillars.pillars[key];
    // An owner-approved retry (content/copy-revisions.json) starts a new copy
    // revision for a post that is still only planned; it never lowers one.
    const revision = Math.max(byDate.get(date)?.copyRevision || 1, Number(copyRevisions[date]) || 1);
    const draft = drafts.find(d => slotId(d) === date && d.date === date && d.pillar === key && (d.revision||1) === revision);
    const caption = concept?.review ? concept.caption : draft?.caption || "";

    const prior = byDate.get(date);
    const holiday = !override && holidayFor(holidays, date);
    if (holiday && !(prior && ((prior.status && prior.status !== "planned") || (prior.freshCopy && prior.image)))) {
      // A holiday post takes this date's slot. A post already in flight stays as it is.
      posts.push(holidayPost({ holiday, pillars, area, prior }));
      continue;
    }
    if (prior && ((prior.status && prior.status !== "planned") || (prior.freshCopy && prior.image))) {
      // A post already in flight (approved/posted/skipped/pending) — leave it be.
      // A refreshed receipt can be attached without changing approved wording.
      const candidate = draft && {...prior,...draft,graphicText:draft.headline};
      const receipt = draft?.noveltyReview;
      posts.push(receipt && candidate && receipt.creativeHash === creativeDigest(prior) &&
        receipt.creativeHash === creativeDigest(candidate) ? {...prior,noveltyReview:receipt} : prior);
      continue;
    }

    posts.push({
      ...(prior?.supersededIssueNumbers ? {supersededIssueNumbers: prior.supersededIssueNumbers} : {}),
      ...(prior?.creativeBrief ? {creativeBrief: prior.creativeBrief} : {}),
      ...(prior?.pillarOverride ? {pillarOverride: prior.pillarOverride} : {}),
      copyRevision: revision,
      id: date,
      date,
      time: p.time,
      datetimeLocal: `${date}T${p.time}:00`,
      pillar: key,
      pillarLabel: p.label,
      caption,
      hashtags: buildHashtags(pillars, key, area, date),
      imageIdea: p.imageIdea,
      prefersPhoto: !!p.prefersPhoto,
      graphicText: draft?.headline || "",
      freshCopy: !!draft,
      awaitingCopy: !draft && !concept?.review,
      topic: draft?.topic,
      noveltyReview: draft?.noveltyReview,
      freshScene: draft?.scene,
      ...(concept || {}),
      ...(draft ? {postFormat:draft.postFormat, supportLines:draft.supportLines,
        ...(graphicMode(key,draft.postFormat) && !concept?.review ? {conceptId:null,creativeAsset:null,illustration:false,awaitingCreative:false,forceGraphic:true,graphicText:draft.headline,caption:draft.caption} : {})} : {}),
      image: null,
      imageUrl: null,
      issueNumber: null,
      status: "planned",
    });
  }

  // The writer may re-review yesterday's still-pending approval. Keep the
  // caption and issue unchanged, but propagate an exact matching receipt.
  const outside = existing.posts.filter(p => p.isTest || p.date < start || p.date >= addDays(start, days)).map(prior => {
    if (prior.isTest || prior.status !== 'pending_approval') return prior;
    const draft = drafts.find(d => slotId(d) === prior.date && d.date === prior.date && d.pillar === prior.pillar && (d.revision||1) === (prior.copyRevision||1));
    const candidate = draft && {...prior,...draft,graphicText:draft.headline};
    const receipt = draft?.noveltyReview;
    return receipt && candidate && receipt.creativeHash === creativeDigest(prior) && receipt.creativeHash === creativeDigest(candidate) ? {...prior,noveltyReview:receipt} : prior;
  });
  const result = { generatedAt: new Date().toISOString(), timezone: cfg.timezone,
    posts: [...outside, ...posts]
      .sort((a,b) => a.date.localeCompare(b.date)) };
  const output = arg("output", "");
  if (output) await writeFile(output, JSON.stringify(result, null, 2) + "\n");
  else await saveCalendar(result);
  console.log(`Wrote ${posts.length} posts, ${start} → ${addDays(start, days - 1)}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
