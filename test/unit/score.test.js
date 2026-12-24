// @ts-check
// Expanding music.json: patterns fill the movie, times follow the timeline, and notes come out in seconds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline } from '../../runtime/timeline.js';
import { beatAt, expandMusic } from '../../runtime/audio/score.js';

// 10 s at 120 bpm: 20 beats, 0.5 s each. Scene "b" starts at 3.1 s, nearest beat 6 (3.0 s).
const TL = buildTimeline({ scenes: [{ id: 'a', duration: 3.1 }, { id: 'b', duration: 6.9, lines: [{ id: 'hi', lang: 'en', text: 'Hi.' }] }] }, { lines: { hi: { duration: 1, file: 'hi.wav' } } });
const expand = (track) => expandMusic({ bpm: 120, tracks: [track] }, TL).tracks[0].notes;

test('a pattern repeats until it covers the movie', () => {
  const kicks = expand({ inst: 'kick', drums: 'x...' });
  assert.equal(kicks.length, 20);
  assert.deepEqual([kicks[0].time, kicks[19].time], [0, 9.5]);
  const chords = expand({ inst: 'pad', progression: ['C', 'F', 'G'] });
  assert.deepEqual(chords.map((n) => n.time), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(chords[1].pitch, [53, 57, 60]);
});

test('from and until snap a pattern to the nearest beat; shift and length change every note', () => {
  assert.deepEqual(expand({ inst: 'bass', roots: ['C'], beats: 1, from: 'b', until: 5 }).map((n) => n.time), [3, 3.5, 4, 4.5]);
  const offbeat = expand({ inst: 'keys', progression: ['C'], style: 'pulse', step: 1, shift: 0.5, length: 0.25 });
  assert.deepEqual([offbeat[0].time, offbeat[0].len], [0.25, 0.125]);
});

test('notes count from at, in beats or in seconds', () => {
  assert.deepEqual(expand({ inst: 'bell', at: 'hi + 0.5', notes: [[1, 2, 'C5']] }).map((n) => [n.time, n.len, n.pitch, n.vel]), [[3.6 + 0.5 + 0.5, 1, [72], 0.8]]);
  assert.deepEqual(expand({ inst: 'bell', unit: 'seconds', at: 'b - 0.1', notes: [[1, 2, ['C5', 'E5'], 0.5]] }).map((n) => [n.time, n.len, n.pitch, n.vel]), [[4, 2, [72, 76], 0.5]]);
});

test('notes before the movie are dropped with a warning, whether at or a negative shift put them there', () => {
  const early = expandMusic({ bpm: 120, tracks: [{ inst: 'swell', unit: 'seconds', at: 'a - 0.6', notes: [[0, 0.6, 'C4'], [1, 0.6, 'C4']] }] }, TL);
  assert.deepEqual(early.tracks[0].notes.map((n) => n.time), [0.4]);
  assert.deepEqual(early.warnings, ['tracks[0]: 1 note(s) start before the movie does, and do not play']);
  const shifted = expandMusic({ bpm: 120, tracks: [{ inst: 'hat', drums: 'x.x.', shift: -0.5 }] }, TL);
  assert.equal(shifted.tracks[0].notes[0].time, 0); // hits every half beat; the one at -0.5 beats is gone
  assert.deepEqual(shifted.warnings, ['tracks[0]: shift moves 1 note(s) before the movie starts, and they do not play']);
  const silent = expandMusic({ bpm: 120, tracks: [{ inst: 'bell', unit: 'seconds', notes: [[11, 1, 'C5']] }] }, TL);
  assert.ok(silent.warnings.includes('tracks[0]: plays no notes within the movie'));
});

/** The error or the expanded score of a music.json with these sections, over TL. */
const inSections = (sections, rest = {}) => expandMusic({ bpm: 120, ...rest, sections }, TL);

test('a section starts its patterns on its own first beat, at its own tempo, and ends at the next section', () => {
  const kick = { inst: 'kick', drums: 'x...' };
  const m = inSections([{ from: 0, bpm: 60, tracks: [kick] }, { from: 'b', name: 'fast', bpm: 240, tracks: [kick, { inst: 'keys', progression: ['C', 'F'], until: 5.2 }] }], { tracks: [kick] });
  assert.deepEqual(m.sections, [{ name: null, start: 0, end: 3.1, bpm: 60 }, { name: 'fast', start: 3.1, end: 10, bpm: 240 }]);
  const [whole, slow, fast, keys] = m.tracks;
  assert.deepEqual([whole.bpm, whole.notes.length], [120, 20]); // the movie's own track plays through both sections
  assert.deepEqual(slow.notes.map((n) => n.time), [0, 1, 2, 3]);
  assert.deepEqual([fast.bpm, fast.notes.length, fast.notes[0].time, fast.notes[1].time], [240, 28, 3.1, 3.35]);
  // until is 8.4 of the section's beats, so it snaps to beat 8 and the chord on it does not play.
  assert.deepEqual(keys.notes.map((n) => [n.time, n.pitch[0]]), [[3.1, 48], [4.1, 53]]);
});

test('a section without a tempo takes the score\'s, and a held note stops with its section', () => {
  const m = inSections([{ from: 1, until: 2.5, tracks: [{ inst: 'pad', progression: ['C'] }] }, { from: 'b', tracks: [{ inst: 'pad', progression: ['F'] }] }]);
  assert.equal(m.sections[0].bpm, 120);
  assert.deepEqual(m.tracks[0].notes.map((n) => [n.time, n.len]), [[1, 1.5]]);
  assert.equal(m.tracks[1].notes[0].time, 3.1);
});

test('notes in a section count from its start by default, and do not play outside it', () => {
  const m = inSections([{ from: 'b', bpm: 60, tracks: [
    { inst: 'bell', notes: [[1, 1, 'C5']] },
    { inst: 'swell', unit: 'seconds', at: 'b - 0.6', notes: [[0, 0.6, 'C4'], [1, 0.6, 'C4']] },
  ] }]);
  assert.deepEqual(m.tracks[0].notes.map((n) => n.time), [4.1]);
  assert.deepEqual(m.tracks[1].notes.map((n) => n.time), [3.5]);
  assert.deepEqual(m.warnings, ['sections[0].tracks[1]: 1 note(s) start outside the section, 3.10–10.00 s, and do not play']);
});

test('a beat that falls on the end of a section belongs to the next one', () => {
  // 0.1 + 0.2 comes out just above 0.3, and other tempos come out just below: neither may play a beat twice.
  for (const bpm of [60, 90, 97, 128, 133]) {
    for (const beats of [3, 4, 7]) {
      const m = inSections([{ from: 0.1, until: 0.1 + (beats * 60) / bpm, bpm, tracks: [{ inst: 'kick', drums: 'x', step: 1 }] }]);
      assert.equal(m.tracks[0].notes.length, beats, `${beats} beats at ${bpm} bpm`);
    }
  }
});

test('sections go in order, inside the movie, and names are unique across them', () => {
  const tracks = [{ inst: 'kick', name: 'k', drums: 'x...' }];
  assert.throws(() => inSections([{ from: 'b', tracks }, { from: 'a', tracks }]), /sections\[1\]\.from: 0\.00 s is not after the start of sections\[0\], 3\.10 s/);
  assert.throws(() => inSections([{ from: 'a', until: 'hi', tracks }, { from: 'b', tracks }]), /sections\[0\]\.until: 3\.60 s is after the start of sections\[1\], 3\.10 s/);
  assert.throws(() => inSections([{ from: 'b', until: 'a', tracks }]), /sections\[0\]\.until: 0\.00 s is not after from, 3\.10 s/);
  assert.throws(() => inSections([{ from: 'b + 7', tracks }]), /sections\[0\]\.from: 10\.10 s is outside the movie, which lasts 10\.00 s/);
  assert.throws(() => inSections([{ from: 'a', tracks }, { from: 'b', tracks }]), /sections\[1\]\.tracks\[0\]\.name: "k" is also the name of sections\[0\]\.tracks\[0\]/);
});

test('beatAt counts from the current section, at its tempo, and from the movie between sections', () => {
  const tracks = [{ inst: 'kick', drums: 'x...' }];
  const m = inSections([{ from: 1, until: 2, bpm: 60, tracks }, { from: 'b', bpm: 90, tracks }]);
  assert.deepEqual([0.5, 1, 1.5, 2.5, 3.1].map((T) => beatAt(m, T)), [1, 0, 0.5, 5, 0]);
  assert.ok(Math.abs(beatAt(m, 5.1) - 3) < 1e-9);
});
