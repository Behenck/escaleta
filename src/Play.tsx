import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { click, listen, micError, micOn, startMic, tone } from './audio.ts'
import { LEAD, newGame, step as advance, summarize } from './engine.ts'
import type { Opts } from './engine.ts'
import { loadExtra } from './import.ts'
import { fit, label, octave, solfege } from './music.ts'
import type { Config, Notation, Note, Song } from './music.ts'
import { createScene } from './scene.ts'
import type { Scene } from './scene.ts'
import { Staff } from './Staff.tsx'
import { FASTER, PASS, STEP_BPM } from './trail.ts'
import type { Step } from './trail.ts'

type Mode = 'wait' | 'tempo' | 'demo'
type Summary = ReturnType<typeof summarize> & { restarts: number; full: boolean; counted: boolean }

export function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map(([v, text]) => <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  )
}

/** onScore: called at the end of every scored session; `counted` when it may count on the trail. */
export function Play({ song, step, cfg, onExit, onNext, onScore }: { song: Song; step?: Step; cfg: Config; onExit: () => void; onNext?: () => void; onScore: (pct: number, counted: boolean) => void }) {
  const strict = step?.kind === 'speed' // speed drills only count in tempo mode at full speed
  const notes = useMemo(() => fit(song.notes, cfg), [song, cfg])
  const bar = song.bar
  const total = useMemo(() => Math.ceil(Math.max(...notes.map(n => n.start + n.dur)) / bar) * bar, [notes, bar])
  const [notation, setNotation] = useState<Notation>(step?.staff ? 'staff' : 'sol')
  const [more, setMore] = useState(false) // phone only: the header controls fold behind a button
  const [hand, setHand] = useState(true) // show which finger plays each note, when the song has fingering
  const fingered = song.notes.some(n => n.finger)
  const [mode, setMode] = useState<Mode>(strict ? 'tempo' : 'wait')
  const [restart, setRestart] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [metro, setMetro] = useState(strict)
  const [[a, b], setAB] = useState([0, total])
  const [playing, setPlaying] = useState(false)
  const [round, setRound] = useState(0)
  const [sum, setSum] = useState<Summary | null>(null)
  const [error, setError] = useState('')
  const [mic, setMic] = useState(micOn())
  useEffect(() => { // allowed before? then listen right away, so a note on the instrument can start the song
    if (micOn()) return
    void navigator.permissions?.query({ name: 'microphone' as PermissionName })
      .then(p => (p.state === 'granted' ? startMic().then(() => setMic(true)) : undefined)).catch(() => {})
  }, [])
  const [, redraw] = useReducer((x: number) => x + 1, 0)

  const demo = mode === 'demo', whole = a === 0 && b === total
  // the game is mutated by the frame loop; a new one starts whenever what is being played changes
  const g = useMemo(() => newGame(notes, a), [notes, a, b, mode, round])
  const opts: Opts = { mode: mode === 'wait' ? 'wait' : 'tempo', restart: restart && !demo, loop: !whole, hold: !song.free && !demo, a, b, bps: song.bpm * speed / 60, latency: demo ? 0 : cfg.latency }

  function finish() {
    setPlaying(false)
    if (demo) return setRound(r => r + 1)
    const s = summarize(notes, g.stats, bar)
    if (!s.ok && !s.err) return
    const full = g.done && whole, counted = full && (!strict || (mode === 'tempo' && speed >= 1))
    onScore(s.pct, counted)
    setSum({ ...s, restarts: g.restarts, full, counted })
  }
  async function toggle() {
    if (!playing && !demo && !micOn()) {
      try { await startMic(); setMic(true) } catch { return setError(micError()) }
    }
    setError('')
    setPlaying(p => !p)
  }

  const track = useRef<HTMLAudioElement | null>(null) // the original recording, when the song has one
  const [backing, setBacking] = useState(false) // play the song in the background while practising
  useEffect(() => {
    if (!song.audio) return
    let url = '', dead = false
    void loadExtra(song.id).then(extra => {
      const blob = extra?.audio
      if (dead || !blob) return
      url = URL.createObjectURL(blob)
      track.current = new Audio(url)
    }).catch(() => { /* no recording: the background falls back to synth tones */ })
    return () => { dead = true; track.current?.pause(); track.current = null; URL.revokeObjectURL(url) }
  }, [song])

  const live = useRef({ g, opts, playing, demo, metro, backing, speed, sum, finish, toggle })
  live.current = { g, opts, playing, demo, metro, backing, speed, sum, finish, toggle }
  const heard = useRef<number | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null)
  const scene = useRef<Scene | null>(null)

  useEffect(() => {
    const s = (scene.current = createScene(canvas.current!))
    return s.dispose
  }, [])
  useEffect(() => {
    scene.current!.build({ cfg, notes, bar, keyLabel: m => label(m, song.key, notation), noteLabel: n => (hand && n.finger ? `✋${n.finger}` : notation === 'staff' ? '' : label(n.midi, song.key, notation)) })
  }, [cfg, notes, bar, notation, song.key, hand])

  useEffect(() => {
    let raf = 0, prev = performance.now(), shown = -1, tick0 = NaN, quiet = false, held = 0, deaf = false
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min((now - prev) / 1000, 0.1)
      prev = now
      const { g, opts, playing, demo, metro, backing, speed, sum, finish, toggle } = live.current
      const n = notes[g.idx], before = g.beat, sound = demo || backing
      const heardNow = demo ? null : listen(cfg)
      let h = heardNow?.midi ?? null, attack = heardNow?.attack ?? false
      if (deaf) { if (h === null) deaf = false; else h = null } // the note that started the song is not a wrong note
      if (playing) {
        if (demo && n && g.beat >= n.start) { h = n.midi; attack = true } // the demo plays itself
        const ev = advance(g, notes, opts, dt, h, attack)
        if (sound && !track.current) { // no recording: sound each note as it arrives
          for (let i = Math.max(0, g.idx - 1); notes[i] && notes[i].start <= g.beat; i++) {
            if (notes[i].start > before) tone(notes[i].midi, notes[i].dur / opts.bps * 0.95, cfg.a4)
          }
        }
        if (ev === 'done') finish()
        if (ev) redraw()
        const bt = Math.floor(g.beat) // one tick per beat; in wait mode the beat holds, so the metronome waits too
        if (metro && bt !== tick0 && !g.done) click(bt % bar === 0)
        tick0 = bt
      }
      // a note on the instrument starts the song: only at the very start, and only after a moment of silence
      const fresh = !playing && !demo && !sum && g.beat === opts.a - LEAD
      if (!fresh || h === null) { quiet = fresh; held = 0 } else if (quiet && ++held >= 6) { quiet = false; deaf = true; void toggle() }

      const a = track.current
      if (a) { // keep the recording locked to the game clock; in wait mode it pauses while the song holds for the player
        const at = g.beat * 60 / song.bpm
        if (playing && sound && g.beat !== before && at >= 0 && !g.done) {
          a.playbackRate = speed
          if (a.paused || Math.abs(a.currentTime - at) > 0.25) a.currentTime = at
          if (a.paused) void a.play().catch(() => {})
        } else if (!a.paused) a.pause()
      }
      // the note index moves on without an event (and with a new game), so the HUD follows it too
      if (h !== heard.current || live.current.g.idx !== shown) { heard.current = h; shown = live.current.g.idx; redraw() }
      scene.current?.frame(g.beat, n && n.start < opts.b ? n.midi : null, h, g.marks)
      if (head.current) head.current.style.left = `${Math.max(0, Math.min(1, g.beat / total)) * 100}%`
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [notes, cfg, total, bar, song])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.target !== document.body) return // focused buttons already handle space
      e.preventDefault()
      void live.current.toggle()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const target = notes[g.idx] && notes[g.idx].start < b ? notes[g.idx] : null
  const ok = g.stats.reduce((s, x) => s + x.ok, 0), errs = g.stats.reduce((s, x) => s + x.miss + x.wrong, 0)
  const again = () => { setSum(null); setRound(r => r + 1) }

  return (
    <div className="play">
      <header className="bar">
        <button onClick={onExit}>← Início</button>
        <div className="title"><b>{song.title}</b><small>{song.by}{!song.free && ` · ${Math.round(song.bpm * speed)} bpm`}</small></div>
        <button className="opts-btn" aria-expanded={more} onClick={() => setMore(o => !o)}>Ajustes</button>
        <div className={`opts ${more ? 'open' : ''}`}>
        <Seg value={notation} onChange={setNotation} options={song.free ? [['num', '1 2 3'], ['sol', 'Dó Ré Mi']] : [['num', '1 2 3'], ['sol', 'Dó Ré Mi'], ['staff', 'Partitura']]} />
        <Seg value={mode} onChange={setMode} options={[['wait', 'Esperar'], ['tempo', 'No tempo'], ['demo', 'Ouvir']]} />
        {fingered && <label className="check"><input type="checkbox" checked={hand} onChange={e => setHand(e.target.checked)} /> Mostrar dedos</label>}
        <label className="check"><input type="checkbox" checked={restart} disabled={demo} onChange={e => setRestart(e.target.checked)} /> Voltar ao errar</label>
        {!song.free && <label className="check"><input type="checkbox" checked={metro} onChange={e => setMetro(e.target.checked)} /> Metrônomo</label>}
        {!demo && (
          <label className="check" title="Toca a música de fundo enquanto você toca. Use fones: pelo alto-falante o microfone ouve a música e pode contar notas sozinho.">
            <input type="checkbox" checked={backing} onChange={e => setBacking(e.target.checked)} /> Ouvir junto (use fones)
          </label>
        )}
        <label className="speed">Velocidade
          <input type="range" min={0.5} max={1.5} step={0.05} value={speed} onChange={e => setSpeed(+e.target.value)} />
          <b>{Math.round(speed * 100)}%</b>
        </label>
        </div>
      </header>

      <div className="stage">
        <canvas ref={canvas} />
        {notation === 'staff' && <Staff notes={notes} idx={g.idx} marks={g.marks} bar={bar} songKey={song.key} />}
        <div className="hud">
          {target && notation !== 'staff' && <div className="now"><small>toque</small>{label(target.midi, song.key, notation)}</div>}
          {target?.finger && hand && (
            <div className="hand" aria-label={`dedo ${target.finger}`}><small>dedo</small>
              <div>{[1, 2, 3, 4, 5].map(f => <span key={f} className={f === target.finger ? 'on' : ''}>{f}</span>)}</div>
            </div>
          )}
          <div className="chips">
            {!demo && <><span className="ok">✓ {ok}</span><span className="bad">✗ {errs}</span></>}
            {g.restarts > 0 && <span>↺ {g.restarts}</span>}
            {heard.current !== null && !demo && <span>ouvindo {solfege(heard.current)}{octave(heard.current)}</span>}
          </div>
        </div>
        {!playing && !demo && !sum && !error && g.beat === a - LEAD && (
          <div className="tip">{mic ? 'Toque qualquer tecla da escaleta para começar' : 'Clique em Tocar para ligar o microfone. Nas próximas vezes, basta tocar uma tecla para começar.'}</div>
        )}
        {error && <div className="toast" role="alert">{error}</div>}
      </div>

      <footer className="bar">
        <button className="primary" onClick={toggle}>{playing ? 'Pausar' : 'Tocar'}</button>
        <button onClick={() => setRound(r => r + 1)}>Reiniciar</button>
        <Timeline notes={notes} total={total} bar={bar} a={a} b={b} head={head} onChange={(x, y) => setAB([x, y])} />
        <span className="section">
          {whole ? 'Música inteira' : <>Compassos {a / bar + 1}–{b / bar} <button className="link" onClick={() => setAB([0, total])}>limpar</button></>}
        </span>
        {!demo && <button onClick={finish}>Finalizar</button>}
      </footer>

      {sum && (
        <Result sum={sum} song={song} step={step} mode={mode} speed={speed} onAgain={again} onExit={onExit} onNext={onNext}
          onTrain={() => {
            const wb = sum.bars[0]
            setAB([wb * bar, Math.min(total, (wb + 2) * bar)])
            setSpeed(s => Math.min(s, 0.7))
            again()
          }} />
      )}
    </div>
  )
}

/** Mini-map of the song with two handles to pick the section to practise, like trimming a video. */
function Timeline({ notes, total, bar, a, b, head, onChange }: { notes: Note[]; total: number; bar: number; a: number; b: number; head: RefObject<HTMLDivElement | null>; onChange: (a: number, b: number) => void }) {
  const lo = Math.min(...notes.map(n => n.midi)), span = Math.max(...notes.map(n => n.midi)) - lo || 1
  const pct = (x: number) => `${x / total * 100}%`
  return (
    <div className="timeline">
      <div className="tl-track">
        {notes.map((n, i) => <i key={i} style={{ left: pct(n.start), width: pct(n.dur), bottom: `${(n.midi - lo) / span * 76 + 10}%` }} />)}
        <div className="tl-sel" style={{ left: pct(a), width: pct(b - a) }} />
        <div className="tl-head" ref={head} />
      </div>
      <input type="range" aria-label="Início do trecho" min={0} max={total} step={bar} value={a} onChange={e => onChange(Math.min(+e.target.value, b - bar), b)} />
      <input type="range" aria-label="Fim do trecho" min={0} max={total} step={bar} value={b} onChange={e => onChange(a, Math.max(+e.target.value, a + bar))} />
    </div>
  )
}

function Result({ sum, song, step, mode, speed, onAgain, onTrain, onExit, onNext }: { sum: Summary; song: Song; step?: Step; mode: Mode; speed: number; onAgain: () => void; onTrain: () => void; onExit: () => void; onNext?: () => void }) {
  const tips: string[] = []
  if (sum.pct < 60) tips.push(mode === 'tempo' ? 'Volte para o modo Esperar ou baixe a velocidade para 60–70% até as notas saírem sem pensar.' : 'Vá sem pressa: olhe a tecla acesa antes de soprar.')
  if (sum.bars.length) tips.push(`Os erros se concentram ${sum.bars.length > 1 ? 'nos compassos' : 'no compasso'} ${sum.bars.map(x => x + 1).sort((x, y) => x - y).join(', ')}. Treine esse trecho em loop.`)
  if (sum.short) tips.push(`${sum.short > 1 ? `${sum.short} notas longas foram soltas` : 'Uma nota longa foi solta'} antes da hora (em amarelo). Segure o sopro até a nota acabar de passar pela linha.`)
  if (sum.pitches.length) tips.push(`${sum.pitches.length > 1 ? 'Notas que mais deram trabalho' : 'Nota que mais deu trabalho'}: ${sum.pitches.map(m => solfege(m) + octave(m)).join(', ')}.`)
  if (sum.timed && Math.abs(sum.off) > 60) tips.push(sum.off > 0 ? `Você está entrando cerca de ${sum.off} ms atrasado. Prepare o dedo na próxima tecla antes da hora.` : `Você está entrando cerca de ${-sum.off} ms adiantado. Espere a nota chegar na linha.`)
  if (sum.pct >= 90) tips.push(speed < 1 ? `Muito bom! Suba a velocidade para ${Math.round(Math.min(1, speed + 0.1) * 100)}%.` : mode === 'wait' ? 'Notas na mão. Agora tente no modo No tempo.' : 'Saiu limpo no tempo certo. Pode seguir em frente.')

  const passed = sum.counted && sum.pct >= PASS
  const status = !step ? '' // free play: nothing to unlock
    : passed ? `Passo concluído. O próximo já está liberado na trilha.${step.kind === 'speed' && sum.pct >= FASTER ? ` Na próxima, este treino sobe para ${song.bpm + STEP_BPM} bpm.` : ''}`
    : !sum.full ? 'Para valer na trilha, toque do início ao fim, sem selecionar trecho.'
    : !sum.counted ? 'Para valer na trilha, este treino precisa ser no modo No tempo, a 100% da velocidade ou mais.'
    : `Meta do passo: ${PASS}% de acerto. Você fez ${sum.pct}%.`

  return (
    <div className="overlay" role="dialog" aria-label="Resumo">
      <div className="card modal">
        <h2>{song.title}</h2>
        <div className="ring" style={{ '--p': sum.pct } as React.CSSProperties}><b>{sum.pct}%</b><small>de acerto</small></div>
        <dl>
          <div><dt>Acertos</dt><dd className="ok">{sum.ok}</dd></div>
          <div><dt>Erros</dt><dd className="bad">{sum.err}</dd></div>
          <div><dt>Reinícios</dt><dd>{sum.restarts}</dd></div>
          <div><dt>Precisão do tempo</dt><dd>{sum.timed ? `±${sum.spread} ms` : '—'}</dd></div>
        </dl>
        {status && <p className={passed ? 'status ok' : 'status'}>{status}</p>}
        <h3>O que melhorar</h3>
        <ul>{tips.map(t => <li key={t}>{t}</li>)}</ul>
        <div className="row">
          {passed && onNext && <button className="primary" onClick={onNext}>Próxima lição</button>}
          {sum.bars.length > 0 && <button className={passed && onNext ? '' : 'primary'} onClick={onTrain}>Treinar o trecho difícil</button>}
          <button className={sum.bars.length || (passed && onNext) ? '' : 'primary'} onClick={onAgain}>Tocar de novo</button>
          <button onClick={onExit}>{step ? 'Trilha' : 'Início'}</button>
        </div>
      </div>
    </div>
  )
}
