import { useSound, SURROUND, ECHO } from '../store/sound'

const FREQ = [32, 64, 125, 250, 500, 1000, 2000, 3000, 4000, 8000, 12000, 16000]
type Graph = { preamp: GainNode; filters: BiquadFilterNode[]; lfo: OscillatorNode; lfoGain: GainNode; wet: GainNode; fb: GainNode }
let ctx: AudioContext | null = null
let graph: Graph | null = null
let attachedTo: HTMLAudioElement | null = null

// Скорость и тональность задаются самим <audio>, Web Audio для этого не нужен
export function applyRate(a: HTMLAudioElement, rate: number, pitch: boolean) {
  a.defaultPlaybackRate = rate
  a.playbackRate = rate
  const p = a as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }
  p.preservesPitch = !pitch; p.webkitPreservesPitch = !pitch; p.mozPreservesPitch = !pitch
}

function build(c: AudioContext): Graph {
  const preamp = c.createGain()
  const filters = FREQ.map((f, i) => {
    const b = c.createBiquadFilter()
    b.type = i === 0 ? 'lowshelf' : i === FREQ.length - 1 ? 'highshelf' : 'peaking'
    b.frequency.value = f; b.Q.value = 1.3; b.gain.value = 0
    return b
  })
  const pan = c.createStereoPanner()
  const lfo = c.createOscillator(); lfo.frequency.value = 0.1
  const lfoGain = c.createGain(); lfoGain.gain.value = 0
  const dry = c.createGain()
  const delay = c.createDelay(1); delay.delayTime.value = 0.28
  const wet = c.createGain(); wet.gain.value = 0
  const fb = c.createGain(); fb.gain.value = 0
  const limiter = c.createDynamicsCompressor() // защита от перегруза при усилении
  limiter.threshold.value = -2; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.003; limiter.release.value = 0.2

  let node: AudioNode = preamp
  for (const f of filters) { node.connect(f); node = f }
  node.connect(pan)
  lfo.connect(lfoGain); lfoGain.connect(pan.pan); lfo.start()
  pan.connect(dry); dry.connect(limiter)
  pan.connect(delay); delay.connect(wet); wet.connect(limiter)
  delay.connect(fb); fb.connect(delay)
  limiter.connect(c.destination)
  return { preamp, filters, lfo, lfoGain, wet, fb }
}

export function applySound() {
  if (!ctx || !graph) return
  const s = useSound.getState(), t = ctx.currentTime, on = s.enabled
  graph.preamp.gain.setTargetAtTime(on ? 10 ** (s.preamp / 20) : 1, t, 0.03)
  graph.filters.forEach((f, i) => f.gain.setTargetAtTime(on ? s.bands[i] : 0, t, 0.03))
  const hz = on ? SURROUND[s.surround][1] : 0
  graph.lfoGain.gain.setTargetAtTime(hz ? 0.9 : 0, t, 0.3)
  if (hz) graph.lfo.frequency.setTargetAtTime(hz, t, 0.3)
  const e = on ? ECHO[s.echo][1] : 0
  graph.wet.gain.setTargetAtTime(e, t, 0.1)
  graph.fb.gain.setTargetAtTime(e ? 0.25 + e : 0, t, 0.1)
}

const connected = new WeakSet<HTMLAudioElement>()

// Подключает <audio> к цепочке эквалайзера. Контекст создаётся при первом воспроизведении (после клика),
// иначе Chrome пишет «AudioContext was not allowed to start».
export function attach(a: HTMLAudioElement): boolean {
  if (a === attachedTo) return true
  attachedTo = a
  const start = () => {
    try {
      if (!ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        ctx = new AC()
        graph = build(ctx)
        useSound.subscribe(applySound)
      }
      if (!connected.has(a)) {
        ctx.createMediaElementSource(a).connect(graph!.preamp)
        connected.add(a)
        applySound()
      }
      void ctx.resume()
    } catch {
      useSound.setState({ available: false })
    }
  }
  a.addEventListener('play', start)
  if (!a.paused) start()
  return true
}
