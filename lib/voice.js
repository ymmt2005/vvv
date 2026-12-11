// @ts-check
// Voice step: speaks every narration line of script.json and writes
// voice/<line id>.wav plus voice/manifest.json, which the timeline reads.
// A line is regenerated only when its text, language or voice settings change.

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { lineId } from '../runtime/timeline.js';

const run = promisify(execFile);

/** Duration in seconds of a PCM WAV file, read from its header. */
export function wavDuration(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 12;
  let rate = 0;
  let blockAlign = 0;
  while (off + 8 <= buf.length) {
    const id = String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3]);
    const size = dv.getUint32(off + 4, true);
    if (id === 'fmt ') { rate = dv.getUint32(off + 12, true); blockAlign = dv.getUint16(off + 20, true); }
    if (id === 'data') {
      if (!rate) break;
      return Math.min(size, buf.length - off - 8) / blockAlign / rate;
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('not a PCM WAV file');
}

/**
 * Replace whole words with how they should be spoken, from script.json's
 * voice.pronounce.<lang> map, e.g. { "AI": "ay eye", "渋谷": "しぶや" }. Matching is case-sensitive.
 * @param {string} text
 * @param {Record<string, string> | undefined} dict
 */
export function pronounce(text, dict) {
  if (!dict) return text;
  const words = Object.keys(dict).sort((a, b) => b.length - a.length);
  if (!words.length) return text;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // \b does not work for Japanese, so a word boundary here is "not a Latin letter or digit".
  const re = new RegExp(`(?<![A-Za-z0-9])(${esc.join('|')})(?![A-Za-z0-9])`, 'g');
  return text.replace(re, (w) => dict[w]);
}

/**
 * A voice engine turns one line into a WAV file.
 * settings(line) returns everything that changes the audio, so a change regenerates the clip.
 * @typedef {{ id: string, lang: string, text: string, speech?: string, voice?: any }} Line
 * @typedef {{ languages: string[], settings: (line: Line) => Record<string, any>,
 *   speak: (line: Line, settings: any, path: string) => Promise<void> }} Engine
 */

const GEMINI_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
const VERTEX = 'https://aiplatform.googleapis.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * An authenticated Vertex AI client billed to project, or to the gcloud CLI's project when project
 * is not given. Credentials come from Application Default Credentials
 * (gcloud auth application-default login). A request that is rate-limited or meets a passing
 * server error is retried with backoff.
 * @param {string} [project]
 */
export function vertex(project) {
  let token = null;
  let billed = project;
  return async (path, body, what) => {
    if (!billed) {
      billed = (await run('gcloud', ['config', 'get-value', 'project'])).stdout.trim();
      if (!billed || billed === '(unset)') throw new Error('no GCP project: set voice.google.project in script.json, or run "gcloud config set project <id>"');
    }
    token ??= (await run('gcloud', ['auth', 'application-default', 'print-access-token'])).stdout.trim();
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${VERTEX}${path.replaceAll('{project}', encodeURIComponent(billed))}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'x-goog-user-project': billed, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (res.ok) return res.json();
      if (attempt < 4 && [429, 500, 502, 503, 504].includes(res.status)) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new Error(`${what} failed: ${res.status} ${await res.text()}`);
    }
  };
}

/**
 * Every voice the google engine can speak with: the prebuilt voices, the Extended Voice Library
 * and the project's own designed voices, each with id, gender, pitch, language_code, accent and description.
 * search narrows them on Google's side, by name and description.
 * @param {string | undefined} project
 * @param {{ search?: string }} [o]
 */
export async function listVoices(project, o = {}) {
  const call = vertex(project);
  const voices = [];
  let page = '';
  do {
    const q = new URLSearchParams({ pageSize: '50' });
    if (o.search) q.set('search', o.search);
    if (page) q.set('page_token', page);
    const r = await call(`/v1beta1/projects/{project}/locations/global/voices?${q}`, null, 'listing voices');
    voices.push(...(r.voices ?? []));
    page = r.next_page_token;
  } while (page);
  return voices;
}

/**
 * Google Gemini TTS on Vertex AI, billed to script.voice.google.project, or else to the gcloud CLI's project.
 * script.voice.google: { project?, model?, voice: "Charon", style? }. A line may override voice
 * and style in line.voice. Gemini speaks inline tags such as <short pause> or <laugh>.
 * Clips come at 48 kHz, the mix's rate.
 * @returns {Engine}
 */
function googleEngine(script) {
  const g = script.voice?.google ?? {};
  const model = g.model ?? GEMINI_MODELS[0];
  if (!GEMINI_MODELS.includes(model)) throw new Error(`unknown voice.google.model "${model}"; known: ${GEMINI_MODELS.join(', ')}`);
  const call = vertex(g.project);
  return {
    languages: ['en', 'ja', 'zh', 'es', 'fr', 'pt'],
    settings(line) {
      const style = line.voice?.style ?? g.style;
      return {
        engine: 'google', model, lang: line.lang, text: pronounce(line.speech ?? line.text, script.voice?.pronounce?.[line.lang]),
        voice: line.voice?.name ?? g.voice ?? 'Charon', ...(style ? { style } : {}), sampleRate: 48000,
      };
    },
    async speak(line, st, path) {
      const part = { text: st.text, ...(st.style ? { speechMetadata: { style: st.style } } : {}) };
      const json = await call(`/v1/projects/{project}/locations/global/publishers/google/models/${model}:generateContent`, {
        contents: [{ role: 'user', parts: [part] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          responseFormat: [{ audio: { mimeType: 'AUDIO_WAV', sampleRate: st.sampleRate } }],
          // Undocumented, but Vertex accepts it, and a short line such as "東京大学。" needs it to be read as Japanese.
          speechConfig: { languageCode: st.lang, voiceConfig: { voice: st.voice } },
        },
      }, `Google TTS for line "${line.id}"`);
      const data = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
      if (!data) throw new Error(`Google TTS returned no audio for line "${line.id}": ${JSON.stringify(json).slice(0, 500)}`);
      await writeFile(path, Buffer.from(data, 'base64'));
    },
  };
}

export const ENGINES = { google: googleEngine };

// Ids become file names, so allow letters and digits of any script, "_", "-" and ".".
const ID = /^[\p{L}\p{N}_.-]+$/u;

/**
 * Speak every line of <movieDir>/script.json into <movieDir>/voice/.
 * The manifest is saved after each clip, so a failed or interrupted run leaves every clip
 * matching its manifest entry, and the next run resumes where this one stopped.
 * @param {string} movieDir
 * @param {{ force?: boolean, log?: (s: string) => void, engine?: Engine }} [o] engine replaces the script's engine (for tests).
 */
export async function generateVoice(movieDir, o = {}) {
  const log = o.log ?? console.error;
  const script = JSON.parse(await readFile(join(movieDir, 'script.json'), 'utf8'));
  const engineName = script.voice?.engine ?? 'google';
  let engine = o.engine;
  if (!engine) {
    if (!Object.hasOwn(ENGINES, engineName)) throw new Error(`unknown voice engine "${engineName}"; known: ${Object.keys(ENGINES).join(', ')}`);
    engine = ENGINES[engineName](script);
  }
  const outDir = join(movieDir, 'voice');
  await mkdir(outDir, { recursive: true });
  const manifestPath = join(outDir, 'manifest.json');
  const old = existsSync(manifestPath) ? JSON.parse(await readFile(manifestPath, 'utf8')) : { lines: {} };

  // Keep the old entries until this run replaces or drops them; null prototypes make every id an ordinary key.
  const entries = Object.assign(Object.create(null), old.lines ?? {});
  const save = (lines) => writeFile(manifestPath, `${JSON.stringify({ engine: engineName, lines }, null, 2)}\n`);

  const keep = Object.create(null);
  let made = 0;
  for (const scene of script.scenes) {
    for (const [i, raw] of (scene.lines ?? []).entries()) {
      const line = { ...raw, id: raw.id ?? lineId(scene.id, i) };
      if (!ID.test(line.id)) throw new Error(`line id "${line.id}" may contain only letters, digits, "_", "-" and "."`);
      if (!engine.languages.includes(line.lang)) throw new Error(`line "${line.id}": lang must be one of ${engine.languages.join(', ')}`);
      const st = engine.settings(line);
      const hash = createHash('sha256').update(JSON.stringify(st)).digest('hex').slice(0, 16);
      const file = `${line.id}.wav`;
      const path = join(outDir, file);
      const prev = entries[line.id];
      if (o.force || prev?.hash !== hash || !existsSync(path)) {
        const part = `${path}.part`;
        await engine.speak(line, st, part);
        const duration = wavDuration(await readFile(part));
        await rename(part, path);
        entries[line.id] = { file, duration, hash };
        await save(entries);
        made++;
        log(`spoke ${line.id} (${line.lang}, ${st.voice ?? engineName}): ${st.text}`);
      }
      keep[line.id] = entries[line.id];
    }
  }

  await save(keep);
  // Remove clips of lines that no longer exist.
  const files = new Set(Object.values(keep).map((l) => l.file));
  for (const f of await readdir(outDir)) {
    if ((f.endsWith('.wav') || f.endsWith('.part')) && !files.has(f)) await rm(join(outDir, f));
  }
  log(`voice: ${made} line(s) generated, ${Object.keys(keep).length - made} reused`);
}
