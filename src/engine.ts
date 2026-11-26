import type { Note } from './music.ts'

export const LEAD = 2 // count-in beats before the section starts
const EARLY = 0.15 // seconds a note may be played ahead of its time
const BAD = 0.12 // seconds a wrong pitch must last to count (ignores slides between keys); also how long a release must last
const HOLD = 0.75 // share of a long note that must be held
const LONG = 0.5 // seconds: shorter notes may be released early (staccato is fine)

export type Stat = { ok: number; miss: number; wrong: number; short: number; offs: number[] }
/** hold: a long note released too early counts as an error (songs with a beat grid only) */
export type Opts = { mode: 'wait' | 'tempo'; restart: boolean; loop: boolean; hold: boolean; a: number; b: number; bps: number; latency: number }
export type Game = {
  beat: number; idx: number; hit: boolean; bad: number; badMidi: number | null; restarts: number; done: boolean
  fresh: boolean // a new attack (tongued or after silence) since the last hit: a repeated note needs one
  gone: number // seconds the hit note has not been heard; -1 once it was counted short
  stats: Stat[] // per note, accumulated over every attempt
  marks: Int8Array // per note, this attempt only: 1 hit, 2 missed, 3 hit but released too early
}
export type Ev = 'hit' | 'miss' | 'wrong' | 'short' | 'restart' | 'loop' | 'done' | null

export function newGame(notes: Note[], a: number): Game {
  const g: Game = {
    beat: 0, idx: 0, hit: false, bad: 0, badMidi: null, restarts: 0, done: false, fresh: true, gone: 0,
    stats: notes.map(() => ({ ok: 0, miss: 0, wrong: 0, short: 0, offs: [] })), marks: new Int8Array(notes.length),
  }
  rewind(g, notes, a)
  return g
}

function rewind(g: Game, notes: Note[], a: number) {
  const i = notes.findIndex(n => n.start >= a)
  g.beat = a - LEAD
  g.idx = i < 0 ? notes.length : i
  g.hit = false; g.bad = 0; g.badMidi = null; g.fresh = true; g.gone = 0
  g.marks.fill(0)
}

/**
 * Advance the game by dt seconds given the pitch currently heard. Notes must be sorted and monophonic.
 * `attack`: the mic heard a new note start (see audio.ts). A note repeating the previous pitch only counts after one,
 * so holding the key does not play it: it has to be tongued again.
 */
export function step(g: Game, notes: Note[], o: Opts, dt: number, heard: number | null, attack = false): Ev {
  if (g.done) return null
  const n = notes[g.idx]
  if (!n || n.start >= o.b) { // section finished: let the tail play out
    g.beat += dt * o.bps
    if (g.beat < o.b) return null
    if (o.loop) { rewind(g, notes, o.a); return 'loop' }
    g.done = true
    return 'done'
  }
  const s = g.stats[g.idx]
  g.beat += dt * o.bps
  if (o.mode === 'wait' && !g.hit) g.beat = Math.min(g.beat, n.start) // hold the song until the note is played

  if (attack || heard === null) g.fresh = true
  let ev: Ev = null
  if (!g.hit && g.beat >= n.start - EARLY * o.bps) {
    if (heard === n.midi && (g.fresh || notes[g.idx - 1]?.midi !== n.midi)) {
      g.fresh = false
      g.hit = true; g.marks[g.idx] = 1; s.ok++; ev = 'hit'
      if (o.mode === 'tempo') s.offs.push((g.beat - n.start) / o.bps * 1000 - o.latency)
    } else if (heard !== null && heard !== notes[g.idx - 1]?.midi && g.beat >= n.start) { // previous note still ringing is not an error
      if (heard !== g.badMidi) { g.badMidi = heard; g.bad = 0 }
      if ((g.bad += dt) >= BAD) { g.bad = -Infinity; s.wrong++; ev = 'wrong' } // count each wrong press once
    } else g.badMidi = null
  } else if (g.hit && o.hold && g.gone >= 0 && n.dur / o.bps >= LONG && g.beat < n.start + n.dur * HOLD) {
    g.gone = heard === n.midi ? 0 : g.gone + dt
    if (g.gone >= BAD) { g.gone = -1; g.marks[g.idx] = 3; s.short++; ev = 'short' }
  }
  if (g.beat >= n.start + n.dur) { // only reachable in wait mode after a hit
    if (!g.hit) { g.marks[g.idx] = 2; s.miss++; ev = 'miss' }
    g.idx++; g.hit = false; g.bad = 0; g.badMidi = null; g.gone = 0
  }
  if (o.restart && (ev === 'miss' || ev === 'wrong' || ev === 'short')) { g.restarts++; rewind(g, notes, o.a); return 'restart' }
  return ev
}

export function summarize(notes: Note[], stats: Stat[], bar: number) {
  let ok = 0, err = 0, short = 0
  const offs: number[] = [], pitch = new Map<number, number>(), bars = new Map<number, number>()
  stats.forEach((s, i) => {
    const e = s.miss + s.wrong + s.short, b = Math.floor(notes[i].start / bar)
    ok += s.ok; err += e; short += s.short
    offs.push(...s.offs)
    if (!e) return
    pitch.set(notes[i].midi, (pitch.get(notes[i].midi) ?? 0) + e)
    bars.set(b, (bars.get(b) ?? 0) + e)
  })
  const top = (m: Map<number, number>) => [...m].sort((x, y) => y[1] - x[1]).slice(0, 3).map(x => x[0])
  const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((x, y) => x + y, 0) / xs.length) : 0)
  return {
    ok: ok - short, err, short, pct: ok + err - short ? Math.round((ok - short) / (ok + err - short) * 100) : 0, // a short note was hit, then counted as an error
    timed: offs.length > 0, off: mean(offs), spread: mean(offs.map(Math.abs)), // ms: signed (late > 0) and absolute
    pitches: top(pitch), bars: top(bars), // worst first
  }
}
