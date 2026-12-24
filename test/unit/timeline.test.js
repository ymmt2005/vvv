// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, captionAt, scenesAt, stripTags, timeOf } from '../../runtime/timeline.js';

const VOICE = { lines: { 'a-1': { duration: 2, file: 'a-1.wav' }, b1: { duration: 1, file: 'b1.wav' } } };

const script = (extra = {}) => ({
  timing: { lead: 0.5, gap: 0.3, tail: 0.7 },
  scenes: [
    { id: 'a', lines: [{ lang: 'en', text: 'one' }] },
    { id: 'b', duration: 5, transition: 0.6, lines: [{ id: 'b1', lang: 'en', text: 'two' }] },
  ],
  ...extra,
});

test('lines are placed after the lead, and a scene lasts until its tail or its duration', () => {
  const tl = buildTimeline(script(), VOICE);
  const [a, b] = tl.scenes;
  assert.deepEqual([a.start, a.end], [0, 3.2]); // 0.5 lead + 2 clip + 0.7 tail
  assert.deepEqual(a.lines.map((l) => [l.id, l.start, l.end]), [['a-1', 0.5, 2.5]]);
  assert.deepEqual([b.start, b.end], [3.2, 8.2]); // the 5 s duration beats 0.5 + 1 + 0.7
  assert.equal(tl.frames, Math.round(tl.duration * 30));
  assert.deepEqual(tl.warnings, []);
});

test('credits get an automatic credits scene', () => {
  const tl = buildTimeline(script({ credits: ['Made with VVV'] }), VOICE);
  assert.deepEqual(tl.credits, ['Made with VVV']);
  const last = tl.scenes[tl.scenes.length - 1];
  assert.equal(last.id, 'credits');
  assert.equal(last.duration, 3);
});

test('no credits means no credits scene, and a line without a clip gets an estimate and a warning', () => {
  const silent = { scenes: [{ id: 'a', duration: 2 }] };
  assert.deepEqual(buildTimeline(silent, VOICE).credits, []);
  assert.equal(buildTimeline(silent, VOICE).scenes.length, 1);
  const unvoiced = buildTimeline({ scenes: [{ id: 'x', lines: [{ lang: 'ja', text: 'こんにちは' }] }] }, VOICE);
  assert.match(unvoiced.warnings[0], /line "x-1" has no voice clip/);
});

test('duplicate ids and empty scenes are refused', () => {
  assert.throws(() => buildTimeline({ scenes: [{ id: 'a', duration: 1 }, { id: 'a', duration: 1 }] }, null), /duplicate scene id/);
  assert.throws(() => buildTimeline({ scenes: [{ id: 'a' }] }, null), /neither lines nor a duration/);
});

test('scenesAt crossfades only inside a transition', () => {
  const tl = buildTimeline(script(), { lines: VOICE.lines });
  const b = tl.scenes[1];
  assert.equal(scenesAt(tl, b.start - 0.01).cur.id, 'a');
  const mid = scenesAt(tl, b.start + 0.3);
  assert.equal(mid.cur.id, 'b');
  assert.equal(mid.prev?.id, 'a');
  assert.ok(Math.abs(mid.mix - 0.5) < 1e-9);
  assert.equal(scenesAt(tl, b.start + 0.7).prev, null);
  assert.equal(scenesAt(tl, tl.duration + 10).cur.id, 'b');
});

test('a scene that starts on a frame is shown from that frame on, however its start adds up', () => {
  const check = (fps, a, b, frame) => {
    const tl = buildTimeline({ fps, scenes: [{ id: 'a', duration: a }, { id: 'b', duration: b }, { id: 'c', duration: 2 }] }, null);
    assert.deepEqual([frame - 1, frame].map((f) => scenesAt(tl, f / fps).cur.id), ['b', 'c'], `${a} s + ${b} s at ${fps} fps`);
  };
  for (const fps of [24, 30, 60]) {
    for (let a = 1; a < 40; a++) {
      for (let b = 1; b < 40; b++) {
        check(fps, a / fps, b / fps, a + b); // whole frames, such as 32 / 30 s
        check(fps, Number((a / fps).toFixed(7)), b / fps, a + b);
        if (((a + b) * fps) % 10 === 0) check(fps, a / 10, b / 10, ((a + b) * fps) / 10); // tenths, such as 1.1 + 2.2 s
      }
    }
  }
});

test('a crossfade starts at 0 on the first frame of its scene, never below', () => {
  const tl = buildTimeline({ scenes: [{ id: 'a', duration: 1.1 }, { id: 'b', duration: 2.2 }, { id: 'c', duration: 4, transition: 1 }] }, null);
  const { cur, prev, mix } = scenesAt(tl, 99 / 30);
  assert.deepEqual([cur.id, prev?.id, mix], ['c', 'b', 0]);
});

test('ids named after Object.prototype members are ordinary ids', () => {
  const s = { scenes: [{ id: 'constructor', lines: [{ id: 'toString', lang: 'en', text: 'hi' }, { id: '__proto__', lang: 'en', text: 'yo' }] }] };
  const tl = buildTimeline(s, { lines: JSON.parse('{"__proto__": {"duration": 1, "file": "__proto__.wav"}}') });
  assert.ok(Number.isFinite(tl.duration));
  assert.deepEqual(tl.lines.map((l) => [l.id, l.estimated]), [['toString', true], ['__proto__', false]]);
  assert.deepEqual(tl.credits, []);
});

test('the caption of the line being spoken wins over one that is fading out', () => {
  const tl = buildTimeline({ timing: { lead: 0, gap: 0, tail: 0 }, scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }] }] },
    { lines: { 'a-1': { duration: 1, file: 'a-1.wav' }, 'a-2': { duration: 1, file: 'a-2.wav' } } });
  assert.equal(captionAt(tl, 0.5)?.line.id, 'a-1');
  assert.equal(captionAt(tl, 1.0)?.line.id, 'a-2', 'line 2 starts at 1.0 s with no gap');
  assert.equal(captionAt(tl, 2.1)?.line.id, 'a-2', 'the last caption lingers after its line');
  assert.equal(captionAt(tl, 2.5), null);
  assert.ok((captionAt(tl, 1.0)?.alpha ?? 0) < 1, 'a new caption fades in');
});

test('a scene with a chapter title starts a chapter that lasts until the next one, and the first starts at 0', () => {
  const tl = buildTimeline({
    scenes: [
      { id: 'cold-open', duration: 2 },
      { id: 'a', chapter: ' Why ', duration: 3 },
      { id: 'b', duration: 1 },
      { id: 'c', chapter: 'How', duration: 4 },
    ],
    credits: ['thanks'],
  }, null);
  assert.deepEqual(tl.chapters, [{ title: 'Why', start: 0, end: 6 }, { title: 'How', start: 6, end: 13 }]); // the credits card belongs to the last chapter
  assert.deepEqual(tl.scenes.map((s) => s.chapter), [null, 'Why', null, 'How', null]);
  assert.deepEqual(buildTimeline({ scenes: [{ id: 'a', duration: 1 }] }, null).chapters, []);
  for (const chapter of ['', '  ', 'two\nlines', 3]) {
    assert.throws(() => buildTimeline({ scenes: [{ id: 'a', duration: 1, chapter }] }, null), /chapter must be a one-line title/);
  }
});

test('timeOf reads seconds, and scene or line ids with an offset', () => {
  const tl = buildTimeline(script(), VOICE);
  assert.deepEqual(timeOf(tl, 2.5), { time: 2.5 });
  assert.deepEqual(timeOf(tl, 'b'), { time: 3.2 });
  assert.deepEqual(timeOf(tl, 'b1 - 0.5'), { time: 3.2 });
  assert.deepEqual(timeOf(tl, ' a-1 + 1.25 '), { time: 1.75 });
  assert.deepEqual(timeOf(tl, 'bee'), { error: 'no scene or line "bee"', unknownId: 'bee' });
  assert.match(/** @type {any} */ (timeOf(tl, 'b +1')).error, /is not a time/);
});

test('stripTags removes inline tags, keeping a space between Latin words and a line break', () => {
  assert.equal(stripTags('Wait... <short pause> did you hear that? <gasp> Someone is here.'), 'Wait... did you hear that? Someone is here.');
  assert.equal(stripTags('<cough> Thank you! <throat-clearing>'), 'Thank you!');
  assert.equal(stripTags('Hello <laugh>, friend'), 'Hello, friend');
  assert.equal(stripTags('Hi<laugh> there, and hi <laugh>there'), 'Hi there, and hi there');
  assert.equal(stripTags('one <laugh> <sigh> two'), 'one two');
  assert.equal(stripTags('First line\n<sigh> second'), 'First line\nsecond');
  assert.equal(stripTags('えっと… <short pause> 実は、<laugh> まだです。'), 'えっと…実は、まだです。');
  assert.equal(stripTags('Wait<short pause>what? (<laugh>yes)'), 'Wait what? (yes)');
  assert.equal(stripTags('"Yes" <laugh> he said <whispers> "run," and the dogs\' <sigh> bowls'), '"Yes" he said "run," and the dogs\' bowls');
  assert.equal(stripTags('"<laugh>Yes," she said "now<sigh>" then'), '"Yes," she said "now" then');
  assert.equal(stripTags('A <laugh>\n<sigh> B'), 'A\nB');
  assert.equal(stripTags('First.\n\n<long pause>\n\nSecond.'), 'First.\n\nSecond.');
  assert.equal(stripTags('Use the <input> element, a Map<string>, a < b and <Not a tag>.'), 'Use the <input> element, a Map<string>, a < b and <Not a tag>.');
});

test('movie.js and the subtitles get text without inline tags, and an explicit caption is kept as written', () => {
  const tl = buildTimeline({ scenes: [{ id: 'a', lines: [
    { lang: 'en', text: 'Well <laugh> maybe.' },
    { lang: 'en', text: 'Hi <sigh>', caption: 'Hi <sigh>' },
    { lang: 'en', text: '<laugh>' },
  ] }] }, { lines: {} });
  assert.deepEqual(tl.lines.map((l) => l.caption), ['Well maybe.', 'Hi <sigh>', false], 'a line that is only a tag has no subtitle');
  assert.deepEqual(tl.lines.map((l) => l.text), ['Well maybe.', 'Hi', '']);
});

test('clips from an engine VVV no longer has are left out, with a warning', () => {
  const old = { engine: 'piper-plus', credits: ['音声: x'], lines: { 'a-1': { duration: 2, file: 'a-1.wav', rate: 1.1 } } };
  const tl = buildTimeline({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'one' }] }] }, old);
  assert.equal(tl.lines[0].file, null);
  assert.match(tl.warnings[0], /voice\/ holds clips from piper-plus, which VVV no longer uses\. Run "vvv voice"/);
  const now = buildTimeline({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'one' }] }] }, { ...old, engine: 'google' });
  assert.equal(now.lines[0].file, 'a-1.wav');
});
