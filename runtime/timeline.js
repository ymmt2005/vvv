// @ts-check
// Timeline: turns a storyboard (script.json) and the voice manifest into
// absolute start and end times for every scene and narration line.
// Pure code with no browser or Node APIs, so both sides import it.

/**
 * @typedef {{ id: string, lang: string, text: string, speech?: string, caption?: string | false, who?: string,
 *             voice?: { name?: string, style?: string } }} ScriptLine
 * @typedef {{ id: string, chapter?: string, duration?: number, transition?: number, lead?: number, gap?: number, tail?: number, lines?: ScriptLine[] }} ScriptScene
 * @typedef {{ lead: number, gap: number, tail: number }} Timing
 * @typedef {{ title?: string, description?: string, lang?: string, poster?: number | string,
 *             size?: [number, number], fps?: number, captions?: boolean, timing?: Partial<Timing>,
 *             credits?: string[], creditsDuration?: number, voice?: object, scenes: ScriptScene[] }} Script
 * @typedef {{ duration: number, file: string }} VoiceClip
 * @typedef {{ engine?: string, lines: Record<string, VoiceClip> }} VoiceManifest
 * @typedef {{ id: string, lang: string, text: string, who: string | null, caption: string | false, start: number, end: number,
 *             file: string | null, estimated: boolean }} TimedLine
 * @typedef {{ id: string, index: number, chapter: string | null, start: number, end: number, duration: number, transition: number, lines: TimedLine[] }} TimedScene
 * @typedef {{ title: string, start: number, end: number }} Chapter
 * @typedef {{ width: number, height: number, fps: number, duration: number, frames: number, captions: boolean,
 *             credits: string[], chapters: Chapter[], scenes: TimedScene[], lines: TimedLine[], warnings: string[] }} Timeline
 */

export const DEFAULT_TIMING = Object.freeze({ lead: 0.5, gap: 0.35, tail: 0.8 });

// The tags that Google's Gemini TTS documents. Other text in angle brackets, such as <input>, is kept.
const TAG_NAMES = [
  'short pause', 'long pause', 'argh', 'breath', 'heavy breath', 'exhales', 'cackle', 'cheer', 'chuckle', 'chuckles',
  'cough', 'cry', 'gasp', 'giggle', 'groan', 'growl', 'grunt', 'grr', 'hiss', 'laugh', 'laughter', 'moan', 'pant',
  'pff', 'phew', 'scream', 'shout', 'shriek', 'sigh', 'sighs', 'sneeze', 'snicker', 'snort', 'sob', 'throat-clearing',
  'tsk', 'whimper', 'whispers', 'whispering', 'yawn',
];
const TAG_ONE = `<(?:${TAG_NAMES.join('|')})>`;
const TAGS = new RegExp(String.raw`(\s*)${TAG_ONE}(?:\s*${TAG_ONE})*(\s*)`, 'g');
const TAG_SPLIT = new RegExp(TAG_ONE);
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/u;
const OPENING = /[(\[{“‘¿¡]/;
const CLOSING = /[,.!?;:)\]}…”’]/;
const STRAIGHT = /['"]/;

/**
 * Remove the voice engine's inline tags, such as <short pause> or <laugh>, from text that is shown
 * on screen. A run of tags keeps the most line breaks that stood together in it, so a paragraph
 * break stays one. Between two words it leaves a space, but nothing at either end of the text,
 * next to Japanese or Chinese, after an opening bracket or quote, or before closing punctuation.
 * A straight quote opens when no word is before it, and closes when no word follows it.
 * @param {string} text
 */
export function stripTags(text) {
  return text.replace(TAGS, (m, before, after, off, s) => {
    const prev = s[off - 1];
    const next = s[off + m.length];
    if (!prev || !next) return '';
    const breaks = Math.max(...m.split(TAG_SPLIT).map((ws) => ws.split('\n').length - 1));
    if (breaks) return '\n'.repeat(breaks);
    const opens = OPENING.test(prev) || (STRAIGHT.test(prev) && !/\S/.test(s[off - 2] ?? ''));
    const closes = CLOSING.test(next) || (STRAIGHT.test(next) && !/[^\s,.!?;:)\]}…]/.test(s[off + m.length + 1] ?? ''));
    return CJK.test(prev) || CJK.test(next) || opens || closes ? '' : ' ';
  });
}

/** Rough speaking time when a line has no voice clip yet, so a preview still works. */
export function estimateSpeech(text, lang) {
  const chars = [...text].length;
  return lang === 'ja' ? 0.6 + chars * 0.14 : 0.6 + text.split(/\s+/).length * 0.36;
}

/** The id of the i-th line (0-based) of a scene when the line has no id. */
export function lineId(sceneId, i) {
  return `${sceneId}-${i + 1}`;
}

/**
 * A sum of times in seconds without its floating-point error, so that 1.1 + 2.2 is 3.3. A scene that starts on a frame
 * then starts at exactly that frame's time, and two ways to write one time are equal. Adding 0 turns -0 into 0.
 */
const exact = (t) => Math.round(t * 1e9) / 1e9 + 0;

/**
 * Place every scene and line on the timeline. Line lengths come from the voice clips,
 * or from an estimate (with a warning) for lines that have none yet.
 * @param {Script} script
 * @param {VoiceManifest | null} voice
 * @returns {Timeline}
 */
export function buildTimeline(script, voice) {
  const warnings = [];
  const [width, height] = script.size ?? [1920, 1080];
  const fps = script.fps ?? 30;
  const base = { ...DEFAULT_TIMING, ...script.timing };
  // Clips from an engine VVV no longer has, such as piper-plus, were timed for a playback rate
  // and need a credit that VVV no longer adds: leave them out until "vvv voice" replaces them.
  const stale = voice?.engine !== undefined && voice.engine !== 'google';
  if (stale) warnings.push(`voice/ holds clips from ${voice?.engine}, which VVV no longer uses. Run "vvv voice" to speak them again.`);
  // Look clips up only among the manifest's own keys, so an id such as "constructor" is not found on Object.prototype.
  const clips = stale ? {} : voice?.lines ?? {};
  const clipOf = (id) => (Object.hasOwn(clips, id) ? clips[id] : null);

  const ids = new Set();
  /** @type {TimedScene[]} */
  const scenes = [];
  /** @type {TimedLine[]} */
  const lines = [];
  let cursor = 0;

  /** @param {ScriptScene} s */
  const place = (s) => {
    const index = scenes.length;
    if (!s.id) throw new Error(`scene ${index} has no id`);
    if (ids.has(s.id)) throw new Error(`duplicate scene id "${s.id}"`);
    ids.add(s.id);
    if (s.chapter !== undefined && (typeof s.chapter !== 'string' || !s.chapter.trim() || /[\r\n]/.test(s.chapter))) {
      throw new Error(`scene "${s.id}": chapter must be a one-line title`);
    }
    const timing = { lead: s.lead ?? base.lead, gap: s.gap ?? base.gap, tail: s.tail ?? base.tail };
    const start = cursor;
    let t = start + timing.lead;
    /** @type {TimedLine[]} */
    const sceneLines = (s.lines ?? []).map((l, i) => {
      const id = l.id ?? lineId(s.id, i);
      if (ids.has(id)) throw new Error(`duplicate id "${id}"`);
      ids.add(id);
      if (i > 0) t += timing.gap;
      const clip = clipOf(id);
      let len;
      if (clip) {
        len = clip.duration;
      } else {
        len = estimateSpeech(stripTags(l.speech ?? l.text), l.lang);
        warnings.push(`line "${id}" has no voice clip; using an estimated ${len.toFixed(1)}s. Run "vvv voice".`);
      }
      // Inline tags are for the voice engine: movie.js and the subtitles get the text without them.
      const text = stripTags(l.text);
      const line = {
        id, lang: l.lang, text, who: l.who ?? null,
        // A line that is only a tag, such as a laugh, has nothing to show.
        caption: l.caption === false ? false : (l.caption ?? (text || false)),
        start: t, end: t + len, file: clip ? clip.file : null, estimated: !clip,
      };
      t += len;
      return line;
    });
    const spoken = sceneLines.length ? t + timing.tail - start : 0;
    const duration = Math.max(s.duration ?? 0, spoken);
    if (!(duration > 0)) throw new Error(`scene "${s.id}" has neither lines nor a duration`);
    const scene = {
      id: s.id, index, chapter: s.chapter?.trim() ?? null, start, end: exact(start + duration), duration,
      transition: index === 0 ? 0 : Math.min(s.transition ?? 0, duration / 2),
      lines: sceneLines,
    };
    scenes.push(scene);
    lines.push(...sceneLines);
    cursor = scene.end;
  };

  script.scenes.forEach(place);
  const credits = script.credits ?? [];
  if (credits.length > 0 && !ids.has('credits')) place({ id: 'credits', duration: script.creditsDuration ?? 3, transition: 0.5 });

  const duration = cursor;
  return {
    width, height, fps, duration, frames: Math.round(duration * fps),
    captions: script.captions ?? true, credits, chapters: chaptersOf(scenes, duration), scenes, lines, warnings,
  };
}

/**
 * A scene with a chapter title starts a chapter, which lasts until the next one starts.
 * The first chapter starts at 0 s even when the first scene has no title, so the chapters cover the whole movie.
 * @param {TimedScene[]} scenes
 * @param {number} duration
 * @returns {Chapter[]}
 */
function chaptersOf(scenes, duration) {
  const titled = scenes.filter((s) => s.chapter);
  return titled.map((s, i) => ({ title: /** @type {string} */ (s.chapter), start: i === 0 ? 0 : s.start, end: titled[i + 1]?.start ?? duration }));
}

const TIME_REF = /^(\S+?)(?:\s+([+-])\s+(\d+(?:\.\d+)?))?$/;

/**
 * Seconds from the movie's start for a time reference: a number of seconds, or a scene or line id
 * with an optional offset in seconds, such as "title", "title + 1.5" or "bark - 0.6".
 * @param {Timeline} timeline
 * @param {number | string} ref
 * @returns {{ time: number } | { error: string, unknownId?: string }}
 */
export function timeOf(timeline, ref) {
  if (typeof ref === 'number') return { time: ref };
  const m = TIME_REF.exec(ref.trim());
  if (!m) return { error: `"${ref}" is not a time; write seconds, "<id>", "<id> + 1.5" or "<id> - 0.5"` };
  const [, id, sign, off] = m;
  const item = timeline.scenes.find((s) => s.id === id) ?? timeline.lines.find((l) => l.id === id);
  if (!item) return { error: `no scene or line "${id}"`, unknownId: id };
  return { time: exact(item.start + (sign === '-' ? -1 : 1) * Number(off ?? 0)) };
}

/** The scene shown at global time T, and the previous scene while a transition runs. */
export function scenesAt(timeline, T) {
  const { scenes } = timeline;
  let i = scenes.findIndex((s) => T < s.end);
  if (i < 0) i = scenes.length - 1;
  const cur = scenes[i];
  const prev = i > 0 && cur.transition > 0 && T < cur.start + cur.transition ? scenes[i - 1] : null;
  const mix = prev ? (T - cur.start) / cur.transition : 1;
  return { cur, prev, mix };
}

const CAPTION_IN = 0.05;
const CAPTION_OUT = 0.25;

/**
 * The caption to show at global time T, and its opacity. A caption fades in just before its
 * line and lingers briefly after it, but a line that is being spoken always wins over one
 * that is fading out, so captions never lag the voice.
 * @returns {{ line: TimedLine, alpha: number } | null}
 */
export function captionAt(timeline, T) {
  const shown = timeline.lines.filter((l) => l.caption !== false);
  const line = shown.find((l) => T >= l.start - CAPTION_IN && T < l.end)
    ?? shown.find((l) => T >= l.end && T < l.end + CAPTION_OUT);
  if (!line) return null;
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const fadeIn = clamp01((T - (line.start - CAPTION_IN)) / 0.2);
  const fadeOut = 1 - clamp01((T - (line.end + 0.05)) / 0.2);
  return { line, alpha: Math.min(fadeIn, fadeOut) };
}
