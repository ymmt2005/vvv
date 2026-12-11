// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterVoices, hearRequest, hearResponse, isMultilingual, listVoices, pronounce, speechRequest, wavDuration } from '../../lib/voice.js';

test('pronounce replaces whole words only, longest first, and is case-sensitive', () => {
  const dict = { AI: 'ay eye', ID: 'eye dee', 'AI Coworker': 'ay eye coworker', Orito: 'Oh-ree-toe' };
  assert.equal(pronounce('Orito gives each AI Coworker an ID.', dict), 'Oh-ree-toe gives each ay eye coworker an eye dee.');
  assert.equal(pronounce('AIDS, said, IDs, ai', dict), 'AIDS, said, IDs, ai');
  assert.equal(pronounce('オリトのAI', dict), 'オリトのay eye');
  assert.equal(pronounce('no dictionary', undefined), 'no dictionary');
});

function wav(rate, channels, frames, extraChunk = false) {
  const data = frames * channels * 2;
  const extra = extraChunk ? 8 + 5 + 1 : 0; // an odd-sized LIST chunk plus its pad byte
  const b = Buffer.alloc(44 + extra + data);
  b.write('RIFF', 0); b.writeUInt32LE(36 + extra + data, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * 2, 28); b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34);
  let o = 36;
  if (extraChunk) { b.write('LIST', o); b.writeUInt32LE(5, o + 4); o += 14; }
  b.write('data', o); b.writeUInt32LE(data, o + 4);
  return new Uint8Array(b);
}

test('wavDuration reads the data chunk, skipping other chunks and their pad byte', () => {
  assert.equal(wavDuration(wav(22050, 1, 22050)), 1);
  assert.equal(wavDuration(wav(24000, 2, 12000, true)), 0.5);
  assert.throws(() => wavDuration(new Uint8Array(44)), /not a PCM WAV/);
});

test('filterVoices matches a language or a region, gender, multilingual voices and every search word', () => {
  const P = 'VOICE_TYPE_PREBUILT';
  const voices = [
    { id: 'charon', type: P, language_code: 'en-US', gender: 'male', description: 'Informative and steady voice. Recommended for technical explainers.' },
    { id: 'en-gb-storyteller-1', type: P, language_code: 'en-GB', gender: 'male', accent: 'Bristol English', description: '27-year-old Nature Documentary Narrator from Bristol.' },
    { id: 'ja-jp-storyteller-5', type: P, language_code: 'ja-JP', gender: 'male', description: '24-year-old Nature Documentary Narrator from Tokyo.' },
    { id: 'ja-jp-csagent-8', type: P, language_code: 'ja-JP', gender: 'female', description: '23-year-old Sales Associate from Tokyo.' },
    { id: 'voice_abc', type: 'VOICE_TYPE_PROMPTED', language_code: 'en-US', gender: 'female', description: 'A warm astronomer.' },
    { id: 'voice_bare', type: 'VOICE_TYPE_PROMPTED', description: 'Designed without metadata.' },
  ];
  const ids = (f) => filterVoices(voices, f).map((v) => v.id);
  assert.deepEqual(ids({ lang: 'ja' }), ['ja-jp-storyteller-5', 'ja-jp-csagent-8', 'voice_bare']);
  assert.deepEqual(ids({ lang: 'en-gb' }), ['en-gb-storyteller-1', 'voice_bare']);
  assert.deepEqual(ids({ lang: 'en', gender: 'Female' }), ['voice_abc']);
  assert.deepEqual(ids({ multilingual: true }), ['charon']);
  // Multilingual voices speak Japanese too, so --lang does not hide them.
  assert.deepEqual(ids({ multilingual: true, lang: 'ja' }), ['charon']);
  assert.deepEqual(ids({ search: 'narrator TOKYO' }), ['ja-jp-storyteller-5']);
  assert.deepEqual(ids({ search: 'bristol' }), ['en-gb-storyteller-1']);
  assert.deepEqual(ids({}), voices.map((v) => v.id));
  assert.equal(isMultilingual({ id: 'voice_abc', type: 'VOICE_TYPE_PROMPTED' }), false);
});

test('listVoices reads every page, caches the list for a day, and refetches when asked or when the cache is broken', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vvv-voices-'));
  const paths = [];
  const call = async (path, body) => {
    assert.equal(body, null);
    paths.push(path);
    return path.includes('page_token=p2') ? { voices: [{ id: 'b' }] } : { voices: [{ id: 'a' }], next_page_token: 'p2' };
  };
  const list = (o) => listVoices('my project', { cacheDir: dir, call, ...o }).then((v) => v.map((x) => x.id));
  const day = 24 * 3600 * 1000;

  assert.deepEqual(await list({ now: 0 }), ['a', 'b']);
  assert.equal(paths.length, 2);
  assert.match(paths[0], /^\/v1beta1\/projects\/\{project\}\/locations\/global\/voices\?pageSize=50$/);
  assert.match(paths[1], /page_token=p2/);
  assert.deepEqual(await readdir(dir), ['voices-my_project.json'], 'one cache file, named after the project, and no temporary file left');

  assert.deepEqual(await list({ now: day - 1 }), ['a', 'b']);
  assert.equal(paths.length, 2, 'a fresh cache answers without a request');
  await list({ now: day - 1, refresh: true });
  assert.equal(paths.length, 4, 'refresh fetches again');
  await list({ now: 2 * day });
  assert.equal(paths.length, 6, 'an expired cache fetches again');

  const file = join(dir, 'voices-my_project.json');
  await writeFile(file, (await readFile(file, 'utf8')).slice(0, 10));
  assert.deepEqual(await list({ now: 2 * day }), ['a', 'b'], 'a truncated cache counts as missing');
  assert.equal(paths.length, 8);
});

test('speechRequest asks for a 48 kHz WAV in the line\'s language and voice, with a style only when one is set', () => {
  const body = speechRequest({ text: 'Hi <laugh>', lang: 'en', voice: 'Kore', sampleRate: 48000 });
  assert.deepEqual(body, {
    contents: [{ role: 'user', parts: [{ text: 'Hi <laugh>' }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      responseFormat: [{ audio: { mimeType: 'AUDIO_WAV', sampleRate: 48000 } }],
      speechConfig: { languageCode: 'en', voiceConfig: { voice: 'Kore' } },
    },
  });
  assert.deepEqual(speechRequest({ text: 'x', lang: 'ja', voice: 'v', style: 'calm', sampleRate: 48000 }).contents[0].parts[0],
    { text: 'x', speechMetadata: { style: 'calm' } });
});

test('hearRequest sends the clip with a prompt that asks for its sound, and caps the answer', () => {
  const body = hearRequest(Buffer.from('RIFF'));
  assert.deepEqual(body.contents[0].parts[0], { inlineData: { mimeType: 'audio/wav', data: 'UklGRg==' } });
  assert.match(body.contents[0].parts[1].text, /Never use kanji/);
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'LOW' } });
});

test('hearResponse takes the text of a finished answer only', () => {
  const answer = (finishReason, parts) => ({ candidates: [{ finishReason, content: { parts } }] });
  assert.deepEqual(hearResponse(answer('STOP', [{ text: 'x', thought: true }, { text: ' a\n b ' }])), { text: 'a b' });
  assert.deepEqual(hearResponse(answer('STOP', [{ text: 'x', thought: true }])), { error: 'Gemini returned no text' });
  assert.deepEqual(hearResponse(answer('MAX_TOKENS', [{ text: 'la la la' }])), { error: 'Gemini stopped with MAX_TOKENS' });
  assert.deepEqual(hearResponse({ promptFeedback: { blockReason: 'OTHER' } }), { error: 'Gemini stopped with OTHER' });
  assert.deepEqual(hearResponse({}), { error: 'Gemini stopped with no candidate' });
});
