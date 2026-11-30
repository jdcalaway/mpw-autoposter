import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { mediaStem, petOf, groomerFor, withCredit, groomerIssueLines, loadGroomers } from '../scripts/lib/groomers.mjs';

test('photo and Reel of the same dog share a stem and pet', () => {
  assert.equal(mediaStem('images/reels/lil-bit-2026-08-28.mp4'), 'lil-bit-2026-08-28');
  assert.equal(mediaStem('images/photos/transformation/lil-bit-2026-08-28.jpg'), 'lil-bit-2026-08-28');
  assert.equal(petOf('images/reels/lil-bit-2026-08-28.mp4'), 'lil-bit');
});
test('credit is added once, as the last line', () => {
  const once = withCredit('Fresh and fluffy.', 'Sadie');
  assert.equal(once, 'Fresh and fluffy.\n\nGroomed by Sadie ✂️');
  assert.equal(withCredit(once, 'Sadie'), once);
});
test('unknown media gets no groomer and the issue says so', () => {
  assert.equal(groomerFor('images/reels/joey-2026-08-29.mp4', { 'aummi-2026-08-28': 'Kris' }), null);
  const lines = groomerIssueLines({ pillar: 'transformation', mediaSource: 'images/reels/joey-2026-08-29.mp4', groomer: null });
  assert.match(lines.join('\n'), /not on file for `joey-2026-08-29`/);
});
test('known groomer and exhausted media are shown in the issue', () => {
  assert.match(groomerIssueLines({ pillar: 'transformation', mediaSource: 'x/aummi-2026-08-28.jpg', groomer: 'Kris' })[0], /Groomer:\*\* Kris/);
  assert.match(groomerIssueLines({ pillar: 'transformation', mediaExhausted: true })[0], /already been used/);
  assert.deepEqual(groomerIssueLines({ pillar: 'booking', mediaSource: 'x.jpg' }), []);
});
test('groomer file entries match real before/after media', async () => {
  const byMedia = await loadGroomers();
  const files = [...await readdir(new URL('../images/photos/transformation/', import.meta.url)), ...await readdir(new URL('../images/reels/', import.meta.url))];
  const stems = new Set(files.map(mediaStem));
  for (const [stem, name] of Object.entries(byMedia)) {
    assert.ok(stems.has(stem), `${stem} has no photo or Reel`);
    assert.match(name, /^[A-Z][a-z]+$/, `${stem}: use a first name`);
  }
});
test('before/afters run Tue, Thu and Sat; review, booking and two recruiting days stay', async () => {
  const { weekdayMap } = JSON.parse(await readFile(new URL('../content/pillars.json', import.meta.url)));
  assert.deepEqual(weekdayMap, ['testimonial','hiring','transformation','booking','transformation','hiring','transformation']);
});
