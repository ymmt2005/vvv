// @ts-check
// What draw gets from the score: s.notes(name), timed from the scene's start like s.line(), and s.beat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Stage } from '../../runtime/stage.js';

/** A Stage without a canvas, movie or timeline; a test sets those it needs. */
function stage(music) {
  const s = Object.create(Stage.prototype);
  s.music = music;
  return s;
}

test('notes are timed from the scene start, and an unknown name is an error', () => {
  const s = stage({ bpm: 120, gain: 1, duck: 1, fadeOut: 0, warnings: [], sections: [], tracks: [
    { inst: 'bark', name: 'barks', gain: 1, pan: 0, reverb: 0, delay: 0, bpm: 120, end: null, notes: [{ time: 3.35, len: 0.25, pitch: [66], vel: 1 }] },
  ] });
  assert.deepEqual(s.notesOf('barks', 3), [{ start: 3.35 - 3, end: 3.6 - 3, pitch: [66], vel: 1 }]);
  assert.throws(() => s.notesOf('bark', 3), /music\.json has no track named "bark"/);
  assert.throws(() => stage(null).notesOf('barks', 0), /no track named/);
});

test('s.t is 0 on a first frame that falls a rounding error before the scene starts', () => {
  let t;
  const s = stage(null);
  s.timeline = { width: 2, height: 2, duration: 9 };
  s.movie = { scenes: { a: { draw: (_, info) => { t = info.t; } } } };
  s.state = new Map();
  s.drawScene({ save() {}, restore() {}, fillRect() {} }, { id: 'a', start: 1.1 + 2.2, end: 9, duration: 5.7, lines: [] }, 99 / 30);
  assert.equal(t, 0);
});

test('s.beat counts the beats of the section that plays, and is null without music', () => {
  const beatOf = (music, T) => {
    let beat;
    const s = stage(music);
    s.timeline = { width: 2, height: 2, duration: 9 };
    s.movie = { scenes: { a: { draw: (_, info) => { beat = info.beat; } } } };
    s.state = new Map();
    s.drawScene({ save() {}, restore() {}, fillRect() {} }, { id: 'a', start: 0, end: 9, duration: 9, lines: [] }, T);
    return beat;
  };
  const music = { bpm: 60, gain: 1, duck: 1, fadeOut: 0, warnings: [], tracks: [], sections: [{ name: null, start: 2, end: 4, bpm: 120 }] };
  assert.deepEqual([1, 2.5, 5].map((T) => beatOf(music, T)), [1, 1, 5]);
  assert.equal(beatOf(null, 1), null);
});
