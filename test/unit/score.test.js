// @ts-check
// Expanding music.json: patterns fill the movie, times follow the timeline, and notes come out in seconds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, scenesAt } from '../../runtime/timeline.js';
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

/** A music.json with these sections, expanded over TL. */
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

/** A timeline with scenes a, b, c and so on, of these lengths in seconds. */
const scenes = (...durations) => buildTimeline({ scenes: durations.map((duration, i) => ({ id: 'abcdef'[i], duration })) }, null);

test('a beat that falls on the end of a section belongs to the next one, also when the scene length is rounded', () => {
  const kick = { inst: 'kick', drums: 'x', step: 1 };
  const kicks = (bpm, duration) => expandMusic({ bpm, sections: [{ from: 'a', tracks: [kick] }, { from: 'b', tracks: [kick] }] }, scenes(duration, 4)).tracks[0].notes.length;
  assert.equal(kicks(120, 8), 16);
  assert.equal(kicks(124, 7.742), 16); // 16 beats last 7.7419 s
  assert.equal(kicks(140, 6.86), 16); // 6.857 s
  assert.equal(kicks(124, 7.8), 17); // the 17th beat is 58 ms before the end, so it is meant to play
});

test('sections may use any way to write the time of a scene', () => {
  const kick = { inst: 'kick', drums: 'x...' };
  // Scene c starts at 3.3000000000000003 s.
  const m = expandMusic({ sections: [{ from: 'a', until: 'c', tracks: [kick] }, { from: 3.3, tracks: [kick] }] }, scenes(1.1, 2.2, 4));
  assert.deepEqual(m.sections.map((s) => [s.start, s.end]), [[0, 3.3], [3.3, 1.1 + 2.2 + 4]]);
  // "c - 0.8" is -1.1e-16 s, for a section and for a note of the movie's own tracks.
  const early = expandMusic({ tracks: [{ inst: 'bell', at: 'c - 0.8', notes: [[0, 1, 'C5']] }], sections: [{ from: 'c - 0.8', tracks: [kick] }] }, scenes(0.1, 0.7, 4));
  assert.deepEqual([early.sections[0].start, early.tracks[0].notes[0].time, early.warnings], [0, 0, []]);
  // Two names for one time leave nothing in between.
  assert.throws(() => expandMusic({ sections: [{ from: 3.3, tracks: [kick] }, { from: 'c', tracks: [kick] }] }, scenes(1.1, 2.2, 4)), /sections\[1\]\.from: 3\.30 s is not after/);
  assert.throws(() => expandMusic({ sections: [{ from: 3.3, until: 'c', tracks: [kick] }] }, scenes(1.1, 2.2, 4)), /sections\[0\]\.until: 3\.30 s is not after/);
});

test('from and until of a track include and exclude a note at the same time, however it is written', () => {
  const bell = (o) => expandMusic({ tracks: [{ inst: 'bell', unit: 'seconds', notes: [[1, 1, 'C5'], [3.3, 1, 'C5']], ...o }] }, scenes(1.1, 2.2, 4)).tracks[0].notes.map((n) => n.time);
  assert.deepEqual(bell({ from: 'c' }), [3.3]);
  assert.deepEqual(bell({ until: 'b + 2.2' }), [1]);
});

test('a note on the start of its section plays, and one on its end does not, when its time is a floating-point error off', () => {
  // 2.3 s less half a beat is 1.7999999999999998 s, and the section starts at 1.8 s.
  const lead = expandMusic({ bpm: 60, sections: [{ from: 'b', tracks: [{ inst: 'lead', at: 'b + 0.5', notes: [[-0.5, 1, 'C5']] }] }] }, scenes(1.8, 4));
  assert.deepEqual([lead.tracks[0].notes.map((n) => n.time), lead.warnings], [[1.8], []]);
  // Half a beat after 0.1 s is 0.6 s, and the section ends at 0.1 + 0.1 + 0.4 = 0.6000000000000001 s.
  const end = expandMusic({ bpm: 60, sections: [{ from: 'b', until: 'd', tracks: [{ inst: 'lead', notes: [[0, 1, 'C5'], [0.5, 1, 'C5']] }] }] }, scenes(0.1, 0.1, 0.4, 4));
  assert.deepEqual(end.tracks[0].notes.map((n) => n.time), [0.1]);
  // Three steps of 0.7 beats are 2.0999999999999996.
  const hat = inSections([{ from: 'b', tracks: [{ inst: 'hat', drums: 'x', step: 0.7, shift: -2.1 }] }]);
  assert.deepEqual([hat.tracks[0].notes[0].time, hat.warnings], [3.1, ['sections[0].tracks[0]: shift moves 3 note(s) before the section starts, and they do not play']]);
});

test('a pattern with a negative shift still fills its section to the end', () => {
  const tracks = [{ inst: 'kick', drums: 'x...', shift: -0.25 }, { inst: 'pad', progression: ['C', 'F'], shift: -4 }];
  const m = inSections([{ from: 1, until: 5, tracks }]);
  assert.deepEqual(m.tracks[0].notes.map((n) => n.time), [1.375, 1.875, 2.375, 2.875, 3.375, 3.875, 4.375, 4.875]);
  assert.deepEqual(m.tracks[1].notes.map((n) => [n.time, n.pitch[0]]), [[1, 53], [3, 48]]);
});

test('until past the end of the movie is the end of the movie, and a held note of any track ends with its section', () => {
  const m = inSections([{ from: 'b', until: 'b + 60', tracks: [{ inst: 'pad', notes: [[2, 99, 'C4']] }] }]);
  assert.deepEqual([m.sections[0].end, m.tracks[0].end], [10, 10]);
  assert.deepEqual(m.tracks[0].notes.map((n) => [n.time, n.len]), [[4.1, 10 - 4.1]]);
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
  assert.deepEqual([0.5, 1, 1.5, 2.5, 3.1].map((T) => beatAt(m, T, 10)), [1, 0, 0.5, 5, 0]);
  // The preview shows the movie's end itself when it stops: the last section still plays there, but not one that ended before.
  assert.equal(beatAt(m, 10, 10), (6.9 * 90) / 60);
  assert.equal(beatAt(m, 2, 10), 4);
});

test('s.beat starts again on the first frame of a scene with a section, together with the picture', () => {
  const kick = { inst: 'kick', drums: 'x...' };
  for (const [a, b, first] of [[1.1, 2.2, 99], [32 / 30, 1, 62], [1.0666667, 1, 62]]) {
    const tl = scenes(a, b, 4);
    const m = expandMusic({ bpm: 61, sections: [{ from: 'a', tracks: [kick] }, { from: 'c', tracks: [kick] }] }, tl);
    const frame = (i) => [scenesAt(tl, i / 30).cur.id, beatAt(m, i / 30, tl.duration)];
    assert.deepEqual([frame(first - 1), frame(first)], [['b', ((first - 1) / 30) * 61 / 60], ['c', 0]]);
  }
});

test('beatAt is a whole number on every frame that falls on a beat', () => {
  const m = inSections([{ from: 'b', bpm: 120, tracks: [{ inst: 'kick', drums: 'x...' }] }]);
  // At 30 fps scene b starts on frame 93, and a beat lasts 15 frames.
  for (let beat = 0; beat < 13; beat++) assert.equal(beatAt(m, (93 + beat * 15) / 30, 10), beat);
  assert.ok(Math.abs(beatAt(m, 94 / 30, 10) - 1 / 15) < 1e-9);
});
