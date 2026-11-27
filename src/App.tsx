import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { backup, DETAILS, dropExtra, loadExtra, newId, restore, saveExtra } from './import.ts'
import type { Draft } from './import.ts'
import { Editor, ImportDialog } from './Import.tsx'
import { A4_MAX, A4_MIN, DEFAULT, GATE_MAX, LATENCY_MAX, octave, solfege } from './music.ts'
import type { Config, Song } from './music.ts'
import { Play } from './Play.tsx'
import { Setup } from './Setup.tsx'
import { SONGS } from './songs.ts'
import { dayKey, FASTER, PASS, STEP_BPM, STEPS, streak, TRAIL, WARMUPS } from './trail.ts'
import type { Step } from './trail.ts'

// best: top score per song/drill id (a trail step is done at PASS%). bpm: current tempo of each speed drill.
// mine: songs the user imported. days: the days something was played to the end ('YYYY-MM-DD').
type Store = { cfg: Config; best: Record<string, number>; bpm: Record<string, number>; mine: Song[]; days: string[] }
const KIND = { drill: 'Treino', speed: 'Velocidade', song: 'Música' }
const ICON = { drill: '♩', speed: '»', song: '♪' }
const TABS = { trail: 'Trilha', warm: 'Aquecimento', songs: 'Músicas' }
const WIGGLE = [0, 1, 1.6, 1, 0, -1, -1.6, -1] // horizontal offset of each trail node, a Duolingo-like winding path

/** Read the saved store, or a restored backup: anything malformed goes back to its default. */
function load(raw = localStorage.getItem('escaleta')): Store {
  let s: Partial<Store> = {}
  try { s = JSON.parse(raw ?? '{}') ?? {} } catch { /* corrupted: start fresh */ }
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, number> : {})
  const c = { ...DEFAULT, ...s.cfg }
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : d)
  const cfg: Config = { // a saved value out of range goes back to its default
    color: typeof c.color === 'string' ? c.color : DEFAULT.color,
    keys: num(c.keys, 13, 49, DEFAULT.keys), first: num(c.first, 36, 72, DEFAULT.first),
    a4: num(c.a4, A4_MIN, A4_MAX, DEFAULT.a4), gate: num(c.gate, 0, GATE_MAX, DEFAULT.gate), latency: num(c.latency, 0, LATENCY_MAX, DEFAULT.latency),
  }
  const mine = Array.isArray(s.mine) ? s.mine.filter(x => x && typeof x.id === 'string' && Array.isArray(x.notes) && x.notes.length) : []
  const days = Array.isArray(s.days) ? s.days.filter(d => typeof d === 'string') : []
  return { cfg, best: obj(s.best), bpm: obj(s.bpm), mine, days }
}

export function App() {
  const [store, setStore] = useState(load)
  const [view, setView] = useState<'home' | 'setup' | { song: Song; step?: Step } | { draft: Draft }>('home')
  const [importing, setImporting] = useState(false)
  const [del, setDel] = useState('') // id of the imported song waiting for delete confirmation
  const [intro, setIntro] = useState<Step | null>(null)
  const [tab, setTab] = useState<keyof typeof TABS>('trail')
  const [note, setNote] = useState('') // outcome of a backup or restore
  const path = useRef<HTMLDivElement>(null)
  const [links, setLinks] = useState<{ d: string; on: boolean }[]>([])
  // the trail line is drawn from the real button positions, so it follows any layout (labels, wrap, phone width)
  useLayoutEffect(() => {
    const el = path.current
    if (!el) return
    const draw = () => {
      const o = el.getBoundingClientRect(), out: { d: string; on: boolean }[] = []
      for (const sec of el.querySelectorAll('section')) {
        const bs = [...sec.querySelectorAll<HTMLElement>('.node')].map(n => ({ r: n.querySelector('button')!.getBoundingClientRect(), done: n.classList.contains('done') }))
        for (let i = 1; i < bs.length; i++) {
          const a = bs[i - 1], b = bs[i]
          const x1 = a.r.left + a.r.width / 2 - o.left, y1 = a.r.bottom + 8 - o.top
          const x2 = b.r.left + b.r.width / 2 - o.left, y2 = b.r.top - 4 - o.top, m = (y1 + y2) / 2
          out.push({ d: `M${x1} ${y1} C${x1} ${m} ${x2} ${m} ${x2} ${y2}`, on: a.done })
        }
      }
      setLinks(out)
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [tab, store.best])
  useEffect(() => localStorage.setItem('escaleta', JSON.stringify(store)), [store])
  const { cfg, best, bpm, mine, days } = store

  if (view === 'setup') return <Setup cfg={cfg} onChange={cfg => setStore(s => ({ ...s, cfg }))} onExit={() => setView('home')} />
  if (view !== 'home' && 'draft' in view) {
    return <Editor draft={view.draft} cfg={cfg} onCancel={() => setView('home')} onSave={(song, extra) => {
      void saveExtra(song.id, extra).catch(() => { /* without it the song still plays, with synth tones */ })
      setStore(s => ({ ...s, mine: [song, ...s.mine.filter(x => x.id !== song.id)] }))
    }} />
  }
  if (view !== 'home') {
    const { song, step } = view, id = song.id
    const after = step && STEPS[STEPS.indexOf(step) + 1]
    return <Play song={song} step={step} cfg={cfg} onExit={() => setView('home')}
      onNext={after && (() => { setView('home'); setIntro(after) })}
      onScore={(pct, counted) => setStore(s => ({
        ...s,
        days: s.days.includes(dayKey()) ? s.days : [...s.days, dayKey()],
        ...(counted && {
          best: { ...s.best, [id]: Math.max(pct, s.best[id] ?? 0) },
          bpm: step?.kind === 'speed' && pct >= FASTER ? { ...s.bpm, [id]: song.bpm + STEP_BPM } : s.bpm,
        }),
      }))} />
  }

  const passed = (s: Step) => (best[s.song.id] ?? 0) >= PASS
  const next = STEPS.find(s => !passed(s))
  const unlocked = (s: Step) => passed(s) || s === next
  const tempo = (s: Step) => bpm[s.song.id] ?? s.song.bpm
  // the song object is fixed when the step starts, so the tempo cannot change under the player
  const start = (step: Step) => { setIntro(null); setView({ step, song: { ...step.song, bpm: tempo(step) } }) }
  const last = cfg.first + cfg.keys - 1
  const edit = async (s: Song) => {
    const extra = await loadExtra(s.id).catch(() => undefined)
    // a built-in song is never changed (the trail uses it): editing one saves a copy
    const own = mine.includes(s)
    setView({ draft: { id: own ? s.id : newId(), title: own ? s.title : `${s.title} (minha versão)`, by: s.by, bpm: s.bpm, bar: s.bar, notes: s.notes, free: s.free, detail: s.detail, ...extra } })
  }
  const remove = (id: string) => {
    setStore(s => ({ ...s, mine: s.mine.filter(x => x.id !== id) }))
    void dropExtra(id).catch(() => {})
  }
  async function saveBackup() {
    setNote('Preparando o backup…')
    try {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await backup(store))
      a.download = `escaleta-${dayKey()}.json`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      setNote('Backup salvo nos downloads.')
    } catch { setNote('Não consegui gerar o backup.') }
  }
  async function loadBackup(file: File) {
    if (!confirm('Restaurar este backup? O progresso e as músicas importadas deste navegador serão substituídos pelos do arquivo.')) return
    setNote('Restaurando…')
    try {
      const saved = load(JSON.stringify(await restore(file)))
      localStorage.setItem('escaleta', JSON.stringify(saved))
      setStore(saved)
      setNote('Backup restaurado.')
    } catch (e) { setNote(e instanceof Error ? e.message : 'Não consegui restaurar esse arquivo.') }
  }
  const run = streak(days)
  const levelDots = (n: number) => <span className="level" aria-label={`Nível ${n} de 5`}>{[1, 2, 3, 4, 5].map(i => <i key={i} className={i <= n ? 'on' : ''} />)}</span>

  return (
    <main className="home">
      <header>
        <div>
          <h1>Escaleta</h1>
          <p>Toque com o microfone ligado e veja cada nota acender.</p>
          {days.length > 0 && <p className="streak">{run > 0 ? `🔥 ${run} ${run > 1 ? 'dias seguidos' : 'dia'}` : 'Toque hoje para começar uma sequência'} · {days.length} {days.length > 1 ? 'dias' : 'dia'} de prática</p>}
        </div>
        <button className="card inst" onClick={() => setView('setup')}>
          <span className="dot" style={{ background: cfg.color }} />
          <span><b>Minha escaleta</b><small>{cfg.keys} teclas · {solfege(cfg.first)}{octave(cfg.first)} a {solfege(last)}{octave(last)}</small></span>
        </button>
      </header>

      <nav className="seg tabs" role="tablist">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map(k => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{TABS[k]}</button>)}
      </nav>

      {tab === 'trail' && (
        <div className="path" ref={path}>
          <svg className="links" aria-hidden>{links.map(l => <path key={l.d} d={l.d} className={l.on ? 'on' : ''} />)}</svg>
          <p className="progress">{STEPS.filter(passed).length} de {STEPS.length} passos</p>
          {TRAIL.map((u, i) => (
            <section key={u.title}>
              <div className="card banner"><h3>Unidade {i + 1}</h3><b>{u.title}</b></div>
              {u.steps.map(s => (
                <div key={s.song.id} className={`node ${passed(s) ? 'done' : s === next ? 'next' : ''} ${WIGGLE[STEPS.indexOf(s) % WIGGLE.length] > 0 ? 'left' : ''}`} style={{ '--x': WIGGLE[STEPS.indexOf(s) % WIGGLE.length] } as CSSProperties}>
                  <button disabled={!unlocked(s)} aria-label={`${s.title}, ${KIND[s.kind]}${!unlocked(s) ? ', bloqueado' : ''}`} onClick={() => setIntro(s)}>
                    {passed(s) ? '✓' : unlocked(s) ? ICON[s.kind] : '🔒'}
                  </button>
                  <span>{s.title}<small>{KIND[s.kind]}{s.kind === 'speed' && ` · ${tempo(s)} bpm`}</small></span>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
      {tab === 'warm' && (
        <div className="grid">
          {WARMUPS.map(s => (
            <button key={s.id} className="card song" onClick={() => setView({ song: s })}>
              <b>{s.title}</b>
              <small>{s.bpm} bpm · comece por aqui todo dia</small>
            </button>
          ))}
        </div>
      )}
      {tab === 'songs' && (
        <div className="grid">
          <button className="card song add" onClick={() => setImporting(true)}>
            <b>+ Importar música</b>
            <small>Áudio, vídeo, MIDI ou link do YouTube</small>
          </button>
          <button className="card song add" onClick={() => setView({ draft: { id: newId(), title: 'Minha música', by: 'Criada por você', bpm: 90, bar: 4, notes: [] } })}>
            <b>+ Criar música</b>
            <small>Coloque as notas à mão</small>
          </button>
          {[...mine, ...SONGS].map(s => {
            const own = mine.includes(s)
            return (
              <div key={s.id} className="card song mine">
                <button className="open" onClick={() => setView({ song: s })}>
                  {levelDots(s.level)}
                  <b>{s.title}</b>
                  <small>{s.by} · {own ? `${DETAILS.find(d => d[0] === s.detail)?.[1] ?? 'Editada'} · ${s.notes.length} notas` : `${s.bpm} bpm`}</small>
                  {best[s.id] != null && <span className="best">{best[s.id]}%</span>}
                </button>
                <div className="row">
                  <button className="link" onClick={() => void edit(s)}>editar</button>
                  {own && (del === s.id
                    ? <button className="link bad" onClick={() => remove(s.id)}>confirmar exclusão</button>
                    : <button className="link" onClick={() => setDel(s.id)}>excluir</button>)}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <footer className="backup">
        <span>Tudo fica só neste navegador.</span>
        <button className="link" onClick={() => void saveBackup()}>Exportar backup</button>
        <label className="link">Restaurar backup
          <input type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void loadBackup(f) }} />
        </label>
        {note && <span role="status">{note}</span>}
      </footer>

      {importing && <ImportDialog onClose={() => setImporting(false)} onDraft={draft => { setImporting(false); setView({ draft }) }} />}
      {intro && (
        <div className="overlay" role="dialog" aria-label={intro.title} onClick={e => e.target === e.currentTarget && setIntro(null)}>
          <div className="card modal">
            <div><h3>{KIND[intro.kind]}</h3><h2>{intro.title}</h2></div>
            {intro.learn.map(p => <p key={p}>{p}</p>)}
            <p className="status">Meta: {PASS}% de acerto{intro.kind === 'speed' && `, no modo No tempo, a ${tempo(intro)} bpm`}.{best[intro.song.id] != null && ` Seu melhor: ${best[intro.song.id]}%.`}</p>
            <div className="row">
              <button className="primary" onClick={() => start(intro)}>Começar</button>
              <button onClick={() => setIntro(null)}>Voltar</button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
