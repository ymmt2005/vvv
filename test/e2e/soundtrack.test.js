// @ts-check
// Renders small scores in Chrome and measures the audio.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withMovie } from '../../lib/browser.js';
import { fixture } from './helpers.js';

/**
 * The peak level of the soundtrack of a score in 30 ms from each of the times.
 * @param {number[]} durations the scenes' lengths in seconds; the scenes are named a, b and so on
 * @param {import('../../runtime/audio/score.js').MusicSpec} score
 * @param {number[]} times
 */
function levels(durations, score, times) {
  // Any movie will do: the page only has to serve the runtime.
  return withMovie(fixture('sync'), (page) => page.evaluate(async ({ durations, score, times }) => {
    const load = (path) => import(path);
    const { buildTimeline } = await load('/runtime/timeline.js');
    const { expandMusic } = await load('/runtime/audio/score.js');
    const { renderSoundtrack } = await load('/runtime/audio/soundtrack.js');
    const timeline = buildTimeline({ scenes: durations.map((duration, i) => ({ id: 'abcdef'[i], duration })) }, null);
    const buf = await renderSoundtrack({ timeline, music: expandMusic(score, timeline), voiceBase: location.href });
    const d = buf.getChannelData(0);
    return times.map((t) => d.slice(Math.round(t * buf.sampleRate), Math.round((t + 0.03) * buf.sampleRate)).reduce((p, x) => Math.max(p, Math.abs(x)), 0));
  }, { durations, score, times }));
}

test('the echo repeats every 0.75 beats at the tempo of its section', async () => {
  const tracks = [{ inst: 'hat', delay: 1, notes: /** @type {any} */ ([[0, 0.05, 'C4', 1]]) }];
  const score = { bpm: 200, sections: [{ from: 'a', bpm: 60, tracks }, { from: 'b', bpm: 120, tracks }, { from: 'c', bpm: 20, tracks }] };
  const at = { quiet: [0.5, 1.2, 4.6, 7, 8], echo: [0.75, 4.375, 8.25] };
  const got = await levels([4, 2, 4], score, [...at.quiet, ...at.echo]);
  const quiet = got.slice(0, at.quiet.length);
  const echo = got.slice(at.quiet.length);
  assert.ok(Math.min(...echo) > 5 * Math.max(...quiet), `echoes ${echo}, between them ${quiet}`);
});

test('a note that still sounds at the end of its section fades out there', async () => {
  // A pad takes 0.8 s to reach its level, and a bell rings for seconds.
  for (const inst of ['pad', 'bell']) {
    const [before, after, later] = await levels([2, 3], { sections: [{ from: 'a', until: 'b', tracks: [{ inst, notes: [[3, 1, 'C4']] }] }], bpm: 100 }, [1.95, 2.2, 2.7]);
    assert.ok(before > 0.005, `${inst} sounds in its section: ${before}`);
    assert.ok(after < 1e-4 && later < 1e-4, `${inst} is silent after it: ${after}, ${later}`);
  }
});
