// @ts-check
// The voice step with a fake engine: what it regenerates, what it keeps, and what it leaves after a failure;
// and vvv hear with a fake Gemini: what it hears, what it reuses, and how it fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, generateVoice, hearReport, hearVoice } from '../../lib/voice.js';

/** A WAV of `seconds` of silence at 1 kHz, mono 16-bit. */
function wav(seconds) {
  const n = Math.round(seconds * 1000);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(1000, 24);
  b.writeUInt32LE(2000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

/** An engine whose clips last 0.1 s per character, and which can fail on a chosen line. */
function fakeEngine({ failOn = null } = {}) {
  const spoken = [];
  return {
    spoken,
    languages: ['en', 'ja'],
    settings: (line) => ({ text: line.speech ?? line.text }),
    async speak(line, st, path) {
      if (line.id === failOn) throw new Error(`engine failed on ${line.id}`);
      spoken.push(line.id);
      await writeFile(path, wav(st.text.length / 10));
    },
  };
}

/** Write a script.json of one scene "a" with these lines. */
const script = (dir, lines) => writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines }] }));

async function movie(lines) {
  const dir = await mkdtemp(join(tmpdir(), 'vvv-voice-'));
  await script(dir, lines);
  return dir;
}

/** The line id in a Vertex call's description, such as 'hearing line "a-1"'. */
const idOf = (what) => what.match(/"(.+)"/)[1];

const manifest = async (dir) => JSON.parse(await readFile(join(dir, 'voice', 'manifest.json'), 'utf8'));
const heardFile = async (dir) => JSON.parse(await readFile(join(dir, 'voice', 'heard.json'), 'utf8'));
const quiet = () => {};

test('only changed lines are spoken again, and clips of removed lines are deleted', async () => {
  const dir = await movie([{ lang: 'en', text: 'hello' }, { lang: 'en', text: 'world!' }]);
  const e1 = fakeEngine();
  await generateVoice(dir, { engine: e1, log: quiet });
  assert.deepEqual(e1.spoken, ['a-1', 'a-2']);
  assert.ok(Math.abs((await manifest(dir)).lines['a-2'].duration - 0.6) < 1e-9);

  await script(dir, [{ lang: 'en', text: 'hello there' }]);
  const e2 = fakeEngine();
  await generateVoice(dir, { engine: e2, log: quiet });
  assert.deepEqual(e2.spoken, ['a-1']);
  assert.deepEqual(Object.keys((await manifest(dir)).lines), ['a-1']);
  assert.deepEqual(await readdir(join(dir, 'voice')), ['a-1.wav', 'manifest.json']);

  const e3 = fakeEngine();
  await generateVoice(dir, { engine: e3, log: quiet });
  assert.deepEqual(e3.spoken, []);
});

test('a failed run leaves every clip matching its manifest entry, and the next run resumes', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  await script(dir, [{ lang: 'en', text: 'one, much longer now' }, { lang: 'en', text: 'two, changed' }]);
  await assert.rejects(generateVoice(dir, { engine: fakeEngine({ failOn: 'a-2' }), log: quiet }), /engine failed on a-2/);
  const m = await manifest(dir);
  assert.ok(Math.abs(m.lines['a-1'].duration - 2.0) < 1e-9, 'the new clip of a-1 is recorded');
  const again = fakeEngine();
  await generateVoice(dir, { engine: again, log: quiet });
  assert.deepEqual(again.spoken, ['a-2']);
});

test('ids may be Japanese, and ids named after Object.prototype members are ordinary keys', async () => {
  const dir = await movie([{ id: 'はじめ-1', lang: 'ja', text: 'こんにちは' }, { id: 'constructor', lang: 'en', text: 'hi' }, { id: '__proto__', lang: 'en', text: 'hey' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  assert.deepEqual(Object.keys((await manifest(dir)).lines).sort(), ['__proto__', 'constructor', 'はじめ-1']);
  assert.deepEqual((await readdir(join(dir, 'voice'))).sort(), ['__proto__.wav', 'constructor.wav', 'manifest.json', 'はじめ-1.wav']);
  await assert.rejects(generateVoice(await movie([{ id: 'a/b', lang: 'en', text: 'x' }]), { engine: fakeEngine(), log: quiet }), /may contain only/);
});

test('the google engine applies the dictionary to speech text too, and takes a model and a style', () => {
  const engine = ENGINES.google({ voice: { google: { style: 'calm' }, pronounce: { en: { ID: 'eye dee' } } } });
  assert.deepEqual(engine.settings({ id: 'x', lang: 'en', text: 'shown', speech: 'One ID, no IDs.' }), {
    engine: 'google', model: 'gemini-3.8-flash-tts', lang: 'en', text: 'One eye dee, no IDs.', voice: 'Charon', style: 'calm', sampleRate: 48000,
  });
  const st = engine.settings({ id: 'y', lang: 'en', text: 'Hi.', voice: { name: 'Kore', style: 'whispered' } });
  assert.equal(st.voice, 'Kore');
  assert.equal(st.style, 'whispered');
  const lite = ENGINES.google({ voice: { google: { model: 'gemini-3.8-flash-lite-tts' } } });
  assert.equal(lite.settings({ id: 'z', lang: 'en', text: 'Hi.' }).model, 'gemini-3.8-flash-lite-tts');
  assert.equal(lite.settings({ id: 'z', lang: 'en', text: 'Hi.' }).style, undefined);
  assert.throws(() => ENGINES.google({ voice: { google: { model: 'chirp3-hd' } } }), /unknown voice.google.model/);
});

test('clips of another engine are dropped at once, so a failed run never relabels them', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }]);
  await mkdir(join(dir, 'voice'));
  await writeFile(join(dir, 'voice', 'a-2.wav'), wav(1));
  await writeFile(join(dir, 'voice', 'manifest.json'), JSON.stringify({
    engine: 'piper-plus', credits: ['old credit'], lines: { 'a-2': { file: 'a-2.wav', duration: 0.9, rate: 1.1, hash: 'old' } },
  }));
  await assert.rejects(generateVoice(dir, { engine: fakeEngine({ failOn: 'a-2' }), log: quiet }), /engine failed on a-2/);
  const m = await manifest(dir);
  assert.equal(m.engine, 'google');
  assert.deepEqual(Object.keys(m.lines), ['a-1']);
});

const said = (text) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });

test('hearVoice hears each clip once, and again when it changes or with force', async () => {
  const dir = await movie([{ lang: 'en', text: 'hello', speech: 'hello there' }, { lang: 'en', text: 'world' }]);
  // Only the first line has a clip.
  await assert.rejects(generateVoice(dir, { engine: fakeEngine({ failOn: 'a-2' }), log: quiet }), /engine failed on a-2/);
  const sent = [];
  const call = async (path, body, what) => {
    const id = idOf(what);
    sent.push(path);
    assert.equal(body.contents[0].parts[0].inlineData.data, (await readFile(join(dir, 'voice', `${id}.wav`))).toString('base64'));
    return said(' heh-LOH\n thair ');
  };
  const first = await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.deepEqual(first, [
    { id: 'a-1', lang: 'en', text: 'hello', spoken: 'hello there', heard: 'heh-LOH thair', why: null },
    { id: 'a-2', lang: 'en', text: 'world', spoken: 'world', heard: null, why: 'no clip yet: run "vvv voice"' },
  ]);
  assert.deepEqual(sent, ['/v1/projects/{project}/locations/global/publishers/google/models/gemini-4-hydrogen:generateContent']);

  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(sent.length, 1, 'an unchanged clip is not heard again');
  // vvv voice speaks a-2, and leaves the transcripts alone.
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  assert.deepEqual(await readdir(join(dir, 'voice')), ['a-1.wav', 'a-2.wav', 'heard.json', 'manifest.json']);
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(sent.length, 2, 'only the new clip is heard');
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet, force: true });
  assert.equal(sent.length, 4, 'force hears both clips again');
  await writeFile(join(dir, 'voice', 'a-1.wav'), wav(2));
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(sent.length, 5, 'a changed clip is heard again');
});

test('hearVoice does not hear a clip older than its line, and goes on past a line Gemini gives no text for', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: '<laugh>' }, { lang: 'en', text: 'three' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const replies = { 'a-1': said('wun'), 'a-2': { candidates: [{ finishReason: 'SAFETY' }] }, 'a-3': said('three') };
  const sent = [];
  const call = async (path, body, what) => {
    const id = idOf(what);
    sent.push(id);
    return replies[id];
  };
  const out = await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.deepEqual(out.map((r) => [r.heard, r.why]), [['wun', null], [null, 'Gemini stopped with SAFETY'], ['three', null]]);
  assert.deepEqual(Object.keys((await heardFile(dir)).lines), ['a-1', 'a-3'], 'a failure is not kept');

  // The script changes, but vvv voice has not run yet.
  await script(dir, [{ lang: 'en', text: 'won' }, { lang: 'en', text: '<laugh>' }, { lang: 'en', text: 'three' }]);
  const again = await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.deepEqual(again.map((r) => r.why), ['the clip is older than the line: run "vvv voice"', 'Gemini stopped with SAFETY', null]);
  assert.deepEqual(sent, ['a-1', 'a-2', 'a-3', 'a-2']);
});

test('a clip that vvv voice replaces while Gemini listens is heard again next time', async () => {
  const dir = await movie([{ lang: 'en', text: 'short' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const call = async () => {
    // vvv voice speaks a longer line while Gemini listens to the old clip.
    await script(dir, [{ lang: 'en', text: 'a much longer line' }]);
    await generateVoice(dir, { engine: fakeEngine(), log: quiet });
    return said('short');
  };
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.ok(Math.abs((await manifest(dir)).lines['a-1'].duration - 1.8) < 1e-9, 'vvv hear never writes the manifest');
  const out = await hearVoice(dir, { engine: fakeEngine(), call: async () => said('a much longer line'), log: quiet });
  assert.equal(out[0].heard, 'a much longer line', 'the transcript of the old clip is not taken for the new one');
});

test('hearVoice drops the transcripts of removed lines, and hears every clip again when heard.json is broken', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  let calls = 0;
  const call = async () => { calls++; return said('x'); };
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  await script(dir, [{ lang: 'en', text: 'one' }]);
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(calls, 2);
  assert.deepEqual(Object.keys((await heardFile(dir)).lines), ['a-1']);
  await writeFile(join(dir, 'voice', 'heard.json'), '{"lines": {');
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(calls, 3);
});

test('hearVoice refuses clips that another engine made', async () => {
  const dir = await movie([{ lang: 'en', text: 'hi' }]);
  await mkdir(join(dir, 'voice'));
  await writeFile(join(dir, 'voice', 'manifest.json'), JSON.stringify({ engine: 'piper-plus', lines: {} }));
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call: async () => assert.fail('no call'), log: quiet }), /run "vvv voice" first/);
});

test('hearVoice goes on past a clip Gemini refuses, and stops when it cannot use Gemini at all', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const fail = (status) => async (path, body, what) => {
    if (what.includes('a-1')) throw Object.assign(new Error(`${what} failed: ${status} nope`), { status });
    return said('too');
  };
  const out = await hearVoice(dir, { engine: fakeEngine(), call: fail(400), log: quiet });
  assert.deepEqual(out.map((r) => [r.heard, r.why]), [[null, 'hearing line "a-1" failed: 400 nope'], ['too', null]]);
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call: fail(403), log: quiet }), /failed: 403/);
});

test('hearVoice on a movie that has no voice/ yet says to run vvv voice', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }]);
  const out = await hearVoice(dir, { engine: fakeEngine(), call: async () => assert.fail('no call'), log: quiet });
  assert.deepEqual(out.map((r) => r.why), ['no clip yet: run "vvv voice"']);
});

test('hearVoice stops when Gemini refuses every clip it sends, two or all there were', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }, { lang: 'en', text: 'three' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const sent = [];
  const refuse = async (path, body, what) => {
    sent.push(idOf(what));
    throw Object.assign(new Error(`${what} failed: 400 model not allowed`), { status: 400 });
  };
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call: refuse, log: quiet }),
    /Gemini refused all 2 clip\(s\) vvv hear sent, so it cannot hear this movie; the project may not be allowed to use gemini-4-hydrogen\. hearing line "a-2" failed: 400 model not allowed/);
  assert.deepEqual(sent, ['a-1', 'a-2'], 'the third clip is not sent');

  // With the others heard, the one clip left to hear is all there is.
  await hearVoice(dir, { engine: fakeEngine(), call: async (path, body, what) => (idOf(what) === 'a-1' ? refuse(path, body, what) : said('x')), log: quiet }).catch(() => {});
  await script(dir, [{ lang: 'en', text: 'won' }, { lang: 'en', text: 'two' }, { lang: 'en', text: 'three' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call: refuse, log: quiet }), /refused all 1 clip/);
});

test('a run that stops keeps the transcripts it made, and those of the lines it did not reach', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }, { lang: 'en', text: 'three' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  await hearVoice(dir, { engine: fakeEngine(), call: async () => said('old'), log: quiet });
  const call = async (path, body, what) => {
    if (idOf(what) === 'a-2') throw Object.assign(new Error(`${what} failed: 403 no access`), { status: 403 });
    return said('new');
  };
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call, log: quiet, force: true }), /403 no access/);
  const lines = (await heardFile(dir)).lines;
  assert.deepEqual([lines['a-1'].text, lines['a-2'].text, lines['a-3'].text], ['new', 'old', 'old']);
});

test('a transcript entry without text is heard again instead of crashing', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  await hearVoice(dir, { engine: fakeEngine(), call: async () => said('wun'), log: quiet });
  const { clip } = (await heardFile(dir)).lines['a-1'];
  await writeFile(join(dir, 'voice', 'heard.json'), JSON.stringify({ lines: { 'a-1': { clip, text: 5 } } }));
  const out = await hearVoice(dir, { engine: fakeEngine(), call: async () => said('wun again'), log: quiet });
  assert.equal(out[0].heard, 'wun again');
});

test('hearReport prints said only when the text changed, says why a line was not heard, and whether all were', () => {
  const ok = hearReport([{ id: 'a-1', lang: 'ja', text: '角田\nさん', spoken: '角田\nさん', heard: 'かどたさん', why: null }]);
  assert.deepEqual(ok, { text: 'a-1 (ja)\n  text:  角田 さん\n  heard: かどたさん\n', complete: true });
  const not = hearReport([{ id: 'a-2', lang: 'en', text: 'Cybozu', spoken: 'sigh-boh-zoo', heard: null, why: 'refused:\n  400' }]);
  assert.deepEqual(not, { text: 'a-2 (en)\n  text:  Cybozu\n  said:  sigh-boh-zoo\n  heard: (not heard: refused: 400)\n', complete: false });
});
