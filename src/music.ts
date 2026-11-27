export type Note = { midi: number; start: number; dur: number; finger?: number } // start/dur in beats; finger 1 = thumb … 5 = pinky
export type Song = {
  id: string; title: string; by: string; level: number; bpm: number; key: number; bar: number; notes: Note[]
  free?: boolean // transcribed from audio: time is in seconds (bpm 60), there is no beat grid
  audio?: boolean // the original recording is stored (see import.ts) and can be played along
  detail?: Detail // imported songs: the difficulty it was extracted at
}
export type Notation = 'num' | 'sol' | 'staff'
/** How much of an imported song is kept: only the lead line, the full lead, or every note that was heard. */
export type Detail = 'solo' | 'mid' | 'all'
export type Config = { keys: number; first: number; color: string; a4: number; gate: number; latency: number }

// 32 keys from F3 is the most common melodica; a4/gate/latency are the calibration knobs for the real instrument + mic
export const DEFAULT: Config = { keys: 32, first: 53, color: '#1e63d6', a4: 440, gate: 0.01, latency: 80 }
// Outside these the app cannot hear the instrument: a gate above the playing volume mutes every note,
// and a reference far from 440 Hz maps every note to the wrong key.
export const A4_MIN = 430, A4_MAX = 450, GATE_MAX = 0.05, LATENCY_MAX = 300

const ABC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const SOL = ['Dó', 'Dó♯', 'Ré', 'Ré♯', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Sol♯', 'Lá', 'Lá♯', 'Si']
const NUM = ['1', '♯1', '2', '♯2', '3', '4', '♯4', '5', '♯5', '6', '♯6', '7']

export const isBlack = (midi: number) => ABC[midi % 12].length > 1
export const octave = (midi: number) => Math.floor(midi / 12) - 1
export const solfege = (midi: number) => SOL[midi % 12]
/** Scale degree relative to `key` (pitch class of "1"), movable-do style. */
export const degree = (midi: number, key: number) => NUM[(midi - key + 120) % 12]
export const label = (midi: number, key: number, n: Notation) => (n === 'num' ? degree(midi, key) : solfege(midi))

/** "E4 D4 C4:2 | -:1 F#4:.5 G4@3" → notes. Default duration 1 beat, "-" is a rest, "|" is ignored, "@n" is the finger. */
export function parse(melody: string): Note[] {
  const notes: Note[] = []
  let t = 0
  for (const tok of melody.split(/\s+/)) {
    const m = /^(?:([A-G]#?)(\d)(?:@([1-5]))?|-)(?::([\d.]+))?$/.exec(tok)
    if (!m) continue
    const dur = m[4] ? +m[4] : 1
    if (m[1]) notes.push({ midi: ABC.indexOf(m[1]) + 12 * (+m[2] + 1), start: t, dur, ...(m[3] && { finger: +m[3] }) })
    t += dur
  }
  return notes
}

/** Take the time between `at` and `at + len` out of the song: what comes after moves back, notes across the cut get shorter. */
export function cut(notes: Note[], at: number, len = 1): Note[] {
  const back = (t: number) => (t < at ? t : Math.max(at, t - len))
  return notes.flatMap(n => {
    const start = +back(n.start).toFixed(3), dur = +(back(n.start + n.dur) - start).toFixed(3)
    return dur > 0 ? [{ ...n, start, dur }] : []
  })
}

/** Shift the song by octaves so it fits the instrument's range. */
export function fit(notes: Note[], cfg: Config): Note[] {
  const lo = Math.min(...notes.map(n => n.midi)), hi = Math.max(...notes.map(n => n.midi))
  const last = cfg.first + cfg.keys - 1
  const shift = lo < cfg.first ? Math.ceil((cfg.first - lo) / 12) * 12 : hi > last ? -Math.ceil((hi - last) / 12) * 12 : 0
  // a melody wider than the instrument: whatever still sticks out is folded in by octaves
  const fold = (m: number) => { while (m < cfg.first) m += 12; while (m > last) m -= 12; return m }
  return notes.map(n => ({ ...n, midi: fold(n.midi + shift) }))
}
