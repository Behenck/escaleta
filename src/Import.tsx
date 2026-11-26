import { useEffect, useMemo, useRef, useState } from 'react'
import { tone } from './audio.ts'
import { DETAILS, difficulty, extract, fromAudio, fromFile, fromYoutube, guessKey, mono } from './import.ts'
import type { Draft, Extra } from './import.ts'
import { isBlack, octave, solfege } from './music.ts'
import type { Detail, Note, Song } from './music.ts'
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

const PX = 70 // pixels per beat (per second for audio imports)
const ROW = 18

/** Piano roll to review a transcription: fix, add or delete notes, then save. */
export function Editor({ draft, onSave, onCancel }: { draft: Draft; onSave: (song: Song, extra: Extra) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(draft.title)
  const [notes, setNotesNow] = useState(draft.notes)
  const [sel, setSel] = useState<number | null>(null)
  const [layer, setLayer] = useState(0)
  const [detail, setDetail] = useState(draft.detail)
  const [layers, setLayers] = useState(draft.layers)
  const [busy, setBusy] = useState('') // progress or error of a re-transcription
  const [working, setWorking] = useState(false)
  const [on, setOn] = useState(false) // preview playing
  type Snap = { notes: Note[]; layer: number; detail: Detail | undefined }
  const [past, setPast] = useState<Snap[]>([]) // undo history, newest last
  /** Every change to the notes goes through here, so it can be undone. */
  const setNotes = (next: Note[]) => { setPast(p => [...p.slice(-199), { notes, layer, detail }]); setNotesNow(next) }
  function undo() {
    const p = past[past.length - 1]
    if (!p) return
    setPast(past.slice(0, -1)); setNotesNow(p.notes); setLayer(p.layer); setDetail(p.detail); setSel(null)
  }
  const dirty = past.length > 0 || title !== draft.title
  const cancel = () => { if (!dirty || confirm('Sair sem salvar? As alterações nesta música serão perdidas.')) onCancel() }
  const grid = draft.free ? 0.05 : 0.25 // nudge step
  const sec = 60 / draft.bpm // seconds per beat

  const pitches = notes.map(n => n.midi)
  const top = pitches.length ? Math.max(...pitches) : 72, bottom = pitches.length ? Math.min(...pitches) : 60
  const pad = Math.max(3, Math.ceil((24 - (top - bottom)) / 2)) // show at least two octaves
  const hi = top + pad, lo = bottom - pad
  const total = Math.max(8, ...notes.map(n => n.start + n.dur)) + 2

  const scroll = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null)
  const raf = useRef(0), latest = useRef(notes)
  latest.current = notes
  const player = useMemo(() => (draft.audio ? new Audio(URL.createObjectURL(draft.audio)) : null), [draft.audio])

  function stop() {
    cancelAnimationFrame(raf.current)
    player?.pause()
    setOn(false)
  }
  /** Play the recording with the transcribed notes on top, from the selected note (or from what is on screen). */
  function preview() {
    if (on) return stop()
    const from = sel !== null ? notes[sel].start : scroll.current!.scrollLeft / PX
    let i = notes.findIndex(n => n.start >= from)
    if (i < 0) i = notes.length
    const t0 = performance.now()
    if (player) { player.currentTime = from * sec; void player.play() }
    const tick = () => {
      const t = from + (performance.now() - t0) / 1000 / sec, ns = latest.current, box = scroll.current!
      while (ns[i] && ns[i].start <= t) { tone(ns[i].midi, ns[i].dur * sec, 440); i++ }
      head.current!.style.left = `${t * PX}px`
      if (t * PX > box.scrollLeft + box.clientWidth - 120) box.scrollLeft = t * PX - 120 // keep the playhead in view
      if (t > total) return stop()
      raf.current = requestAnimationFrame(tick)
    }
    setOn(true)
    tick()
  }
  useEffect(() => () => { cancelAnimationFrame(raf.current); player?.pause(); if (player) URL.revokeObjectURL(player.src) }, [player])

  /** Change (or, returning null, delete) the selected note. */
  function edit(f: (n: Note) => Note | null) {
    if (sel === null) return
    const next = f(notes[sel]), rest = notes.filter((_, i) => i !== sel)
    const all = next ? [...rest, next].sort((a, b) => a.start - b.start) : rest
    setNotes(all)
    setSel(next ? all.indexOf(next) : null)
    if (next && next.midi !== notes[sel].midi) tone(next.midi, 0.25, 440)
  }
  const pitch = (d: number) => edit(n => ({ ...n, midi: Math.max(21, Math.min(108, n.midi + d)) }))
  const move = (d: number) => edit(n => ({ ...n, start: +Math.max(0, n.start + d).toFixed(3) }))
  const stretch = (d: number) => edit(n => ({ ...n, dur: +Math.max(grid, n.dur + d).toFixed(3) }))
  const rebuild = (l: number, d: Detail) => { // back to the raw transcription at another difficulty; Desfazer brings the edits back
    setNotes(extract(layers!, l, d, draft.free))
    setLayer(l); setDetail(d); setSel(null)
  }
  /** Songs saved without their raw transcription: build it again from the stored recording, which unlocks the difficulty levels. */
  async function retranscribe() {
    setWorking(true)
    try {
      const d = await fromAudio(draft.audio!, title, setBusy)
      setNotes(extract(d.layers!, 0, 'solo', true))
      setLayers(d.layers); setDetail('solo'); setSel(null)
      setBusy('')
    } catch (e) { setBusy(e instanceof Error ? e.message : 'Não deu certo.') }
    setWorking(false)
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    const k = e.key, big = e.shiftKey
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') undo()
    else if (k === ' ') preview()
    else if (k === 'ArrowUp') pitch(big ? 12 : 1)
    else if (k === 'ArrowDown') pitch(big ? -12 : -1)
    else if (k === 'ArrowLeft') big ? stretch(-grid) : move(-grid)
    else if (k === 'ArrowRight') big ? stretch(grid) : move(grid)
    else if (k === 'Delete' || k === 'Backspace') edit(() => null)
    else return
    e.preventDefault()
  }
  function add(e: React.MouseEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return // double-click on a note, not on empty space
    const r = e.currentTarget.getBoundingClientRect()
    const n = { midi: hi - Math.floor((e.clientY - r.top) / ROW), start: Math.round((e.clientX - r.left) / PX / grid) * grid, dur: draft.free ? 0.4 : 1 }
    const all = [...notes, n].sort((a, b) => a.start - b.start)
    setNotes(all)
    setSel(all.indexOf(n))
    tone(n.midi, 0.25, 440)
  }
  function save() {
    const clean = mono(notes)
    onSave({ id: draft.id, title: title.trim() || 'Sem título', by: 'Importada', level: difficulty(clean, draft.bpm), bpm: draft.bpm, key: guessKey(clean), bar: draft.bar, notes: clean, free: draft.free, audio: !!draft.audio, detail }, { audio: draft.audio, layers })
  }

  const rows = Array.from({ length: hi - lo + 1 }, (_, i) => hi - i)
  const cur = sel === null ? null : notes[sel]
  return (
    <div className="editor" tabIndex={-1} onKeyDown={onKey}>
      <header className="bar">
        <button onClick={cancel}>← Cancelar</button>
        <button disabled={!past.length} onClick={undo} title="Ctrl+Z">Desfazer</button>
        <input className="title-in" aria-label="Título" value={title} onChange={e => setTitle(e.target.value)} />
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
        <span className="section">{notes.length} notas · nível {difficulty(mono(notes), draft.bpm)}</span>
        <button className="primary" disabled={!notes.length} onClick={save}>Salvar</button>
      </header>

      <div className="roll" ref={scroll}>
        <div className="keys" style={{ height: rows.length * ROW }}>
          {rows.map(m => <span key={m} className={isBlack(m) ? 'black' : ''}>{m % 12 === 0 || !isBlack(m) ? solfege(m) + (m % 12 === 0 ? octave(m) : '') : ''}</span>)}
        </div>
        <div className="sheet" style={{ width: total * PX, height: rows.length * ROW }} onDoubleClick={add} onClick={e => e.target === e.currentTarget && setSel(null)}>
          {rows.map((m, i) => isBlack(m) && <i key={m} className="lane" style={{ top: i * ROW }} />)}
          {notes.map((n, i) => (
            <button key={i} className={i === sel ? 'note on' : 'note'} aria-label={`${solfege(n.midi)}${octave(n.midi)}`}
              style={{ left: n.start * PX, top: (hi - n.midi) * ROW, width: Math.max(4, n.dur * PX - 1), background: `hsl(${(n.midi % 12) * 30} 85% 55%)` }}
              onClick={() => { setSel(i); tone(n.midi, 0.25, 440) }} />
          ))}
          <div className="tl-head" ref={head} />
        </div>
      </div>

      <footer className="bar">
        <button className="primary" onClick={preview}>{on ? 'Parar' : 'Ouvir'}</button>
        {cur ? <>
          <b className="picked">{solfege(cur.midi)}{octave(cur.midi)}</b>
          <div className="seg">
            <button onClick={() => pitch(1)} title="Seta para cima">Mais aguda</button>
            <button onClick={() => pitch(-1)} title="Seta para baixo">Mais grave</button>
          </div>
          <div className="seg">
            <button onClick={() => move(-grid)} title="Seta para a esquerda">Antes</button>
            <button onClick={() => move(grid)} title="Seta para a direita">Depois</button>
          </div>
          <div className="seg">
            <button onClick={() => stretch(-grid)} title="Shift + seta para a esquerda">Encurtar</button>
            <button onClick={() => stretch(grid)} title="Shift + seta para a direita">Alongar</button>
          </div>
          <button onClick={() => edit(() => null)} title="Delete">Excluir nota</button>
        </> : <span className="section">Clique em uma nota para corrigir. Duplo clique no vazio cria uma nota.</span>}
        <span className="section" style={{ marginLeft: 'auto' }}>Tudo de uma vez:</span>
        <div className="seg">
          <button onClick={() => setNotes(notes.map(n => ({ ...n, midi: n.midi - 12 })))}>Oitava abaixo</button>
          <button onClick={() => setNotes(notes.map(n => ({ ...n, midi: n.midi + 12 })))}>Oitava acima</button>
        </div>
      </footer>
    </div>
  )
}
