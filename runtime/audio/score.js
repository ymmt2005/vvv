// @ts-check
// Score: expands music.json into notes at absolute times, in seconds.
// Pattern tracks (progression, roots, drums) repeat to the end of the movie, or of their section,
// and times can name a scene or line, so the music stays in step when the narration changes length.
// Pure code with no browser or Node APIs: the page plays the result, and vvv validate checks it.

import { beatsToSeconds, chord, drums, midi, progression, roots, secondsToBeats } from './music.js';
import { timeOf } from '../timeline.js';

/**
 * @typedef {number | string} TimeRef  seconds from the movie's start, or "<scene or line id>", "<id> + 1.5", "<id> - 0.5"
 * @typedef {[number, number, number | string | (number | string)[], number?]} NoteSpec  [at, length, pitch, velocity]
 * @typedef {{ inst: string, name?: string, gain?: number, pan?: number, reverb?: number, delay?: number,
 *   notes?: NoteSpec[], unit?: 'beats' | 'seconds', at?: TimeRef,
 *   progression?: string[], roots?: string[], drums?: string,
 *   beats?: number, octave?: number, style?: 'block' | 'pulse' | 'arp', step?: number, vel?: number, shift?: number, length?: number,
 *   from?: TimeRef, until?: TimeRef }} TrackSpec
 * @typedef {{ from: TimeRef, until?: TimeRef, name?: string, bpm?: number, tracks: TrackSpec[] }} SectionSpec
 * @typedef {{ bpm?: number, gain?: number, duck?: number, fadeOut?: number, tracks?: TrackSpec[], sections?: SectionSpec[] }} MusicSpec
 * @typedef {{ time: number, len: number, pitch: number[], vel: number }} Note  seconds, MIDI pitches
 * @typedef {{ inst: string, name: string | null, gain: number, pan: number, reverb: number, delay: number, bpm: number, end: number | null, notes: Note[] }} Track  end: when its section ends; null for a track of the whole movie
 * @typedef {{ name: string | null, start: number, end: number, bpm: number }} Section  start and end in seconds from the movie's start
 * @typedef {{ bpm: number, gain: number, duck: number, fadeOut: number, tracks: Track[], sections: Section[], warnings: string[] }} Music
 */

const GENERATORS = /** @type {const} */ (['notes', 'progression', 'roots', 'drums']);

/** Track options that apply only to some kinds of track. */
const OPTION_KINDS = {
  unit: ['notes'], at: ['notes'], style: ['progression'],
  beats: ['progression', 'roots'], octave: ['progression', 'roots'], vel: ['progression', 'roots'],
  step: ['progression', 'roots', 'drums'], shift: ['progression', 'roots', 'drums'], length: ['progression', 'roots', 'drums'],
};

/** An error in music.json, about the field at path, such as "tracks[2].at". unknownId is set for a time that names no scene or line. */
export class MusicError extends Error {
  /** @param {string} path @param {string} message @param {{ unknownId?: string }} [o] */
  constructor(path, message, o = {}) {
    super(`${path}: ${message}`);
    this.unknownId = o.unknownId ?? null;
  }
}

/** Tolerance, in seconds or beats, for rounding errors: times are sums of floating-point numbers, so two ways to write one time can differ slightly. */
const EPSILON = 1e-6;

/**
 * Seconds before a section's end in which its patterns start no notes. The beat on the end belongs to the next section,
 * but falls just before it when a scene's length is rounded, such as 7.742 s for 16 beats at 124 bpm (7.7419 s).
 */
const END_MARGIN = 0.01;

/** Seconds from the movie's start for the time reference in the field at path. */
function resolveTime(ref, timeline, path) {
  const r = timeOf(timeline, ref);
  if ('error' in r) throw new MusicError(path, r.unknownId ? `${r.error} in script.json` : r.error, { unknownId: r.unknownId });
  return r.time;
}

/**
 * Expand music.json into notes at absolute times, checking it against the timeline.
 * It throws a MusicError for a score that cannot play as written, such as a time that names no
 * scene or line, and returns warnings for one that plays but likely not as meant.
 * @param {MusicSpec} spec
 * @param {import('../timeline.js').Timeline} timeline
 * @returns {Music}
 */
export function expandMusic(spec, timeline) {
  const bpm = spec.bpm ?? 100;
  const warnings = [];
  const names = new Map();
  const specs = spec.sections ?? [];
  const sections = placeSections(specs, bpm, timeline);
  const tracks = [
    ...expandTracks(spec.tracks ?? [], '', { bpm, section: null, timeline, warnings, names }),
    ...sections.flatMap((section, i) => expandTracks(specs[i].tracks, `sections[${i}].`, { bpm: section.bpm, section, timeline, warnings, names })),
  ];
  return { bpm, gain: spec.gain ?? 0.8, duck: spec.duck ?? 0.45, fadeOut: spec.fadeOut ?? 1.5, tracks, sections, warnings };
}

/**
 * When each section plays: from its start until its own end, the next section's start or the movie's end.
 * @param {SectionSpec[]} specs
 * @param {number} bpm the score's tempo, for sections that set none
 * @param {import('../timeline.js').Timeline} timeline
 * @returns {Section[]}
 */
function placeSections(specs, bpm, timeline) {
  const starts = specs.map((s, i) => {
    const start = resolveTime(s.from, timeline, `sections[${i}].from`);
    if (start < 0 || start >= timeline.duration) {
      throw new MusicError(`sections[${i}].from`, `${start.toFixed(2)} s is outside the movie, which lasts ${timeline.duration.toFixed(2)} s`);
    }
    return start;
  });
  return specs.map((s, i) => {
    const start = starts[i];
    const next = starts[i + 1] ?? timeline.duration;
    if (next <= start) throw new MusicError(`sections[${i + 1}].from`, `${next.toFixed(2)} s is not after the start of sections[${i}], ${start.toFixed(2)} s`);
    let end = next;
    if (s.until !== undefined) {
      const until = resolveTime(s.until, timeline, `sections[${i}].until`);
      checkOrder(start, until, `sections[${i}]`);
      if (until > next + EPSILON && i + 1 < specs.length) throw new MusicError(`sections[${i}].until`, `${until.toFixed(2)} s is after the start of sections[${i + 1}], ${next.toFixed(2)} s`);
      end = Math.min(until, next);
    }
    return { name: s.name ?? null, start, end, bpm: s.bpm ?? bpm };
  });
}

/** Refuse an until that is not after its from, for the track or section at path. */
function checkOrder(from, until, path) {
  if (until <= from) throw new MusicError(`${path}.until`, `${until.toFixed(2)} s is not after from, ${from.toFixed(2)} s`);
}

/**
 * Expand the tracks of the whole movie (section: null) or of one section, whose beats count from its start.
 * @param {TrackSpec[]} specs
 * @param {string} prefix the path of the object that holds the tracks, such as "sections[1]."
 * @param {{ bpm: number, section: Section | null, timeline: import('../timeline.js').Timeline, warnings: string[], names: Map<string, string> }} o
 * @returns {Track[]}
 */
function expandTracks(specs, prefix, { bpm, section, timeline, warnings, names }) {
  const sec = (b) => beatsToSeconds(b, bpm);
  const origin = section?.start ?? 0;
  const where = section ? 'section' : 'movie';
  return specs.map((tr, i) => {
    const path = `${prefix}tracks[${i}]`;
    const kinds = GENERATORS.filter((k) => tr[k] !== undefined);
    if (kinds.length !== 1) throw new MusicError(path, `a track needs exactly one of ${GENERATORS.join(', ')}${kinds.length ? `; it has ${kinds.join(' and ')}` : ''}`);
    for (const [option, owners] of Object.entries(OPTION_KINDS)) {
      if (tr[option] !== undefined && !owners.includes(kinds[0])) {
        throw new MusicError(`${path}.${option}`, `applies only to a track with ${owners.join(' or ')}, not ${kinds[0]}`);
      }
    }
    const at = (key) => (tr[key] === undefined ? null : resolveTime(tr[key], timeline, `${path}.${key}`));
    const from = at('from');
    const until = at('until');
    if (from !== null && until !== null) checkOrder(from, until, path);
    if (tr.name !== undefined) {
      if (names.has(tr.name)) throw new MusicError(`${path}.name`, `"${tr.name}" is also the name of ${names.get(tr.name)}`);
      names.set(tr.name, path);
    }
    /** @type {Note[]} */
    let notes;
    if (tr.notes) {
      const base = at('at') ?? origin;
      const toSec = tr.unit === 'seconds' ? (x) => x : sec;
      notes = tr.notes.map(([t, len, pitch, vel], j) => ({ time: base + toSec(t), len: toSec(len), pitch: pitches(pitch, `${path}.notes[${j}]`), vel: vel ?? 0.8 }));
      notes = notes.filter((n) => (from === null || n.time >= from) && (until === null || n.time < until));
      if (section) {
        const plays = (n) => n.time >= section.start - EPSILON && n.time < section.end - EPSILON;
        const outside = notes.filter((n) => !plays(n)).length;
        if (outside) warnings.push(`${path}: ${outside} note(s) start outside the section, ${section.start.toFixed(2)}–${section.end.toFixed(2)} s, and do not play`);
        notes = notes.filter(plays);
      } else {
        const early = notes.filter((n) => n.time < -EPSILON).length;
        const late = notes.filter((n) => n.time >= timeline.duration).length;
        if (early) warnings.push(`${path}: ${early} note(s) start before the movie does, and do not play`);
        if (late) warnings.push(`${path}: ${late} note(s) start after the movie ends at ${timeline.duration.toFixed(2)} s, and do not play`);
        notes = notes.filter((n) => n.time >= -EPSILON);
      }
    } else {
      // Patterns run on the beat grid from the start of the movie or section; from and until snap to the nearest beat.
      const total = secondsToBeats((section?.end ?? timeline.duration) - origin, bpm);
      const fromBeat = from === null ? -Infinity : Math.round(secondsToBeats(from - origin, bpm));
      const untilBeat = until === null ? Infinity : Math.round(secondsToBeats(until - origin, bpm));
      notes = pattern(tr, total, path)
        .map(([a, l, p, v]) => [a + (tr.shift ?? 0), tr.length ?? l, p, v])
        .filter(([a]) => a >= fromBeat && a < untilBeat)
        .map(([a, l, p, v]) => ({ time: origin + sec(a), len: sec(l), pitch: Array.isArray(p) ? p : [p], vel: v }));
      // A negative shift moves the first notes before the start; they cannot play.
      const early = notes.filter((n) => n.time < origin - EPSILON).length;
      if (early) warnings.push(`${path}: shift moves ${early} note(s) before the ${where} starts, and they do not play`);
      notes = notes.filter((n) => n.time >= origin - EPSILON && (!section || n.time < section.end - END_MARGIN));
    }
    notes = notes.map((n) => ({ ...n, time: Math.max(origin, n.time) }));
    // A held note ends with its section; the soundtrack fades out what still sounds.
    if (section) notes = notes.map((n) => ({ ...n, len: Math.min(n.len, section.end - n.time) }));
    if (!notes.some((n) => n.time >= 0 && n.time < timeline.duration)) warnings.push(`${path}: plays no notes within the ${where}`);
    return { inst: tr.inst, name: tr.name ?? null, gain: tr.gain ?? 1, pan: tr.pan ?? 0, reverb: tr.reverb ?? 0, delay: tr.delay ?? 0, bpm, end: section?.end ?? null, notes };
  });
}

/**
 * Beats since the section playing at time T started, or since the movie started where no section plays.
 * @param {Music} music
 * @param {number} T seconds from the movie's start
 * @param {number} duration the movie's; a section that ends there still plays at that time, which the preview shows when it stops
 */
export function beatAt(music, T, duration) {
  const section = music.sections.find((s) => T >= s.start && (T < s.end || s.end >= duration));
  const beat = section ? secondsToBeats(T - section.start, section.bpm) : secondsToBeats(T, music.bpm);
  // On a beat, return the whole number, so that beat % 1 is 0 there and not 0.999….
  const whole = Math.round(beat);
  return Math.abs(beat - whole) < EPSILON ? whole : beat;
}

/** A pattern's notes in beats, [at, len, pitch, vel], before its shift, repeated until they cover `total` beats after it. */
function pattern(tr, total, path) {
  const cycles = (beatsPerCycle) => Math.max(1, Math.ceil((total - Math.min(0, tr.shift ?? 0)) / beatsPerCycle));
  if (tr.drums !== undefined) {
    const steps = tr.drums.replace(/\s/g, '').length;
    return drums(tr.drums, { step: tr.step, repeat: cycles(steps * (tr.step ?? 0.25)) });
  }
  const chords = /** @type {string[]} */ (tr.progression ?? tr.roots);
  const key = tr.progression ? 'progression' : 'roots';
  chords.forEach((c, j) => {
    try { chord(c); } catch (e) { throw new MusicError(`${path}.${key}[${j}]`, /** @type {Error} */ (e).message); }
  });
  const o = { beats: tr.beats, octave: tr.octave, style: tr.style, step: tr.step, vel: tr.vel, repeat: cycles(chords.length * (tr.beats ?? 4)) };
  return tr.progression ? progression(chords, o) : roots(chords, o);
}

function pitches(p, path) {
  try {
    return (Array.isArray(p) ? p : [p]).map(midi);
  } catch (e) {
    throw new MusicError(path, /** @type {Error} */ (e).message);
  }
}
