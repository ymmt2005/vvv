// @ts-check
// The voice step with a fake engine: what it regenerates, what it keeps, and what it leaves after a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, generateVoice, hearVoice } from '../../lib/voice.js';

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

async function movie(lines) {
  const dir = await mkdtemp(join(tmpdir(), 'vvv-voice-'));
  await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines }] }));
  return dir;
}

const manifest = async (dir) => JSON.parse(await readFile(join(dir, 'voice', 'manifest.json'), 'utf8'));
const quiet = () => {};

test('only changed lines are spoken again, and clips of removed lines are deleted', async () => {
  const dir = await movie([{ lang: 'en', text: 'hello' }, { lang: 'en', text: 'world!' }]);
  const e1 = fakeEngine();
  await generateVoice(dir, { engine: e1, log: quiet });
  assert.deepEqual(e1.spoken, ['a-1', 'a-2']);
  assert.ok(Math.abs((await manifest(dir)).lines['a-2'].duration - 0.6) < 1e-9);

  await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'hello there' }] }] }));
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
  await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'one, much longer now' }, { lang: 'en', text: 'two, changed' }] }] }));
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

test('hearVoice hears each clip once, again when it changes, and vvv voice keeps the transcripts of the clips it keeps', async () => {
  const dir = await movie([{ lang: 'en', text: 'hello', speech: 'hello there' }, { lang: 'en', text: 'world' }]);
  // Only the first line has a clip.
  await assert.rejects(generateVoice(dir, { engine: fakeEngine({ failOn: 'a-2' }), log: quiet }), /engine failed on a-2/);
  const sent = [];
  const call = async (path, body, what) => {
    const id = what.match(/"(.+)"/)[1];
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
  // A full run of vvv voice speaks a-2 and saves the manifest anew.
  const e = fakeEngine();
  await generateVoice(dir, { engine: e, log: quiet });
  assert.deepEqual(e.spoken, ['a-2']);
  assert.equal((await manifest(dir)).lines['a-1'].heard.text, 'heh-LOH thair', 'vvv voice keeps the transcript of a clip it keeps');
  await hearVoice(dir, { engine: fakeEngine(), call: async () => said('wurld'), log: quiet });
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet, force: true });
  assert.equal(sent.length, 3, 'force hears both clips again');
  await writeFile(join(dir, 'voice', 'a-1.wav'), wav(2));
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.equal(sent.length, 4, 'a changed clip is heard again');
});

test('hearVoice does not hear a clip older than its line, and goes on past a line Gemini gives no text for', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: '<laugh>' }, { lang: 'en', text: 'three' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const replies = { 'a-1': said('wun'), 'a-2': { candidates: [{ finishReason: 'SAFETY' }] }, 'a-3': said('three') };
  const sent = [];
  const call = async (path, body, what) => {
    const id = what.match(/"(.+)"/)[1];
    sent.push(id);
    return replies[id];
  };
  const out = await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.deepEqual(out.map((r) => [r.heard, r.why]), [['wun', null], [null, 'Gemini stopped with SAFETY'], ['three', null]]);
  assert.equal((await manifest(dir)).lines['a-2'].heard, undefined, 'a failure is not kept');

  // The script changes, but vvv voice has not run yet.
  await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'won' }, { lang: 'en', text: '<laugh>' }, { lang: 'en', text: 'three' }] }] }));
  const again = await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  assert.deepEqual(again.map((r) => r.why), ['the clip is older than the line: run "vvv voice"', 'Gemini stopped with SAFETY', null]);
  assert.deepEqual(sent, ['a-1', 'a-2', 'a-3', 'a-2']);
});

test('hearVoice keeps what vvv voice wrote while it listened', async () => {
  const dir = await movie([{ lang: 'en', text: 'short' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  const call = async () => {
    // vvv voice speaks a longer line while Gemini listens to the old clip.
    await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'a much longer line' }] }] }));
    await generateVoice(dir, { engine: fakeEngine(), log: quiet });
    return said('short');
  };
  await hearVoice(dir, { engine: fakeEngine(), call, log: quiet });
  const entry = (await manifest(dir)).lines['a-1'];
  assert.ok(Math.abs(entry.duration - 1.8) < 1e-9);
  assert.equal(entry.heard, undefined, 'the transcript of the old clip is not given to the new one');
});

test('hearVoice refuses clips that another engine made', async () => {
  const dir = await movie([{ lang: 'en', text: 'hi' }]);
  await mkdir(join(dir, 'voice'));
  await writeFile(join(dir, 'voice', 'manifest.json'), JSON.stringify({ engine: 'piper-plus', lines: {} }));
  await assert.rejects(hearVoice(dir, { engine: fakeEngine(), call: async () => assert.fail('no call'), log: quiet }), /run "vvv voice" first/);
});

test('a transcript that vvv hear --force writes while vvv voice runs is the one kept', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two' }]);
  await generateVoice(dir, { engine: fakeEngine(), log: quiet });
  await hearVoice(dir, { engine: fakeEngine(), call: async () => said('old'), log: quiet });
  // vvv voice reads the old transcripts, then hears both lines again while it speaks a-2.
  await writeFile(join(dir, 'script.json'), JSON.stringify({ scenes: [{ id: 'a', lines: [{ lang: 'en', text: 'one' }, { lang: 'en', text: 'two!' }] }] }));
  const engine = fakeEngine();
  const speak = engine.speak;
  engine.speak = async (line, st, path) => {
    await hearVoice(dir, { engine: fakeEngine(), call: async () => said('new'), log: quiet, force: true });
    return speak(line, st, path);
  };
  await generateVoice(dir, { engine, log: quiet });
  assert.equal((await manifest(dir)).lines['a-1'].heard.text, 'new');
  assert.deepEqual(await readdir(join(dir, 'voice')), ['a-1.wav', 'a-2.wav', 'manifest.json'], 'no lock is left behind');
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

test('a lock left by a run that died stops vvv voice with a message, and is not taken over', async () => {
  const dir = await movie([{ lang: 'en', text: 'one' }]);
  await mkdir(join(dir, 'voice'));
  const lock = join(dir, 'voice', 'manifest.json.lock');
  // No process has this id: Linux allows at most 2^22.
  await writeFile(lock, '2147483646\n');
  await assert.rejects(generateVoice(dir, { engine: fakeEngine(), log: quiet }),
    /manifest\.json\.lock is held by process 2147483646, which is no longer running: remove the file/);
  assert.equal(await readFile(lock, 'utf8'), '2147483646\n');
});
