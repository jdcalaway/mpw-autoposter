// Holiday posts written ahead in content/holidays.json. On its date a holiday
// post takes that day's slot in the weekly rotation. It is a branded holiday
// card with fixed wording, so it needs no AI writing, AI artwork or
// originality check, and it still waits for the owner's thumbs-up.
export const HOLIDAY_THEMES = ['christmas', 'newyear', 'valentines', 'stpatricks', 'easter', 'mothersday',
  'memorial', 'fathersday', 'july4', 'laborday', 'halloween', 'thanksgiving'];

export function validateHolidays(data) {
  const posts = data?.posts;
  if (!Array.isArray(posts)) throw new Error('holidays.json needs a posts list.');
  const dates = new Set();
  for (const h of posts) {
    const where = `Holiday post ${h?.date || '(no date)'}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date || '') || Number.isNaN(Date.parse(h.date))) throw new Error(`${where}: invalid date.`);
    if (dates.has(h.date)) throw new Error(`${where}: two holiday posts on one date.`);
    dates.add(h.date);
    if (!HOLIDAY_THEMES.includes(h.theme)) throw new Error(`${where}: unknown theme ${h.theme}.`);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(h.time || '')) throw new Error(`${where}: invalid time.`);
    for (const key of ['holiday', 'kicker', 'headline', 'caption']) {
      if (typeof h[key] !== 'string' || !h[key].trim()) throw new Error(`${where}: missing ${key}.`);
    }
    if (h.kicker.length > 28) throw new Error(`${where}: kicker is too long for the card.`);
    if (h.headline.length > 60) throw new Error(`${where}: headline is too long for the card.`);
    if (h.line !== undefined && (typeof h.line !== 'string' || h.line.length > 80)) throw new Error(`${where}: line is too long for the card.`);
    if (!Array.isArray(h.tags) || h.tags.some(t => !/^#[A-Za-z0-9]+$/.test(t))) throw new Error(`${where}: tags must be hashtags.`);
  }
  return posts;
}

export function holidayFor(posts, date) {
  return posts.find(h => h.date === date) || null;
}
