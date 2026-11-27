import { useEffect, useMemo, useRef, useState } from 'react'
import { tone } from './audio.ts'
import { DETAILS, difficulty, extract, fromAudio, fromFile, fromYoutube, guessKey, mono } from './import.ts'
import type { Draft, Extra } from './import.ts'
import { cut, degree, isBlack, octave, solfege } from './music.ts'
import type { Config, Detail, Note, Song } from './music.ts'
import { Seg } from './Play.tsx'

/** Pick a file or paste a YouTube link; resolves to a draft that opens in the editor. */
export function ImportDialog({ onDraft, onClose }: { onDraft: (d: Draft) => void; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [detail, setDetail] = useState<Detail>('solo')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function run(what: string, job: (onProgress: (status: string) => void) => Promise<Draft>) {
    setError('')
    setBusy(what)
    try {
      const d = await job(setBusy)
      onDraft({ ...d, detail, notes: extract(d.layers!, 0, detail, d.free) })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não deu certo. Tente outro arquivo.')
      setBusy('')
    }
  }

  return (
    <div className="overlay" role="dialog" aria-label="Importar música" onClick={e => e.target === e.currentTarget && !busy && onClose()}>
      <div className="card modal">
        <h2>Importar música</h2>
        {busy ? <p className="status" role="status">{busy}<br /><small>Separar a voz e transcrever leva mais ou menos o dobro da duração da música, e a aba fica lenta durante a transcrição. Deixe esta aba aberta e visível.</small></p> : <>
          <div className="field">Dificuldade
            <Seg value={detail} onChange={setDetail} options={DETAILS.map(([v, name]) => [v, name])} />
            <p className="hint">{DETAILS.find(d => d[0] === detail)![2]} Dá para trocar depois, no editor.</p>
          </div>
          <label className="field">Arquivo de áudio, vídeo ou MIDI
            <input type="file" accept="audio/*,video/*,.mid,.midi" onChange={e => { const f = e.target.files?.[0]; if (f) void run('Lendo o arquivo…', p => fromFile(f, p)) }} />
          </label>
          <form className="field" onSubmit={e => { e.preventDefault(); void run('Baixando o áudio do YouTube…', p => fromYoutube(url, p)) }}>
            <label htmlFor="yt">Ou um link do YouTube</label>
            <div className="row">
              <input id="yt" type="url" required placeholder="https://www.youtube.com/watch?v=…" value={url} onChange={e => setUrl(e.target.value)} />
              <button>Importar</button>
            </div>
          </form>
          <p className="hint">De música cantada sai a melodia da voz, separada da banda (precisa do Demucs instalado; sem ele a banda inteira é transcrita e o resultado é bem pior). MIDI traz as notas exatas. Tudo é processado e guardado só neste computador.</p>
        </>}
        {error && <p className="status bad" role="alert">{error}</p>}
        {!busy && <div className="row"><button onClick={onClose}>Fechar</button></div>}
      </div>
    </div>
  )
}

type Delta = { midi: number; start: number; dur: number }
const PX = 70 // pixels per beat (per second for audio imports)
const ROW = 18

/** Piano roll to review a transcription: fix, add or delete notes, then save. */
export function Editor({ draft, cfg, onSave, onCancel }: { draft: Draft; cfg: Config; onSave: (song: Song, extra: Extra) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(draft.title)
  const [typedBpm, setBpm] = useState(draft.bpm)
  const [bar, setBar] = useState(draft.bar)
  const bpm = draft.free ? draft.bpm : Math.min(240, Math.max(30, typedBpm || draft.bpm)) // the field can be half typed
  const [notes, setNotesNow] = useState(draft.notes)
  const [sel, setSel] = useState<number[]>([]) // indexes of the selected notes
  const [layer, setLayer] = useState(0)
  const [detail, setDetail] = useState(draft.detail)
  const [layers, setLayers] = useState(draft.layers)
  const [busy, setBusy] = useState('') // progress or error of a re-transcription
  const [working, setWorking] = useState(false)
  const [on, setOn] = useState(false) // preview playing
  const [from, setFrom] = useState(0) // where the preview starts, in beats
  const [speed, setSpeed] = useState(1) // preview only
  type Snap = { notes: Note[]; layer: number; detail: Detail | undefined }
  const [past, setPast] = useState<Snap[]>([]) // undo history, newest last
  /** Every change to the notes goes through here, so it can be undone. */
  const setNotes = (next: Note[]) => { setPast(p => [...p.slice(-199), { notes, layer, detail }]); setNotesNow(next) }
  function undo() {
    const p = past[past.length - 1]
    if (!p) return
    setPast(past.slice(0, -1)); setNotesNow(p.notes); setLayer(p.layer); setDetail(p.detail); setSel([])
  }
  const [kept, setKept] = useState({ notes: draft.notes, title: draft.title, bpm: draft.bpm, bar: draft.bar, saved: false }) // as last saved (or opened)
  const dirty = notes !== kept.notes || title !== kept.title || bpm !== kept.bpm || bar !== kept.bar
  const cancel = () => { if (!dirty || confirm('Sair sem salvar? As alterações não salvas serão perdidas.')) onCancel() }
  const grid = draft.free ? 0.05 : 0.25 // nudge step
  const sec = 60 / bpm // seconds per beat

  const pitches = notes.map(n => n.midi)
  // the rows are the instrument's keys, from its first one, widened only for notes outside it
  const lo = Math.min(cfg.first, ...pitches), hi = Math.max(cfg.first + cfg.keys - 1, ...pitches)
  const total = Math.max(14, ...notes.map(n => n.start + n.dur)) + 4

  const scroll = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null)
  const raf = useRef(0), latest = useRef(notes)
  latest.current = notes
  const player = useMemo(() => (draft.audio ? new Audio(URL.createObjectURL(draft.audio)) : null), [draft.audio])

  function stop() {
    cancelAnimationFrame(raf.current)
    player?.pause()
    if (head.current) head.current.style.left = `${from * PX}px`
    setOn(false)
  }
  /** Drag on the top bar, or the line itself, to choose where the preview starts. */
  function seek(e: React.PointerEvent) {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId)
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return // just hovering
    if (on) stop()
    const x = e.clientX - sheet.current!.getBoundingClientRect().left
    setFrom(Math.max(0, Math.min(total, Math.round(x / PX / grid) * grid)))
  }
  /** Play the recording with the transcribed notes on top, starting at the line. */
  function preview() {
    if (on) return stop()
    let i = notes.findIndex(n => n.start >= from)
    if (i < 0) i = notes.length
    const t0 = performance.now()
    if (player) { player.currentTime = from * sec; player.playbackRate = speed; void player.play() }
    const tick = () => {
      const t = from + (performance.now() - t0) / 1000 * speed / sec, ns = latest.current, box = scroll.current!
      while (ns[i] && ns[i].start <= t) { tone(ns[i].midi, ns[i].dur * sec / speed, 440); i++ }
      head.current!.style.left = `${t * PX}px`
      if (t * PX > box.scrollLeft + box.clientWidth - 120 || t * PX < box.scrollLeft) box.scrollLeft = t * PX - 120 // keep the playhead in view
      if (t > total) return stop()
      raf.current = requestAnimationFrame(tick)
    }
    setOn(true)
    tick()
  }
  useEffect(() => () => { cancelAnimationFrame(raf.current); player?.pause(); if (player) URL.revokeObjectURL(player.src) }, [player])

  /** Change (or, returning null, delete) every selected note. */
  function apply(f: (n: Note) => Note | null) {
    if (!sel.length) return
    const changed = sel.map(i => f(notes[i])).filter(n => n !== null)
    const all = [...notes.filter((_, i) => !sel.includes(i)), ...changed].sort((a, b) => a.start - b.start)
    setNotes(all)
    setSel(changed.map(n => all.indexOf(n)))
    if (sel.length === 1 && changed[0] && changed[0].midi !== notes[sel[0]].midi && !drag) tone(changed[0].midi, 0.25, 440)
  }
  /** `n` moved by `d` keys and beats; a new key loses its fingering. */
  const shifted = (n: Note, d: Delta): Note => ({
    ...n, midi: n.midi + d.midi, start: +(n.start + d.start).toFixed(3),
    dur: d.dur ? +Math.max(grid, n.dur + d.dur).toFixed(3) : n.dur, finger: d.midi ? undefined : n.finger,
  })
  /** Limit a move so the group keeps its shape: nothing leaves the rows `min`–`max` or starts before zero. */
  function within(ids: number[], midi: number, start: number, min: number, max: number): Delta {
    const picked = ids.map(i => notes[i]), keys = picked.map(n => n.midi)
    return { midi: Math.max(min - Math.min(...keys), Math.min(max - Math.max(...keys), midi)), start: Math.max(-Math.min(...picked.map(n => n.start)), start), dur: 0 }
  }
  const pitch = (d: number) => sel.length && apply(n => shifted(n, within(sel, d, 0, 21, 108)))
  const move = (d: number) => { if (sel.length) { const by = within(sel, 0, d, 21, 108); apply(n => shifted(n, by)) } }
  const stretch = (d: number) => apply(n => shifted(n, { midi: 0, start: 0, dur: d }))
  const remove = () => apply(() => null)
  const selectAll = () => setSel(notes.map((_, i) => i))
  const warned = useRef(false)
  function removeColumn(at: number) {
    if (draft.audio && !warned.current && !confirm('Excluir colunas desalinha as notas da gravação original. Continuar?')) return
    warned.current = true
    setNotes(cut(notes, at)); setSel([])
    setFrom(f => (f > at ? Math.max(at, f - 1) : f)) // the line stays with its notes
  }
  const rebuild = (l: number, d: Detail) => { // back to the raw transcription at another difficulty; Desfazer brings the edits back
    setNotes(extract(layers!, l, d, draft.free))
    setLayer(l); setDetail(d); setSel([])
  }
  /** Songs saved without their raw transcription: build it again from the stored recording, which unlocks the difficulty levels. */
  async function retranscribe() {
    setWorking(true)
    try {
      const d = await fromAudio(draft.audio!, title, setBusy)
      setNotes(extract(d.layers!, 0, 'solo', true))
      setLayers(d.layers); setDetail('solo'); setSel([])
      setBusy('')
    } catch (e) { setBusy(e instanceof Error ? e.message : 'Não deu certo.') }
    setWorking(false)
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    const k = e.key, big = e.shiftKey, ctrl = e.ctrlKey || e.metaKey
    if (ctrl && k.toLowerCase() === 'z') undo()
    else if (ctrl && k.toLowerCase() === 'a') selectAll()
    else if (k === 'Escape') setSel([])
    else if (k === ' ') preview()
    else if (k === 'ArrowUp') pitch(big ? -12 : -1)
    else if (k === 'ArrowDown') pitch(big ? 12 : 1)
    else if (k === 'ArrowLeft') big ? stretch(-grid) : move(-grid)
    else if (k === 'ArrowRight') big ? stretch(grid) : move(grid)
    else if (k === 'Delete' || k === 'Backspace') remove()
    else return
    e.preventDefault()
  }
  // drag a selected note: up and down changes the key, sideways changes when it plays, and the whole selection goes along;
  // dragging the right end changes how long the selection lasts
  const [drag, setDrag] = useState<{ i: number; x: number; y: number; end: boolean; by: Delta } | null>(null)
  function grab(e: React.PointerEvent, i: number) {
    tone(notes[i].midi, 0.25, 440)
    if (e.shiftKey || e.ctrlKey || e.metaKey) return setSel(sel.includes(i) ? sel.filter(x => x !== i) : [...sel, i])
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!sel.includes(i)) setSel([i])
    setDrag({ i, x: e.clientX, y: e.clientY, end: (e.target as Element).tagName === 'I', by: { midi: 0, start: 0, dur: 0 } })
  }
  function dragTo(e: React.PointerEvent) {
    if (!drag) return
    const dx = Math.round((e.clientX - drag.x) / PX / grid) * grid
    const by = drag.end ? { midi: 0, start: 0, dur: dx } : within(sel, Math.round((e.clientY - drag.y) / ROW), dx, lo, hi)
    if (by.midi === drag.by.midi && by.start === drag.by.start && by.dur === drag.by.dur) return
    if (by.midi !== drag.by.midi) tone(notes[drag.i].midi + by.midi, 0.25, 440)
    setDrag({ ...drag, by })
  }
  function drop() {
    if (!drag) return
    const { by, i } = drag
    if (by.midi || by.start || by.dur) apply(n => shifted(n, by))
    else setSel([i]) // a plain click picks just this note
    setDrag(null)
  }
  // dragging the mouse over empty space selects every note the rectangle touches
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const boxed = useRef(false) // the click that ends a rectangle must not clear it
  const at = (e: React.PointerEvent) => { const r = sheet.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  function boxStart(e: React.PointerEvent) {
    boxed.current = false
    if (e.target !== e.currentTarget || e.pointerType !== 'mouse' || e.button !== 0) return // a finger scrolls instead
    e.currentTarget.setPointerCapture(e.pointerId)
    setBox({ ...at(e), w: 0, h: 0 })
  }
  function boxMove(e: React.PointerEvent) {
    if (!box) return
    const p = at(e), w = p.x - box.x, h = p.y - box.y
    setBox({ ...box, w, h })
    if (!boxed.current && Math.hypot(w, h) < 5) return
    boxed.current = true
    const x0 = Math.min(box.x, p.x) / PX, x1 = Math.max(box.x, p.x) / PX, y0 = Math.min(box.y, p.y) / ROW, y1 = Math.max(box.y, p.y) / ROW
    setSel(notes.flatMap((n, i) => (n.start < x1 && n.start + n.dur > x0 && n.midi - lo < y1 && n.midi - lo + 1 > y0 ? [i] : [])))
  }
  function add(e: React.MouseEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return // double-click on a note, not on empty space
    const r = e.currentTarget.getBoundingClientRect()
    const n = { midi: lo + Math.floor((e.clientY - r.top) / ROW), start: Math.round((e.clientX - r.left) / PX / grid) * grid, dur: draft.free ? 0.4 : 1 }
    const all = [...notes, n].sort((a, b) => a.start - b.start)
    setNotes(all)
    setSel([all.indexOf(n)])
    tone(n.midi, 0.25, 440)
  }
  function save() {
    const clean = mono(notes)
    onSave({ id: draft.id, title: title.trim() || 'Sem título', by: draft.by ?? 'Importada', level: difficulty(clean, bpm), bpm, key: guessKey(clean), bar, notes: clean, free: draft.free, audio: !!draft.audio, detail }, { audio: draft.audio, layers })
    if (clean.length !== notes.length) setSel([])
    setNotesNow(clean) // show exactly what was saved (overlaps are trimmed)
    setKept({ notes: clean, title, bpm, bar, saved: true })
  }

  const rows = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) // the keyboard turned on its side: leftmost key on top
  const cur = sel.length === 1 ? notes[sel[0]] : null
  return (
    <div className="editor" tabIndex={-1} onKeyDown={onKey}>
      <header className="bar">
        <button onClick={cancel}>← {dirty ? 'Cancelar' : 'Voltar'}</button>
        <button disabled={!past.length} onClick={undo} title="Ctrl+Z">Desfazer</button>
        <input className="title-in" aria-label="Título" value={title} onChange={e => setTitle(e.target.value)} />
        {!draft.free && <>
          <label className="check">BPM
            <input className="num-in" type="number" min={30} max={240} value={typedBpm || ''} onChange={e => setBpm(+e.target.value)} />
          </label>
          <label className="check">Compasso
            <select value={bar} onChange={e => setBar(+e.target.value)}>{[2, 3, 4].map(b => <option key={b} value={b}>{b}/4</option>)}</select>
          </label>
        </>}
        {layers && layers.length > 1 && (
          <label className="check">Faixa
            <select value={layer} disabled={detail === 'all'} onChange={e => rebuild(+e.target.value, detail ?? 'mid')}>{layers.map((l, i) => <option key={i} value={i}>{l.name}</option>)}</select>
          </label>
        )}
        {!layers && draft.audio && (
          <button disabled={working} onClick={retranscribe} title="Refaz as notas a partir da gravação guardada (leva alguns minutos). Desfazer traz de volta o que você corrigiu à mão.">
            {busy || 'Escolher dificuldade (refaz a transcrição)'}
          </button>
        )}
        {layers && (
          <label className="check" title="Trocar a dificuldade refaz as notas a partir da transcrição. Desfazer traz de volta o que você corrigiu à mão.">Dificuldade
            <Seg value={detail ?? 'mid'} onChange={d => rebuild(layer, d)} options={DETAILS.map(([v, name]) => [v, name])} />
          </label>
        )}
        <span className="section">{notes.length} notas · nível {difficulty(mono(notes), bpm)}</span>
        <button className="primary" disabled={!notes.length || (kept.saved && !dirty)} onClick={save}>{kept.saved && !dirty ? 'Salvo ✓' : 'Salvar'}</button>
      </header>

      <div className="roll" ref={scroll}>
        <div className="keys" style={{ height: (rows.length + 1) * ROW }}>
          <i className="corner" />
          {rows.map(m => <span key={m} className={isBlack(m) ? 'black' : ''}>{solfege(m)} {degree(m, 0)}</span>)}
        </div>
        <div className="track">
        <div className="ruler" style={{ width: total * PX }} title="Arraste para escolher onde começar a ouvir" onPointerDown={seek} onPointerMove={seek}>
          <i style={{ left: from * PX }} />
          {Array.from({ length: Math.ceil(Math.max(0, ...notes.map(n => n.start + n.dur))) }, (_, k) => (
            <button key={k} style={{ left: k * PX + PX / 2 }} aria-label={`Excluir coluna ${k + 1}`} title="Excluir esta coluna (o que vem depois volta um tempo)"
              onPointerDown={e => e.stopPropagation()} onClick={() => removeColumn(k)}>×</button>
          ))}
        </div>
        <div className="sheet" ref={sheet} style={{ width: total * PX, height: rows.length * ROW }} onDoubleClick={add} onClick={e => e.target === e.currentTarget && !boxed.current && setSel([])}
          onPointerDown={boxStart} onPointerMove={boxMove} onPointerUp={() => setBox(null)} onPointerCancel={() => setBox(null)}>
          {rows.map((m, i) => isBlack(m) && <i key={m} className="lane" style={{ top: i * ROW }} />)}
          {notes.map((saved, i) => {
            const n = drag && sel.includes(i) ? shifted(saved, drag.by) : saved
            return (
              <button key={i} className={sel.includes(i) ? 'note on' : 'note'} aria-label={`${solfege(n.midi)}${octave(n.midi)}`}
                style={{ left: n.start * PX, top: (n.midi - lo) * ROW, width: Math.max(4, n.dur * PX - 1), background: `hsl(${(n.midi % 12) * 30} 85% 55%)` }}
                onPointerDown={e => grab(e, i)} onPointerMove={dragTo} onPointerUp={drop} onPointerCancel={() => setDrag(null)}
                onClick={e => { if (!e.detail) { setSel([i]); tone(n.midi, 0.25, 440) } }} /* keyboard only: the pointer is handled above */>
                <i />
              </button>
            )
          })}
          {box && <div className="box" style={{ left: Math.min(box.x, box.x + box.w), top: Math.min(box.y, box.y + box.h), width: Math.abs(box.w), height: Math.abs(box.h) }} />}
          <div className="tl-head" ref={head} style={{ left: from * PX }} onPointerDown={seek} onPointerMove={seek} />
        </div>
        </div>
      </div>

      <footer className="bar">
        <button className="primary" onClick={preview}>{on ? 'Parar' : 'Ouvir'}</button>
        <label className="speed">Velocidade
          <input type="range" min={0.5} max={1.5} step={0.05} value={speed} onChange={e => { if (on) stop(); setSpeed(+e.target.value) }} />
          <b>{Math.round(speed * 100)}%</b>
        </label>
        <button disabled={!notes.length} onClick={selectAll} title="Ctrl+A">Selecionar tudo</button>
        {sel.length ? <>
          <b className="picked">{cur ? `${solfege(cur.midi)} ${degree(cur.midi, 0)}` : `${sel.length} notas`}</b>
          <div className="seg">
            <button onClick={() => pitch(1)} title="Seta para baixo">Mais aguda</button>
            <button onClick={() => pitch(-1)} title="Seta para cima">Mais grave</button>
          </div>
          <div className="seg">
            <button onClick={() => move(-grid)} title="Seta para a esquerda">Antes</button>
            <button onClick={() => move(grid)} title="Seta para a direita">Depois</button>
          </div>
          <div className="seg">
            <button onClick={() => stretch(-grid)} title="Shift + seta para a esquerda">Encurtar</button>
            <button onClick={() => stretch(grid)} title="Shift + seta para a direita">Alongar</button>
          </div>
          <button onClick={remove} title="Delete">{cur ? 'Excluir nota' : 'Excluir notas'}</button>
        </> : <span className="section">Arraste uma nota para movê-la, ou a ponta direita para mudar o tamanho; duplo clique no vazio cria uma. Para selecionar várias, arraste o mouse no vazio ou use Shift + clique. Na barra de cima, × exclui a coluna e arrastar escolhe onde começar a ouvir.</span>}
        <span className="section" style={{ marginLeft: 'auto' }}>Tudo de uma vez:</span>
        <div className="seg">
          <button onClick={() => setNotes(notes.map(n => ({ ...n, midi: n.midi - 12 })))}>Oitava abaixo</button>
          <button onClick={() => setNotes(notes.map(n => ({ ...n, midi: n.midi + 12 })))}>Oitava acima</button>
        </div>
      </footer>
    </div>
  )
}
