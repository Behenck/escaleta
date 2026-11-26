import type { Config } from './music.ts'

/** YIN pitch detector (monophonic). Returns Hz, or null when the buffer has no clear pitch. */
export function detectPitch(buf: Float32Array, sampleRate: number, fMin = 100, fMax = 2200): number | null {
  const tauMax = Math.min(Math.floor(sampleRate / fMin), buf.length >> 1)
  const tauMin = Math.floor(sampleRate / fMax)
  const w = buf.length - tauMax
  const d = new Float32Array(tauMax + 2).fill(1) // cumulative-mean-normalised difference
  let sum = 0
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0
    for (let i = 0; i < w; i++) { const x = buf[i] - buf[i + tau]; s += x * x }
    sum += s
    if (sum) d[tau] = s * tau / sum
  }
  for (let tau = tauMin; tau <= tauMax; tau++) {
    if (d[tau] >= 0.15) continue
    while (tau < tauMax && d[tau + 1] < d[tau]) tau++
    const a = d[tau - 1], b = d[tau], c = d[tau + 1]
    return sampleRate / (tau + ((a - c) / (2 * (a - 2 * b + c)) || 0)) // parabolic interpolation
  }
  return null
}

let ctx: AudioContext | undefined
let analyser: AnalyserNode | undefined
let last: number | null = null
const buf = new Float32Array(2048)

export const audio = () => (ctx ??= new AudioContext())
export const micOn = () => !!analyser

export async function startMic() {
  if (analyser) return
  // browser voice processing mangles instrument tone, so turn all of it off
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  const c = audio()
  void c.resume() // not awaited: without a click on the page yet it only resolves at the first one
  analyser = c.createAnalyser()
  analyser.fftSize = buf.length
  // Two cascaded high-passes (24 dB/oct). A boosted laptop mic delivers rumble below the instrument's range
  // many times louder than the note itself, and with it in the buffer YIN finds no pitch at all.
  const hp = () => new BiquadFilterNode(c, { type: 'highpass', frequency: 150 })
  c.createMediaStreamSource(stream).connect(hp()).connect(hp()).connect(analyser)
}

export type Heard = { rms: number; freq: number | null; midi: number | null; cents: number }

/** Read what the mic hears right now. `midi` is only set once the same note is seen on two consecutive reads. */
export function listen(cfg: Config): Heard {
  if (!analyser) return { rms: 0, freq: null, midi: null, cents: 0 }
  analyser.getFloatTimeDomainData(buf)
  let e = 0
  for (const x of buf) e += x * x
  const rms = Math.sqrt(e / buf.length)
  const freq = rms > cfg.gate ? detectPitch(buf, audio().sampleRate) : null
  const exact = freq ? 69 + 12 * Math.log2(freq / cfg.a4) : null
  const m = exact === null ? null : Math.round(exact)
  const midi = m === last ? m : null
  last = m
  return { rms, freq, midi, cents: exact === null || m === null ? 0 : (exact - m) * 100 }
}

/** Metronome tick: a burst of noise, which has no pitch, so the mic hearing it never counts as a note. */
export function click(strong: boolean) {
  const c = audio()
  void c.resume()
  const n = Math.floor(c.sampleRate * 0.03), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2
  const s = c.createBufferSource(), g = c.createGain()
  s.buffer = b
  g.gain.value = strong ? 0.6 : 0.3
  s.connect(g).connect(c.destination)
  s.start()
}

/** Play a note (used by the "Ouvir" demo). */
export function tone(midi: number, sec: number, a4: number) {
  const c = audio()
  void c.resume()
  const o = c.createOscillator(), g = c.createGain(), t = c.currentTime
  o.type = 'triangle'
  o.frequency.value = a4 * 2 ** ((midi - 69) / 12)
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(0.3, t + 0.02)
  g.gain.setValueAtTime(0.3, Math.max(t + 0.02, t + sec - 0.05))
  g.gain.linearRampToValueAtTime(0, t + sec)
  o.connect(g).connect(c.destination)
  o.start(t)
  o.stop(t + sec)
}
