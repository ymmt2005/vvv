// @ts-check
// Voice step: speaks every narration line of script.json and writes
// voice/<line id>.wav plus voice/manifest.json, which the timeline reads.
// A line is regenerated only when its text, language or voice settings change.

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { lineId } from '../runtime/timeline.js';
import { CACHE } from './assets.js';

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

/**
 * The GCP project to bill: project when given, or else the gcloud CLI's project.
 * @param {string} [project]
 */
async function gcpProject(project) {
  if (project) return project;
  const id = (await run('gcloud', ['config', 'get-value', 'project'])).stdout.trim();
  if (!id || id === '(unset)') throw new Error('no GCP project: set voice.google.project in script.json, or run "gcloud config set project <id>"');
  return id;
}

/**
 * A Vertex AI client billed to project, or to the gcloud CLI's project when project is not given:
 * call(path, body, what) sends a request and resolves to its JSON response.
 * - path starts with "/v1", and its "{project}" becomes the billed project.
 * - body is the JSON request body, or null for a GET.
 * - what names the request in the error a failure throws.
 * Credentials come from Application Default Credentials (gcloud auth application-default login).
 * A request that is rate-limited or meets a passing server error is retried with backoff, for
 * about a minute: quotas count requests per minute.
 * @param {string} [project]
 * @returns {(path: string, body: object | null, what: string) => Promise<any>}
 */
function vertex(project) {
  let token = null;
  let billed = project;
  return async (path, body, what) => {
    billed = await gcpProject(billed);
    token ??= (await run('gcloud', ['auth', 'application-default', 'print-access-token'])).stdout.trim();
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${VERTEX}${path.replaceAll('{project}', encodeURIComponent(billed))}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'x-goog-user-project': billed, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (res.ok) return res.json();
      if (attempt < 5 && [429, 500, 502, 503, 504].includes(res.status)) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      throw new Error(`${what} failed: ${res.status} ${await res.text()}`);
    }
  };
}

const VOICES_TTL = 24 * 3600 * 1000;

/**
 * Every voice the google engine can speak with: the prebuilt voices, the Extended Voice Library
 * and the project's own designed voices, each with id, type, gender, pitch, language_code, accent,
 * persona and description. Listing takes dozens of requests, and Google allows only a few a
 * minute, so the list is cached for a day in VVV's cache directory; refresh fetches it again.
 * A cache file that cannot be read counts as missing.
 * @param {string | undefined} project
 * @param {{ refresh?: boolean, cacheDir?: string, call?: ReturnType<typeof vertex>, now?: number }} [o]
 *   cacheDir, call and now replace the cache directory, the Vertex AI client and the clock (for tests).
 * @returns {Promise<any[]>}
 */
export async function listVoices(project, o = {}) {
  const billed = await gcpProject(project);
  const dir = o.cacheDir ?? CACHE;
  const now = o.now ?? Date.now();
  const path = join(dir, `voices-${billed.replace(/[^A-Za-z0-9_.-]/g, '_')}.json`);
  if (!o.refresh) {
    const cached = await readFile(path, 'utf8').then(JSON.parse, () => null).catch(() => null);
    if (Array.isArray(cached?.voices) && now - cached.fetched < VOICES_TTL) return cached.voices;
  }
  const call = o.call ?? vertex(billed);
  const voices = [];
  let page = '';
  do {
    const q = new URLSearchParams({ pageSize: '50' });
    if (page) q.set('page_token', page);
    const r = await call(`/v1beta1/projects/{project}/locations/global/voices?${q}`, null, 'listing voices');
    voices.push(...(r.voices ?? []));
    page = r.next_page_token;
  } while (page);
  // Write a whole new file and rename it over the old one, so a reader never sees half of it.
  await mkdir(dir, { recursive: true });
  const part = `${path}.${process.pid}.part`;
  await writeFile(part, JSON.stringify({ fetched: now, voices }));
  await rename(part, path);
  return voices;
}

/**
 * Whether a voice from listVoices speaks every language. The API does not say; the Gemini voices
 * with a bare name, such as "charon", do, while the library's voices are native to the language in
 * their id, such as "ja-jp-storyteller-5".
 * @param {{ id: string, type?: string }} v
 */
export function isMultilingual(v) {
  return v.type === 'VOICE_TYPE_PREBUILT' && /^[a-z]+$/.test(v.id);
}

/**
 * The voices that match every filter given.
 * lang: a language ("en") or a language with its region ("en-GB"), matched against language_code.
 *   A voice with no language_code, such as one designed without it, passes.
 * gender: female, male or neutral. multilingual: only the voices that speak every language, which
 *   speak lang too, so lang does not narrow them.
 * search: words that must all appear, in any case, in the id, name, accent, persona or description.
 * @param {any[]} voices
 * @param {{ lang?: string, gender?: string, multilingual?: boolean, search?: string }} f
 */
export function filterVoices(voices, f) {
  const lang = f.multilingual ? undefined : f.lang?.toLowerCase();
  const gender = f.gender?.toLowerCase();
  const words = (f.search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return voices.filter((v) => {
    const code = (v.language_code ?? '').toLowerCase();
    if (lang && code && code !== lang && code.split('-')[0] !== lang) return false;
    if (gender && v.gender !== gender) return false;
    if (f.multilingual && !isMultilingual(v)) return false;
    const hay = [v.id, v.display_name, v.accent, v.persona, v.description].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * The generateContent request body that speaks one line, from the settings googleEngine gives it.
 * @param {{ text: string, lang: string, voice: string, style?: string, sampleRate: number }} st
 */
export function speechRequest(st) {
  return {
    contents: [{ role: 'user', parts: [{ text: st.text, ...(st.style ? { speechMetadata: { style: st.style } } : {}) }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      responseFormat: [{ audio: { mimeType: 'AUDIO_WAV', sampleRate: st.sampleRate } }],
      // Undocumented, but Vertex accepts it, and a short line such as "東京大学。" needs it to be read as Japanese.
      speechConfig: { languageCode: st.lang, voiceConfig: { voice: st.voice } },
    },
  };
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
      const json = await call(`/v1/projects/{project}/locations/global/publishers/google/models/${model}:generateContent`,
        speechRequest(st), `Google TTS for line "${line.id}"`);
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

  // Keep the old entries until this run replaces or drops them, unless another engine made them: the
  // manifest names one engine for all its clips. Null prototypes make every id an ordinary key.
  const sameEngine = old.engine === undefined || old.engine === engineName;
  const entries = Object.assign(Object.create(null), sameEngine ? old.lines ?? {} : {});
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
