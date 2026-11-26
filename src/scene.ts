import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { isBlack } from './music.ts'
import type { Config, Note } from './music.ts'

// World units: one white key is 1 wide. Keys run along X, from the hinge (z = 0) towards the player (+z).
const KEY_L = 4.4, BLACK_L = 2.7
const SCALE = 2.4 // lane units per beat
const AHEAD = 9 // beats of lane shown ahead of the hit line
const GREEN = 0x3ddc97, RED = 0xff5d6c, AMBER = 0xffb84d

export type Scene = ReturnType<typeof createScene>
type Build = { cfg: Config; keyLabel: (midi: number) => string; notes?: Note[]; bar?: number; noteLabel?: (n: Note) => string }
type Item = { start: number; end: number; i: number; obj: THREE.Object3D; color?: THREE.Color; mat?: THREE.MeshStandardMaterial; label?: THREE.Sprite }

const textures = new Map<string, THREE.Texture>()
function text(t: string, color: string, size: number, outline?: string) {
  const id = t + color
  let tex = textures.get(id)
  if (!tex) {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const g = c.getContext('2d')!
    g.font = `700 ${[76, 76, 68, 54, 44][t.length] ?? 40}px system-ui, sans-serif`
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'
    if (outline) { g.lineWidth = 10; g.strokeStyle = outline; g.strokeText(t, 64, 68) }
    g.fillStyle = color
    g.fillText(t, 64, 68)
    tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    textures.set(id, tex)
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }))
  s.scale.setScalar(size)
  s.renderOrder = 5
  return s
}

let fadeTex: THREE.Texture | undefined
function fade() { // lane backdrop: solid near the keys, vanishing in the distance
  if (fadeTex) return fadeTex
  const c = document.createElement('canvas')
  c.width = 1; c.height = 64
  const g = c.getContext('2d')!, grad = g.createLinearGradient(0, 0, 0, 64)
  grad.addColorStop(0, 'rgba(20,27,48,0)')
  grad.addColorStop(0.6, 'rgba(20,27,48,.75)')
  grad.addColorStop(1, 'rgba(20,27,48,.9)')
  g.fillStyle = grad
  g.fillRect(0, 0, 1, 64)
  return (fadeTex = new THREE.CanvasTexture(c))
}

export function createScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  const scene = new THREE.Scene()
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.8
  const sun = new THREE.DirectionalLight(0xffffff, 1.4)
  sun.position.set(-8, 16, 10)
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 400)
  const root = new THREE.Group()
  scene.add(sun, root)

  let keys: { midi: number; base: number; mat: THREE.MeshStandardMaterial; mesh: THREE.Mesh }[] = []
  let items: Item[] = []
  let track: THREE.Group | null = null // moving part of the lane; null in showcase mode
  let inst = new THREE.Group()
  let W = 19
  const tmp = new THREE.Color()

  function clear() {
    root.traverse(o => {
      if (o instanceof THREE.Mesh) o.geometry.dispose()
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) (o.material as THREE.Material).dispose()
    })
    root.clear()
  }

  function build({ cfg, keyLabel, notes, bar = 4, noteLabel }: Build) {
    clear()
    keys = []; items = []; track = null

    let w = 0
    const layout = Array.from({ length: cfg.keys }, (_, i) => {
      const midi = cfg.first + i, black = isBlack(midi)
      const x = black ? w : w + 0.5 // a black key sits on the boundary between two whites
      if (!black) w++
      return { midi, black, x }
    })
    W = w
    const X = (x: number) => x - W / 2

    // instrument
    inst = new THREE.Group()
    root.add(inst)
    const body = new THREE.MeshPhysicalMaterial({ color: cfg.color, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.15 })
    const box = (bw: number, h: number, d: number, r: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(bw, h, d, 4, r), mat)
      m.position.set(x, y, z)
      inst.add(m)
    }
    const D = KEY_L + 3.4, zc = (KEY_L - 2.2) / 2 // body spans z from -2.8 to KEY_L + 0.6
    box(W + 3.3, 0.8, D - 0.1, 0.35, 0, -0.4, zc, body) // base tray
    box(W + 3.4, 1.1, 2.7, 0.4, 0, 0.4, -1.45, body) // casing over the reeds
    for (const s of [-1, 1]) box(1.6, 1.1, D, 0.4, s * (W / 2 + 0.9), 0.4, zc, body) // end caps
    box(W * 0.62, 0.06, 0.5, 0.02, 0, 0.95, -1.5, new THREE.MeshStandardMaterial({ color: 0xdfe3ea, metalness: 1, roughness: 0.25 }))
    const plastic = new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.35 })
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 1.9, 24), plastic) // mouthpiece
    pipe.rotation.z = Math.PI / 2
    pipe.position.set(-(W / 2 + 1.7 + 0.9), 0.3, -1.4)
    inst.add(pipe)
    box(0.8, 0.28, 0.8, 0.12, -(W / 2 + 1.7 + 2.0), 0.3, -1.4, plastic)

    const whiteGeo = new RoundedBoxGeometry(0.94, 0.5, KEY_L, 2, 0.06).translate(0, 0, KEY_L / 2) // pivot at the hinge
    const blackGeo = new RoundedBoxGeometry(0.56, 0.5, BLACK_L, 2, 0.08).translate(0, 0, BLACK_L / 2)
    for (const k of layout) {
      const base = k.black ? 0x15171c : 0xf6f3ec
      const mat = new THREE.MeshStandardMaterial({ color: base, roughness: 0.28 })
      const mesh = new THREE.Mesh(k.black ? blackGeo : whiteGeo, mat)
      mesh.position.set(X(k.x), k.black ? 0.62 : 0.25, 0)
      inst.add(mesh)
      keys.push({ midi: k.midi, base, mat, mesh })
      const t = k.black ? '' : keyLabel(k.midi)
      if (t) { const s = text(t, '#5b6170', 0.62); s.position.set(0, 0.3, KEY_L - 0.55); mesh.add(s) }
    }

    // lane of incoming notes, rising behind the instrument
    if (notes) {
      const lane = new THREE.Group()
      lane.position.set(0, 1, -0.1)
      lane.rotation.x = 1
      root.add(lane)
      const L = AHEAD * SCALE
      const flat = (fw: number, l: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(fw, l), mat)
        m.rotation.x = -Math.PI / 2
        m.position.set(x, y, z)
        parent.add(m)
        return m
      }
      flat(W, L, 0, 0, -L / 2, new THREE.MeshBasicMaterial({ map: fade(), transparent: true, depthWrite: false }), lane)
      const stripe = new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.22, depthWrite: false })
      for (const k of layout) if (k.black) flat(0.56, L, X(k.x), 0.01, -L / 2, stripe, lane).renderOrder = 1
      lane.add(new THREE.Mesh(new THREE.BoxGeometry(W, 0.06, 0.12), new THREE.MeshBasicMaterial({ color: AMBER }))) // hit line

      track = new THREE.Group()
      lane.add(track)
      const beatLine = [0.07, 0.22].map(opacity => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false }))
      const end = Math.max(...notes.map(n => n.start + n.dur))
      for (let b = 0; b <= end; b++) {
        const obj = flat(W, 0.04, 0, 0.02, -b * SCALE, beatLine[b % bar ? 0 : 1], track)
        obj.renderOrder = 2
        items.push({ start: b, end: b, i: -1, obj })
      }
      notes.forEach((n, i) => {
        const k = layout[n.midi - cfg.first]
        if (!k) return
        const len = Math.max(n.dur * SCALE - 0.14, 0.3)
        const mat = new THREE.MeshStandardMaterial({ roughness: 0.35 })
        const obj = new THREE.Mesh(new RoundedBoxGeometry(k.black ? 0.5 : 0.82, 0.24, len, 3, 0.1), mat)
        obj.position.set(X(k.x), 0.15, -n.start * SCALE - len / 2 - 0.07)
        const t = noteLabel?.(n)
        let label: THREE.Sprite | undefined
        if (t) { label = text(t, '#ffffff', 0.85, '#0b0e17'); label.position.set(0, 0.4, len / 2 - 0.42); obj.add(label) }
        track!.add(obj)
        items.push({ start: n.start, end: n.start + n.dur, i, obj, mat, label, color: new THREE.Color().setHSL((n.midi % 12) / 12, 0.85, 0.5) })
      })
    }
    resize()
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    // distance at which the whole keyboard fits the width
    const d = Math.max((W + (track ? 10 : 16)) / 2 /(Math.tan(camera.fov * Math.PI / 360) * camera.aspect), 14)
    if (track) { camera.position.set(0, d * 0.5, d * 0.87); camera.lookAt(0, d * 0.13, 0) }
    else { camera.position.set(0, d * 0.62, d * 0.78); camera.lookAt(0, 0, 1) }
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(canvas)

  /** Draw one frame. `target` is the key to play next, `heard` the key the mic hears, `marks` per-note 1 hit / 2 missed / 3 released early. */
  function frame(beat: number, target: number | null, heard: number | null, marks?: Int8Array) {
    const t = performance.now() / 1000
    for (const k of keys) {
      const on = k.midi === heard, tg = k.midi === target
      const c = on ? (target === null || tg ? GREEN : RED) : tg ? AMBER : 0
      k.mat.color.setHex(c || k.base)
      k.mat.emissive.setHex(c)
      k.mat.emissiveIntensity = on ? 0.6 : 0.35 + 0.2 * Math.sin(t * 7)
      k.mesh.rotation.x += ((on ? 0.05 : 0) - k.mesh.rotation.x) * 0.3 // key dips while it sounds
    }
    if (track) {
      track.position.z = beat * SCALE
      for (const it of items) {
        it.obj.visible = it.end > beat - 0.25 && it.start < beat + AHEAD
        if (!it.obj.visible || !it.mat) continue
        const m = marks?.[it.i], f = Math.min(1, (beat + AHEAD - it.start) / 2) // fade in at the far end
        tmp.set(m === 1 ? GREEN : m === 2 ? RED : m === 3 ? AMBER : it.color!).multiplyScalar(f)
        it.mat.color.copy(tmp)
        it.mat.emissive.copy(tmp)
        it.mat.emissiveIntensity = 0.25
        if (it.label) { it.label.visible = it.start > beat; it.label.material.opacity = f }
      }
    } else inst.rotation.y = Math.sin(t * 0.4) * 0.35 // showcase: gentle sway
    renderer.render(scene, camera)
  }

  function dispose() {
    ro.disconnect()
    clear()
    scene.environment?.dispose()
    renderer.dispose()
  }

  return { build, frame, dispose }
}
