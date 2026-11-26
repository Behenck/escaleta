import { useEffect, useRef } from 'react'
import { Accidental, Beam, Dot, Formatter, Renderer, Stave, StaveNote, StaveTie, Voice } from 'vexflow'
import type { Note } from './music.ts'

const DUR: [number, string][] = [[4, 'w'], [3, 'hd'], [2, 'h'], [1.5, 'qd'], [1, 'q'], [0.75, '8d'], [0.5, '8'], [0.25, '16']]
const PC = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
// ponytail: notes are always spelled with sharps, so only sharp keys get a signature; flat keys show C and per-note accidentals.
const SHARP_KEYS: Record<number, string> = { 0: 'C', 7: 'G', 2: 'D', 9: 'A', 4: 'E', 11: 'B', 6: 'F#', 1: 'C#' }
const BARS = 4, EPS = 1e-6

/** Sheet music for the line (4 bars) that contains the current note. Notes crossing a barline are tied. */
export function Staff({ notes, idx, marks, bar, songKey }: { notes: Note[]; idx: number; marks: Int8Array; bar: number; songKey: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.replaceChildren()
    const cur = notes[Math.min(idx, notes.length - 1)]
    const first = Math.floor(cur.start / bar / BARS) * BARS
    const sig = SHARP_KEYS[songKey] ?? 'C'
    const width = el.clientWidth, head = 70 + (sig === 'C' ? 0 : 12 * Math.abs([0, 7, 2, 9, 4, 11, 6, 1].indexOf(songKey)))
    const bw = (width - 10 - head) / BARS
    const renderer = new Renderer(el, Renderer.Backends.SVG)
    renderer.resize(width, 132)
    const ctx = renderer.getContext()
    const pieces: { sn: StaveNote; i: number }[] = [] // every drawn piece of a note, in order, to tie them
    let x = 4
    for (let b = 0; b < BARS; b++) {
      const stave = new Stave(x, 14, bw + (b ? 0 : head))
      x += bw + (b ? 0 : head)
      if (!b) stave.addClef('treble').addKeySignature(sig).addTimeSignature(`${bar}/4`)
      stave.setContext(ctx).draw()

      const from = (first + b) * bar, to = from + bar, out: StaveNote[] = []
      const add = (keys: string[], duration: string) => {
        const n = new StaveNote({ keys, duration, auto_stem: true })
        if (duration.includes('d')) Dot.buildAndAttach([n], { all: true })
        out.push(n)
        return n
      }
      /** Fill `d` beats with the fewest values; `each` gets every value written. */
      const fill = (d: number, each: (s: string) => void) => { for (const [v, s] of DUR) while (d >= v - EPS) { each(s); d -= v } }
      let t = from
      notes.forEach((n, i) => {
        const s = Math.max(n.start, from), e = Math.min(n.start + n.dur, to)
        if (e <= s + EPS) return
        fill(s - t, r => add(['b/4'], r + 'r'))
        const color = i === idx ? '#e8590c' : marks[i] === 1 ? '#1f9d63' : marks[i] === 2 ? '#d6336c' : marks[i] === 3 ? '#c99700' : null
        fill(e - s, d => {
          const sn = add([`${PC[n.midi % 12]}/${Math.floor(n.midi / 12) - 1}`], d)
          if (color) sn.setStyle({ fillStyle: color, strokeStyle: color })
          pieces.push({ sn, i })
        })
        t = e
      })
      fill(to - t, r => add(['b/4'], r + 'r'))
      const voice = new Voice({ num_beats: bar, beat_value: 4 }).setMode(Voice.Mode.SOFT).addTickables(out)
      Accidental.applyAccidentals([voice], sig) // one accidental per bar, none for notes in the key signature
      const beams = Beam.generateBeams(out)
      new Formatter().joinVoices([voice]).formatToStave([voice], stave)
      voice.draw(ctx, stave)
      for (const bm of beams) bm.setContext(ctx).draw()
    }
    const tie = (first_note: StaveNote | null, last_note: StaveNote | null) =>
      new StaveTie({ first_note, last_note, first_indices: [0], last_indices: [0] }).setContext(ctx).draw()
    pieces.forEach((p, k) => {
      const nx = pieces[k + 1], n = notes[p.i]
      if (nx?.i === p.i) tie(p.sn, nx.sn)
      else if (!nx && n.start + n.dur > (first + BARS) * bar + EPS) tie(p.sn, null) // goes on in the next line
      if (k === 0 && n.start < first * bar - EPS) tie(null, p.sn) // came from the previous line
    })
  }, [notes, idx, marks, bar, songKey])
  return <div className="staff" ref={ref} />
}
