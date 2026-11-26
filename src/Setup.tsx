import { useEffect, useRef, useState } from 'react'
import { audio, listen, micError, micOn, startMic, tone } from './audio.ts'
import type { Heard } from './audio.ts'
import { A4_MAX, A4_MIN, GATE_MAX, LATENCY_MAX, octave, solfege } from './music.ts'
import type { Config } from './music.ts'
import { Seg } from './Play.tsx'
import { createScene } from './scene.ts'
import type { Scene } from './scene.ts'

const SIZES: [number, string][] = [25, 27, 32, 37, 44].map(n => [n, String(n)])
const FIRST = [48, 50, 52, 53, 55, 57, 59, 60] // white keys C3..C4
const COLORS = ['#1e63d6', '#e23d4f', '#17a673', '#f2c230', '#f08fc0', '#22262e', '#f4f1ea']

export function Setup({ cfg, onChange, onExit }: { cfg: Config; onChange: (c: Config) => void; onExit: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<Scene | null>(null)
  const cur = useRef(cfg)
  cur.current = cfg
  const [mic, setMic] = useState(micOn())
  const [heard, setHeard] = useState<Heard>({ rms: 0, freq: null, midi: null, cents: 0, attack: false })
  const [msg, setMsg] = useState('')
  const set = (p: Partial<Config>) => onChange({ ...cur.current, ...p })

  useEffect(() => {
    const s = (scene.current = createScene(canvas.current!))
    return s.dispose
  }, [])
  useEffect(() => { scene.current!.build({ cfg, keyLabel: solfege }) }, [cfg.keys, cfg.first, cfg.color])
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const h = listen(cur.current)
      setHeard(h)
      scene.current?.frame(0, null, h.midi)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [])

  /** Collect raw mic readings (no noise gate) for `ms`. */
  const sample = (ms: number) => new Promise<Heard[]>(done => {
    const out: Heard[] = [], end = performance.now() + ms
    const f = () => { out.push(listen({ ...cur.current, gate: 0 })); if (performance.now() < end) requestAnimationFrame(f); else done(out) }
    f()
  })
  async function enable() {
    try { await startMic(); setMic(true); setMsg('') } catch { setMsg(micError()) }
  }
  async function calSilence() {
    setMsg('Fique em silêncio…')
    const peak = Math.max(...(await sample(1500)).map(h => h.rms))
    if (peak * 2 > GATE_MAX) return setMsg('Tem som demais para calibrar. Fique em silêncio, sem tocar, e tente de novo.')
    set({ gate: +Math.max(0.004, peak * 2).toFixed(4) })
    setMsg('Ruído do ambiente calibrado.')
  }
  async function calTuning() {
    setMsg('Toque e segure um Lá…')
    const fs = (await sample(2500)).flatMap(h => {
      let f = h.freq
      if (!f) return []
      while (f < 311) f *= 2 // fold any octave of A into the A4 octave
      while (f >= 622) f /= 2
      return f > 415 && f < 466 ? [f] : []
    }).sort((x, y) => x - y)
    if (fs.length < 20) return setMsg('Não ouvi um Lá. Tente de novo, segurando a nota.')
    const a4 = +fs[fs.length >> 1].toFixed(1)
    if (a4 < A4_MIN || a4 > A4_MAX) return setMsg(`Medi ${a4} Hz, longe demais de um Lá (440 Hz). Confira se a tecla é mesmo o Lá e tente de novo.`)
    set({ a4 })
    setMsg(`Afinação ajustada: Lá = ${a4} Hz.`)
  }
  /**
   * The computer plays a Lá a few times and times how long until the game hears it as a note. That is the speaker's
   * and the mic's delay plus the pitch detection; the speaker's own share (as the browser reports it) is taken off,
   * since while playing you follow the screen, not the speaker.
   */
  async function calLatency() {
    setMsg('Medindo o atraso… deixe o som do computador ligado, sem fones, e fique em silêncio.')
    const got: number[] = []
    for (let k = 0; k < 5; k++) {
      await sample(500) // silence between the test notes
      const t0 = performance.now()
      tone(69, 0.6, cur.current.a4)
      const ms = await new Promise<number | null>(done => {
        const f = () => {
          const t = performance.now() - t0
          if (listen(cur.current).midi === 69) done(t)
          else if (t > 1000) done(null)
          else requestAnimationFrame(f)
        }
        f()
      })
      if (ms !== null) got.push(ms)
    }
    if (got.length < 3) return setMsg('Não ouvi o som de teste. Aumente o volume do computador, tire os fones e tente de novo.')
    got.sort((x, y) => x - y)
    const out = (audio().outputLatency || audio().baseLatency || 0) * 1000
    const latency = Math.max(0, Math.min(LATENCY_MAX, Math.round((got[got.length >> 1] - out) / 10) * 10))
    set({ latency })
    setMsg(`Atraso do microfone medido: ${latency} ms.`)
  }

  const last = cfg.first + cfg.keys - 1
  return (
    <div className="setup">
      <canvas ref={canvas} />
      <aside>
        <button onClick={onExit}>← Voltar</button>
        <h2>Minha escaleta</h2>

        <section>
          <h3>Modelo</h3>
          <label>Teclas <Seg value={cfg.keys} options={SIZES} onChange={keys => set({ keys })} /></label>
          <label>Primeira nota
            <select value={cfg.first} onChange={e => set({ first: +e.target.value })}>
              {FIRST.map(m => <option key={m} value={m}>{solfege(m)}{octave(m)}</option>)}
            </select>
          </label>
          <p className="hint">Vai de {solfege(cfg.first)}{octave(cfg.first)} até {solfege(last)}{octave(last)}. Confira com a primeira e a última tecla da sua.</p>
          <label>Cor
            <span className="swatches">
              {COLORS.map(c => <button key={c} aria-label={`Cor ${c}`} className={c === cfg.color ? 'on' : ''} style={{ background: c }} onClick={() => set({ color: c })} />)}
              <input type="color" aria-label="Outra cor" value={cfg.color} onChange={e => set({ color: e.target.value })} />
            </span>
          </label>
        </section>

        <section>
          <h3>Microfone</h3>
          {!mic ? <button className="primary" onClick={enable}>Ativar microfone</button> : <>
            <div className="tuner">
              <b>{heard.midi === null ? '—' : solfege(heard.midi) + octave(heard.midi)}</b>
              <div className="cents" title="Afinação em cents"><i style={{ left: `${50 + (heard.midi === null ? 0 : heard.cents)}%` }} /></div>
              <div className="level" title="Volume e limite de ruído"><i style={{ width: `${Math.min(1, heard.rms * 8) * 100}%` }} /><u style={{ left: `${Math.min(1, cfg.gate * 8) * 100}%` }} /></div>
            </div>
            <p className="hint">Toque uma nota: a tecla acende no modelo. Se acender a tecla errada, ajuste a primeira nota ou a afinação.</p>
            <div className="row">
              <button onClick={calSilence}>Calibrar ruído</button>
              <button onClick={calTuning}>Calibrar afinação</button>
              <button onClick={calLatency} title="Toca um som pelo alto-falante e mede quanto o microfone demora para ouvir">Calibrar atraso</button>
            </div>
          </>}
          {msg && <p className="hint" role="status">{msg}</p>}
          <label>Lá <input type="range" min={A4_MIN} max={A4_MAX} step={0.1} value={cfg.a4} onChange={e => set({ a4: +e.target.value })} /> <b>{cfg.a4} Hz</b></label>
          <label>Atraso do microfone <input type="range" min={0} max={LATENCY_MAX} step={10} value={cfg.latency} onChange={e => set({ latency: +e.target.value })} /> <b>{cfg.latency} ms</b></label>
        </section>
      </aside>
    </div>
  )
}
