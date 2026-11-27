import assert from 'node:assert/strict'
import test from 'node:test'
import { detectPitch } from './audio.ts'
import { LEAD, newGame, step, summarize } from './engine.ts'
import type { Game, Opts } from './engine.ts'
import { difficulty, extract, fromMidi, gate, guessKey, loadMidi, melody, mono, topVoice } from './import.ts'
import { cut, fit, DEFAULT, parse } from './music.ts'
import { SONGS } from './songs.ts'
import { STEPS, streak } from './trail.ts'

const reed = (f: number, sr = 48000) => Float32Array.from({ length: 2048 }, (_, i) =>
  [1, 0.6, 0.4, 0.2].reduce((s, amp, h) => s + amp * Math.sin(2 * Math.PI * f * (h + 1) * i / sr), 0) * 0.2)

test('detectPitch finds the fundamental of a harmonic-rich tone', () => {
  for (const f of [174.61, 261.63, 440, 1046.5, 1396.91]) {
    const got = detectPitch(reed(f), 48000)
    assert.ok(got && Math.abs(got / f - 1) < 0.005, `${f} Hz → ${got}`)
  }
  assert.equal(detectPitch(new Float32Array(2048), 48000), null)
})

const notes = SONGS.find(s => s.id === 'ode')!.notes
const end = 32
const opts = (o: Partial<Opts> = {}): Opts => ({ mode: 'tempo', restart: false, loop: false, hold: true, a: 0, b: end, bps: 2, latency: 0, ...o })
// releases just before each note ends, which is how a repeated note is played again
const perfect = (g: Game) => notes.find(n => g.beat >= n.start && g.beat < n.start + n.dur - 0.05)?.midi ?? null
function run(o: Opts, hear: (g: Game) => number | null, sec = 60) {
  const g = newGame(notes, o.a), evs: string[] = []
  for (let t = 0; t < sec && !g.done; t += 1 / 60) { const e = step(g, notes, o, 1 / 60, hear(g)); if (e) evs.push(e) }
  return { g, evs, sum: summarize(notes, g.stats, 4) }
}

test('tempo mode: perfect playing scores 100%, silence scores 0%', () => {
  const p = run(opts(), perfect)
  assert.ok(p.g.done)
  assert.equal(p.sum.pct, 100)
  assert.equal(p.sum.ok, notes.length)
  assert.ok(p.sum.spread < 40, `spread ${p.sum.spread}`)
  const s = run(opts(), () => null)
  assert.equal(s.sum.pct, 0)
  assert.equal(s.sum.err, notes.length)
})

test('wait mode: the song holds until the right note is played', () => {
  const g = newGame(notes, 0), o = opts({ mode: 'wait' })
  for (let i = 0; i < 600; i++) step(g, notes, o, 1 / 60, null)
  assert.equal(g.beat, notes[0].start)
  assert.equal(run(o, perfect).sum.pct, 100)
})

test('a repeated note needs a new attack; holding the key through it does not play it', () => {
  const rep = [{ midi: 60, start: 0, dur: 1 }, { midi: 60, start: 1, dur: 1 }], o = opts({ b: 2 })
  const play = (attackAt1: boolean) => {
    const g = newGame(rep, 0)
    for (let i = 0; i < 300 && !g.done; i++) step(g, rep, o, 1 / 60, g.beat >= -0.1 ? 60 : null, attackAt1 && Math.abs(g.beat - 1) < 0.02)
    return summarize(rep, g.stats, 4)
  }
  assert.deepEqual([play(false).ok, play(false).err], [1, 1])
  assert.equal(play(true).pct, 100)
})

test('a long note released before it ends counts as an error; a short one may be released', () => {
  const long = [{ midi: 60, start: 0, dur: 4 }], o = opts({ b: 4 })
  const play = (o: Opts, until: number) => {
    const g = newGame(long, 0)
    for (let i = 0; i < 600 && !g.done; i++) step(g, long, o, 1 / 60, g.beat >= 0 && g.beat < until ? 60 : null)
    return summarize(long, g.stats, 4)
  }
  assert.deepEqual([play(o, 1).short, play(o, 1).pct], [1, 0])
  assert.equal(play(o, 3.9).pct, 100)
  assert.equal(play({ ...o, hold: false }, 1).pct, 100)
  assert.equal(play({ ...o, bps: 16 }, 1).pct, 100) // 4 beats at 960 bpm last a quarter second: too short to check
})

test('restart on error goes back to the start of the section, which loops', () => {
  const o = opts({ restart: true, loop: true, a: 8, b: 16 })
  const g = newGame(notes, o.a)
  let ev = null
  for (let i = 0; i < 600 && ev !== 'restart'; i++) ev = step(g, notes, o, 1 / 60, 30)
  assert.equal(ev, 'restart')
  assert.equal(g.beat, 8 - LEAD)
  assert.equal(notes[g.idx].start, 8)
  assert.ok(run({ ...o, restart: false }, perfect, 20).evs.includes('loop'))
})

test('every song and drill fits the default melodica and ends on a barline', () => {
  const all = [...SONGS, ...STEPS.map(s => s.song)]
  assert.equal(new Set(STEPS.map(s => s.song.id)).size, STEPS.length, 'step ids are unique')
  for (const s of all) {
    for (const n of fit(s.notes, DEFAULT)) assert.ok(n.midi >= DEFAULT.first && n.midi < DEFAULT.first + DEFAULT.keys, s.id)
    const last = s.notes[s.notes.length - 1]
    assert.equal((last.start + last.dur) % s.bar, 0, `${s.id} has a bar with the wrong number of beats`)
  }
})

test('melody keeps the lead line and drops the accompaniment under it', () => {
  const lead = notes.slice(0, 8).map(n => ({ ...n, start: n.start / 2, dur: n.dur / 2 + 0.02, amp: 0.8 })) // slightly legato, like a real transcription
  const chords = [0, 2].map(start => ({ midi: 48, start, dur: 2, amp: 0.5 }))
  const noise = [{ midi: 90, start: 1.1, dur: 0.03, amp: 0.9 }, { midi: 70, start: 0.3, dur: 0.3, amp: 0.1 }]
  const got = melody([...chords, ...noise, ...lead], 0.35, 0.09)
  assert.deepEqual(got.filter(n => n.midi !== 48).map(n => n.midi), lead.map(n => n.midi))
  const line = mono(got)
  for (let i = 1; i < line.length; i++) assert.ok(line[i].start >= line[i - 1].start + line[i - 1].dur - 1e-9, 'one note at a time')
})

test('difficulty lands within one level of the hand-set one; guessKey follows a transposition', () => {
  for (const s of SONGS) assert.ok(Math.abs(difficulty(s.notes, s.bpm) - s.level) <= 1, `${s.id}: ${difficulty(s.notes, s.bpm)} vs ${s.level}`)
  assert.equal(guessKey(notes), 0)
  assert.equal(guessKey(notes.map(n => ({ ...n, midi: n.midi + 2 }))), 2)
  const wide = fit([{ midi: 40, start: 0, dur: 1 }, { midi: 100, start: 1, dur: 1 }], DEFAULT)
  for (const n of wide) assert.ok(n.midi >= DEFAULT.first && n.midi < DEFAULT.first + DEFAULT.keys)
})

test('fromMidi reads tempo, time signature and tracks, skips drums and flattens chords', async () => {
  const m = new (await loadMidi())()
  m.header.setTempo(90)
  m.header.timeSignatures.push({ ticks: 0, timeSignature: [3, 4] })
  const lead = m.addTrack()
  lead.name = 'Melodia'
  ;[69, 72, 74, 76].forEach((midi, i) => lead.addNote({ midi, ticks: i * 480, durationTicks: 470, velocity: 0.8 })) // slightly short, as exported MIDI is
  lead.addNote({ midi: 60, ticks: 0, durationTicks: 470, velocity: 0.5 }) // chord tone under the first note
  const drums = m.addTrack()
  drums.channel = 9
  drums.addNote({ midi: 36, ticks: 0, durationTicks: 100 })
  const d = await fromMidi(new Blob([m.toArray()]), 'x')
  assert.deepEqual([d.bpm, d.bar, d.free, d.layers!.length], [90, 3, false, 1])
  assert.match(d.layers![0].name, /^Melodia/)
  assert.deepEqual(d.notes, [69, 72, 74, 76].map((midi, i) => ({ midi, start: i, dur: 1 })))
})

test('import difficulty: solo is the lead only, each level keeps more, the top one keeps the accompaniment', () => {
  const lead = notes.slice(0, 8).map(n => ({ ...n, start: n.start / 2, dur: n.dur / 2 + 0.02, amp: 0.8 }))
  const grace = { midi: 71, start: 1.6, dur: 0.12, amp: 0.9 } // a quick, accented ornament
  const bass = [0.25, 2.25].map(start => ({ midi: 48, start, dur: 1.5, amp: 0.5 }))
  const layers = [{ name: 'x', raw: [...bass, grace, ...lead] }]
  const [solo, mid, all] = (['solo', 'mid', 'all'] as const).map(d => extract(layers, 0, d, true))
  assert.deepEqual(solo.map(n => n.midi), lead.map(n => n.midi))
  assert.ok(mid.some(n => n.midi === 71) && !mid.some(n => n.midi === 48), 'mid adds the ornament, not the bass')
  assert.ok(all.some(n => n.midi === 48) && all.some(n => n.midi === 71), 'all keeps everything')
  assert.ok(solo.length < mid.length && mid.length < all.length)
  const line = mono(all)
  for (let i = 1; i < line.length; i++) assert.ok(line[i].start >= line[i - 1].start + line[i - 1].dur - 1e-9, 'still one note at a time')
})

test('separated voice: the lead of a duo stays; its harmony, overtones and the residue between sung lines go', () => {
  const lead = notes.slice(0, 8).map(n => ({ ...n, start: 1 + n.start / 2, dur: n.dur / 2 - 0.05, amp: 0.6 }))
  const second = lead.map(n => ({ ...n, midi: n.midi - 4, amp: 0.7 })) // a third below and louder
  const overtone = { ...lead[2], midi: lead[2].midi + 12, amp: 0.35 }
  const residue = { midi: 80, start: 0.2, dur: 0.5, amp: 0.5 } // "heard" before anyone sings
  const pcm = Float32Array.from({ length: 22050 * 6 }, (_, i) => Math.sin(i / 10) * (i > 22050 && i < 22050 * 5 ? 0.3 : 0.001))
  assert.deepEqual(topVoice(gate([...second, overtone, residue, ...lead], pcm, 22050)).map(n => n.midi), lead.map(n => n.midi))
})

test('import difficulty: solo holds syllables sung on one pitch as a single note', () => {
  const syllables = notes.slice(0, 8).flatMap(n => [0, 0.25].map(d => ({ midi: n.midi, start: n.start / 2 + d, dur: 0.2, amp: 0.8 })))
  const layers = [{ name: 'x', raw: syllables }]
  assert.equal(extract(layers, 0, 'mid', true).length, 16)
  assert.deepEqual(extract(layers, 0, 'solo', true).map(n => n.midi), [64, 65, 67, 65, 64, 62]) // E E F G G F E D with the repeats held
})

test('streak counts days in a row up to today, or up to yesterday while today is not played yet', () => {
  const day = (d: number) => new Date(2026, 0, d).toLocaleDateString('sv')
  const days = [day(1), day(3), day(4), day(5)]
  assert.equal(streak(days, new Date(2026, 0, 5, 20)), 3)
  assert.equal(streak(days, new Date(2026, 0, 6, 9)), 3)
  assert.equal(streak(days, new Date(2026, 0, 7)), 0)
  assert.equal(streak([day(31), new Date(2026, 1, 1).toLocaleDateString('sv')], new Date(2026, 1, 1)), 2) // across a month
})

test('cut removes a column: later notes move back, notes across it get shorter', () => {
  const notes = parse('C4:1.5 D4:.5 E4 F4:2') // C 0–1.5, D 1.5–2, E 2–3, F 3–5
  assert.deepEqual(cut(notes, 1).map(n => [n.midi, n.start, n.dur]), [[60, 0, 1], [64, 1, 1], [65, 2, 2]])
  assert.deepEqual(cut(notes, 4).map(n => [n.start, n.dur]), [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]])
})
