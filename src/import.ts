import { audio } from './audio.ts'
import { isBlack } from './music.ts'
import type { Detail, Note, Song } from './music.ts'

export type Raw = Note & { amp: number } // amp 0..1: how confident/loud the transcriber heard it
export type Layer = { name: string; raw: Raw[] }
/** A song being imported or edited. `layers` is the raw transcription (or the MIDI tracks) the notes were extracted from. */
export type Draft = Pick<Song, 'id' | 'title' | 'bpm' | 'bar' | 'notes' | 'free' | 'detail'> & Extra & { by?: string }
/** What is kept beside an imported song: the recording and the raw transcription, so its difficulty can be changed later. */
export type Extra = { audio?: Blob; layers?: Layer[] }

export const DETAILS: [Detail, string, string][] = [
  ['solo', 'Solo', 'Só a melodia principal, sem as notas muito rápidas. Bom para começar.'],
  ['mid', 'Médio', 'A melodia completa, com as notas rápidas.'],
  ['all', 'Alto', 'Tudo que foi ouvido, até as notas mais rápidas, uma por vez (sem a voz separada entram baixo e acompanhamento). Bem mais difícil.'],
]

/**
 * Reduce overlapping notes to one playable line: the highest note wins (the "skyline"), a lower note
 * starting under a held one is dropped. With `takeover`, every new note cuts the one being held instead,
 * so nothing is left out.
 */
export function melody(raw: Raw[], minAmp: number, minDur: number, takeover = false): Note[] {
  const out: Raw[] = []
  const cand = raw.filter(n => n.amp >= minAmp && n.dur >= minDur).sort((a, b) => a.start - b.start || b.midi - a.midi)
  for (const n of cand) {
    const p = out[out.length - 1]
    const overlap = p ? p.start + p.dur - n.start : 0
    // a short same-pitch fragment glued to the previous note is the tail of that note, not a new one
    if (p && n.midi === p.midi && -overlap < minDur && n.dur < 2 * minDur) { p.dur = Math.max(p.dur, n.start + n.dur - p.start); continue }
    if (p && overlap > 1e-3) {
      if (takeover ? n.start - p.start < Math.max(minDur, 0.05) // struck together (a chord): keep the highest, already in
        : overlap > Math.max(minDur, p.dur / 4) && n.midi <= p.midi) continue // lower note under a held one: accompaniment
      p.dur = n.start - p.start // otherwise the line moved on
      if (p.dur < Math.max(minDur, 1e-3)) out.pop()
    }
    out.push({ ...n })
  }
  return out.map(({ midi, start, dur }) => ({ midi, start: +start.toFixed(3), dur: +dur.toFixed(3) }))
}

/**
 * The lead line of a mix. Calibrated on a real full-band recording, where loudness alone picks the bass
 * and height alone picks faint overtones:
 *  1. audio only: nothing below F3 (bass territory, and below the melodica anyway) and nothing barely heard;
 *  2. of the notes sounding together, keep those at least `strong` times as loud as the loudest;
 *  3. the highest of those is the tune (two voices in thirds → the upper one);
 *  4. drop what falls an octave under the tune around it, or dips alone between two higher notes: accompaniment showing through a gap.
 * ponytail: note-level heuristics; a full band still comes out rough. Separating the vocal (e.g. Demucs) before
 * transcribing is the upgrade if this is not enough.
 */
function lead(raw: Raw[], minDur: number, strong: number, free: boolean): Note[] {
  const pool = raw.filter(n => !free || (n.midi >= 53 && n.amp >= 0.3)).sort((a, b) => a.start - b.start)
  const loud = pool.filter((n, i) => { // look-back is bounded at 8 s/beats: no note is longer than that in practice
    let max = n.amp
    for (let j = i - 1; j >= 0 && pool[j].start > n.start - 8; j--) if (pool[j].start + pool[j].dur > n.start) max = Math.max(max, pool[j].amp)
    for (let j = i + 1; j < pool.length && pool[j].start < n.start + n.dur; j++) max = Math.max(max, pool[j].amp)
    return n.amp >= strong * max
  })
  const line = melody(loud, 0, minDur)
  return line.filter((n, i) => { // ponytail: O(n²) neighbourhood scan, fine for the few hundred notes of a song
    const near = line.filter(m => Math.abs(m.start - n.start) <= 3).map(m => m.midi).sort((a, b) => a - b)
    const dip = line[i - 1] && line[i + 1] && n.midi < Math.min(line[i - 1].midi, line[i + 1].midi) - 9
    return n.midi >= near[near.length >> 1] - 12 && !dip
  })
}

/**
 * From a separated voice, keep the top line: in a duo the lead sings above the harmony.
 * Left out: faint notes, harmonics heard as notes (an octave or more above a louder note) and whatever sounds under a higher note.
 * Only for a voice alone: on a full band it lets the bass through wherever the tune pauses.
 */
export function topVoice(raw: Raw[]): Raw[] {
  const overlap = (a: Raw, b: Raw) => Math.max(0, Math.min(a.start + a.dur, b.start + b.dur) - Math.max(a.start, b.start))
  const covered = (n: Raw, by: Raw[]) => by.reduce((s, m) => s + overlap(n, m), 0) > n.dur / 2
  const real = raw.filter(n => n.amp >= 0.3 && !covered(n, raw.filter(m => n.midi - m.midi >= 12 && m.amp > n.amp)))
  return real.filter(n => !covered(n, real.filter(m => m.midi > n.midi && m.midi - n.midi < 12)))
}

/** Quick repeats of one pitch (sung syllables on the same note) become a single held note, which is easier to play. */
export function hold(raw: Raw[], gap: number): Raw[] {
  const out: Raw[] = [], last = new Map<number, Raw>()
  for (const n of [...raw].sort((a, b) => a.start - b.start)) {
    const p = last.get(n.midi)
    if (p && n.start - (p.start + p.dur) < gap && n.dur < 2 * gap) { p.dur = Math.max(p.dur, n.start + n.dur - p.start); p.amp = Math.max(p.amp, n.amp); continue }
    const copy = { ...n }
    out.push(copy)
    last.set(n.midi, copy)
  }
  return out
}

/**
 * Build the playable line at the chosen difficulty. `free` = transcribed audio (seconds, amp is confidence);
 * otherwise MIDI (beats, exact notes), where only note length is used to simplify.
 */
export function extract(layers: Layer[], layer: number, detail: Detail, free: boolean | undefined): Note[] {
  if (detail === 'all') return melody(layers.flatMap(l => l.raw), free ? 0.15 : 0, free ? 0.06 : 0, true)
  const raw = layers[layer].raw
  const mid = lead(raw, free ? 0.09 : 0, 0.7, !!free)
  const solo = free ? lead(hold(raw, 0.18), 0.18, 0.85, true) : lead(raw, 0.5, 0.85, false) // solo: only the clearly leading notes, no quick ones
  return detail === 'mid' || solo.length < 4 ? mid : solo // a piece made only of quick notes has no simpler version
}

/** Sorted and strictly one note at a time, as the game engine requires. */
export function mono(notes: Note[]): Note[] {
  const s = [...notes].sort((a, b) => a.start - b.start)
  return s.map((n, i) => ({ ...n, dur: +Math.min(n.dur, (s[i + 1]?.start ?? Infinity) - n.start).toFixed(3) })).filter(n => n.dur > 0)
}

/** Level 1–5 from note rate, leap size, range, share of black keys and how short the quick notes are. Calibrated against the built-in songs. */
export function difficulty(notes: Note[], bpm: number): number {
  if (notes.length < 2) return 1
  const last = notes[notes.length - 1], sec = (last.start + last.dur - notes[0].start) * 60 / bpm
  const leaps = notes.slice(1).reduce((s, n, i) => s + Math.abs(n.midi - notes[i].midi), 0) / (notes.length - 1)
  const pitches = notes.map(n => n.midi), range = Math.max(...pitches) - Math.min(...pitches)
  const black = notes.filter(n => isBlack(n.midi)).length / notes.length
  const quick = notes.map(n => n.dur).sort((a, b) => a - b)[Math.floor(notes.length / 10)] * 60 / bpm // seconds; 10th percentile, so one stray short note does not count
  return Math.max(1, Math.min(5, Math.round(notes.length / sec + leaps * 0.5 + range * 0.1 + black * 6 + Math.min(2, 0.3 / quick) - 2)))
}

/** The major key (pitch class of "1") whose scale covers the most of the melody, for the 1–7 notation. */
export function guessKey(notes: Note[]): number {
  const cover = (k: number) => notes.reduce((s, n) => s + ([0, 2, 4, 5, 7, 9, 11].includes((n.midi - k + 120) % 12) ? n.dur : 0), 0)
  return [...Array(12).keys()].reduce((best, k) => (cover(k) > cover(best) ? k : best), 0)
}

export const newId = () => 'my-' + Date.now().toString(36)

/** Decode anything the browser can read (mp3, mp4/m4a, webm, wav, ogg) into what Basic Pitch wants: 22050 Hz mono. */
async function decode(file: Blob): Promise<AudioBuffer> {
  const decoded = await audio().decodeAudioData(await file.arrayBuffer()).catch(() => { throw new Error('Não consegui ler o áudio desse arquivo.') })
  if (decoded.duration > 600) throw new Error('Música longa demais: o limite é de 10 minutos.')
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 22050), 22050)
  const src = off.createBufferSource()
  src.buffer = decoded
  src.connect(off.destination)
  src.start()
  return off.startRendering()
}

/**
 * Leave out what was "heard" where the audio is nearly silent (under 5% of its usual loud level): in a separated
 * voice that is the residue of the band between the sung lines, which the transcriber happily turns into notes.
 */
export function gate(raw: Raw[], pcm: Float32Array, rate: number): Raw[] {
  const win = Math.round(rate / 10)
  const level = Float32Array.from({ length: Math.ceil(pcm.length / win) }, (_, i) => Math.hypot(...pcm.subarray(i * win, (i + 1) * win)))
  const loud = level.slice().sort()[Math.floor(level.length * 0.9)]
  return raw.filter(n => {
    const from = Math.floor(n.start * 10), to = Math.max(from + 1, Math.ceil((n.start + n.dur) * 10))
    return level.subarray(from, to).reduce((s, x) => s + x, 0) / (to - from) > loud * 0.05
  })
}

async function transcribe(pcm: AudioBuffer, onProgress: (pct: number) => void): Promise<Raw[]> {
  // ponytail: runs on the main thread, so the page is sluggish meanwhile (about half the song's length).
  // A worker was tried and was far slower: TensorFlow.js did not get its WebGL backend there. Revisit with the
  // WASM backend if the wait becomes a problem.
  const { BasicPitch, noteFramesToTime, outputToNotesPoly } = await import('@spotify/basic-pitch') // heavy: loaded on demand
  const frames: number[][] = [], onsets: number[][] = []
  await new BasicPitch('/basic-pitch/model.json').evaluateModel(pcm, (f, o) => {
    for (const x of f) frames.push(x)
    for (const x of o) onsets.push(x)
  }, p => onProgress(Math.round(p * 100)))
  const raw = noteFramesToTime(outputToNotesPoly(frames, onsets, 0.5, 0.3, 8))
    .map(n => ({ midi: n.pitchMidi, start: n.startTimeSeconds, dur: n.durationSeconds, amp: n.amplitude }))
    .filter(n => n.midi >= 45 && n.midi <= 96) // drop sub-bass and whistle-high artefacts
  return gate(raw, pcm.getChannelData(0), pcm.sampleRate)
}

/**
 * Transcribe an audio/video file. With the dev server and Demucs (see vite.config.ts) the voice is separated from
 * the band first and only it is transcribed; otherwise, or when nobody sings, the whole mix is.
 */
export async function fromAudio(file: Blob, title: string, onProgress: (status: string) => void): Promise<Draft> {
  const mix = await decode(file) // first, so a file that cannot be read fails before the long separation
  const notes = (pct: number) => onProgress(`Transcrevendo as notas… ${pct}%`)
  onProgress('Separando a voz da banda…')
  const stem = await fetch('/api/vocals', { method: 'POST', body: file }).then(r => (r.ok ? r.blob() : null), () => null)
  const voice = stem ? topVoice(await transcribe(await decode(stem), notes)) : []
  const sung = voice.reduce((s, n) => s + n.dur, 0) > mix.duration / 10 // less than that is an instrumental piece
  const layer = sung ? { name: 'Voz', raw: voice } : { name: 'Áudio', raw: await transcribe(mix, notes) }
  if (!layer.raw.length) throw new Error('Não encontrei notas nesse áudio.')
  // bpm 60 keeps one beat = one second, so the notes stay in sync with the recording
  return { id: newId(), title, bpm: 60, bar: 4, free: true, audio: file, layers: [layer], notes: extract([layer], 0, 'mid', true) }
}

/** @tonejs/midi is CommonJS: the bundler exposes `Midi` as a named export, Node only under `default`. */
export async function loadMidi() {
  const mod = await import('@tonejs/midi')
  return mod.Midi ?? (mod as unknown as { default: typeof mod }).default.Midi
}

export async function fromMidi(file: Blob, title: string): Promise<Draft> {
  const Midi = await loadMidi()
  let m
  try { m = new Midi(await file.arrayBuffer()) } catch { throw new Error('Esse arquivo MIDI está corrompido.') }
  const beat = (ticks: number) => Math.round(ticks / m.header.ppq * 4) / 4 // on a sixteenth-note grid, so it reads cleanly as sheet music
  const layers = m.tracks.filter(t => t.notes.length && t.channel !== 9).map((t, i) => ({ // channel 9 is percussion
    name: `${t.name.trim() || t.instrument.name || `Faixa ${i + 1}`} (${t.notes.length} notas)`,
    raw: t.notes.map(n => ({ midi: n.midi, start: beat(n.ticks), dur: Math.max(0.25, beat(n.ticks + n.durationTicks) - beat(n.ticks)), amp: n.velocity })),
  }))
  if (!layers.length) throw new Error('Esse MIDI não tem notas.')
  const mean = (l: Layer) => l.raw.reduce((x, n) => x + n.midi, 0) / l.raw.length
  layers.sort((x, y) => mean(y) - mean(x)) // the melody is usually the highest track, so offer it first
  const [num, den] = m.header.timeSignatures[0]?.timeSignature ?? [4, 4]
  return {
    id: newId(), title, free: false, layers, notes: extract(layers, 0, 'mid', false),
    bpm: Math.round(m.header.tempos[0]?.bpm ?? 120), bar: Math.max(1, Math.round(num * 4 / den)),
  }
}

export function fromFile(file: File, onProgress: (status: string) => void): Promise<Draft> {
  const title = file.name.replace(/\.[^.]+$/, '')
  return /\.midi?$/i.test(file.name) ? fromMidi(file, title) : fromAudio(file, title, onProgress)
}

/** Needs the dev server: it fetches the audio with yt-dlp (see vite.config.ts). */
export async function fromYoutube(url: string, onProgress: (status: string) => void): Promise<Draft> {
  const r = await fetch('/api/yt?url=' + encodeURIComponent(url))
  if (!r.ok) throw new Error(await r.text() || 'Não consegui baixar esse vídeo.')
  return fromAudio(await r.blob(), decodeURIComponent(r.headers.get('X-Title') || 'Do YouTube'), onProgress)
}

// Recordings and raw transcriptions are too big for localStorage, so they live in IndexedDB keyed by song id.
function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((ok, bad) => {
    const open = indexedDB.open('escaleta', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('audio')
    open.onerror = () => bad(open.error)
    open.onsuccess = () => {
      const r = run(open.result.transaction('audio', mode).objectStore('audio'))
      r.onsuccess = () => ok(r.result)
      r.onerror = () => bad(r.error)
    }
  })
}
export const saveExtra = (id: string, extra: Extra) => idb('readwrite', s => s.put(extra, id))
export const loadExtra = (id: string) => idb<Extra | Blob | undefined>('readonly', s => s.get(id))
  .then(x => (x instanceof Blob ? { audio: x } : x)) // songs saved before the raw transcription was kept hold just the recording
export const dropExtra = (id: string) => idb('readwrite', s => s.delete(id))

const dataUrl = (b: Blob) => new Promise<string>((ok, bad) => {
  const r = new FileReader()
  r.onload = () => ok(r.result as string)
  r.onerror = () => bad(r.error)
  r.readAsDataURL(b)
})

/** Everything the app keeps in this browser as one JSON file: progress, settings, imported songs and their recordings. */
export async function backup(store: unknown): Promise<Blob> {
  const extras: Record<string, { audio?: string; layers?: Layer[] }> = {}
  for (const id of await idb<IDBValidKey[]>('readonly', s => s.getAllKeys())) {
    const x = await loadExtra(String(id))
    if (x) extras[String(id)] = { layers: x.layers, audio: x.audio && await dataUrl(x.audio) }
  }
  return new Blob([JSON.stringify({ app: 'escaleta', v: 1, store, extras })], { type: 'application/json' })
}

/** Put a backup back, replacing the recordings kept now. Returns the saved store, for the caller to load and check. */
export async function restore(file: Blob): Promise<unknown> {
  let data
  try { data = JSON.parse(await file.text()) } catch { /* not JSON */ }
  if (data?.app !== 'escaleta' || !data.store || typeof data.store !== 'object') throw new Error('Esse arquivo não é um backup da Escaleta.')
  const extras: [string, Extra][] = []
  for (const [id, x] of Object.entries<{ audio?: unknown; layers?: unknown }>(data.extras ?? {})) {
    const audio = typeof x?.audio === 'string' && x.audio.startsWith('data:') ? await (await fetch(x.audio)).blob() : undefined
    extras.push([id, { audio, layers: Array.isArray(x?.layers) ? x.layers as Layer[] : undefined }])
  }
  await idb('readwrite', s => s.clear()) // only after the whole file was read: a bad backup leaves everything as it was
  for (const [id, x] of extras) await saveExtra(id, x)
  return data.store
}
