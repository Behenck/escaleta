import { useEffect, useRef } from 'react'
import { Accidental, Dot, Formatter, Renderer, Stave, StaveNote } from 'vexflow'
import type { Note } from './music.ts'

const DUR: [number, string][] = [[4, 'w'], [3, 'hd'], [2, 'h'], [1.5, 'qd'], [1, 'q'], [0.75, '8d'], [0.5, '8'], [0.25, '16']]
const PC = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const BARS = 4, EPS = 1e-6

/** Sheet music for the line (4 bars) that contains the current note. */
export function Staff({ notes, idx, marks, bar }: { notes: Note[]; idx: number; marks: Int8Array; bar: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.replaceChildren()
    const cur = notes[Math.min(idx, notes.length - 1)]
    const first = Math.floor(cur.start / bar / BARS) * BARS
    const width = el.clientWidth, bw = (width - 80) / BARS
    const renderer = new Renderer(el, Renderer.Backends.SVG)
    renderer.resize(width, 132)
    const ctx = renderer.getContext()
    let x = 4
    for (let b = 0; b < BARS; b++) {
      const stave = new Stave(x, 14, bw + (b ? 0 : 70))
      x += bw + (b ? 0 : 70)
      if (!b) stave.addClef('treble').addTimeSignature(`${bar}/4`)
      stave.setContext(ctx).draw()

      const from = (first + b) * bar, to = from + bar, out: StaveNote[] = []
      const add = (keys: string[], duration: string) => {
        const n = new StaveNote({ keys, duration, auto_stem: true })
        if (duration.includes('d')) Dot.buildAndAttach([n], { all: true })
        out.push(n)
        return n
      }
      const rest = (d: number) => { for (const [v, s] of DUR) while (d >= v - EPS) { add(['b/4'], s + 'r'); d -= v } }
      let t = from
      notes.forEach((n, i) => {
        if (n.start < from - EPS || n.start >= to - EPS) return
        rest(n.start - t)
        // ponytail: a note crossing the barline is cut (no ties) and odd lengths snap down to the nearest value;
        // quantise properly when imported songs (phase 3) need it
        const [v, s] = DUR.find(([v]) => v <= Math.min(n.dur, to - n.start) + EPS) ?? DUR[DUR.length - 1]
        const pc = PC[n.midi % 12]
        const sn = add([`${pc}/${Math.floor(n.midi / 12) - 1}`], s)
        if (pc.length > 1) sn.addModifier(new Accidental('#'), 0)
        const color = i === idx ? '#e8590c' : marks[i] === 1 ? '#1f9d63' : marks[i] === 2 ? '#d6336c' : null
        if (color) sn.setStyle({ fillStyle: color, strokeStyle: color })
        t = n.start + v
      })
      rest(to - t)
      Formatter.FormatAndDraw(ctx, stave, out, { auto_beam: true })
    }
  }, [notes, idx, marks, bar])
  return <div className="staff" ref={ref} />
}
