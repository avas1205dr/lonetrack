import { useEffect, useRef } from 'react'

const N = 48 // сетка точек N x N

// Обложка, превращённая в растр: размер точки = яркость пикселя. Дышит под музыку, реагирует на курсор.
export default function Dots({ src, playing, className }: { src?: string | null; playing: boolean; className?: string }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const lum = useRef<Float32Array | null>(null)
  const live = useRef(playing)
  live.current = playing

  useEffect(() => {
    lum.current = null
    if (!src) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = c.height = N
      const g = c.getContext('2d', { willReadFrequently: true })!
      g.drawImage(img, 0, 0, N, N)
      try {
        const d = g.getImageData(0, 0, N, N).data
        const l = new Float32Array(N * N)
        for (let i = 0; i < l.length; i++) l[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255
        lum.current = l
      } catch { /* CORS: остаётся волновой узор */ }
    }
    img.src = src
  }, [src])

  useEffect(() => {
    const el = cv.current!
    const g = el.getContext('2d')!
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    const p = { x: -1, y: -1 }
    let raf = 0, t = 0, energy = 0
    const fit = () => {
      const r = el.getBoundingClientRect(), d = devicePixelRatio || 1
      el.width = r.width * d
      el.height = r.height * d
    }
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      p.x = (e.clientX - r.left) / r.width
      p.y = (e.clientY - r.top) / r.height
    }
    const leave = () => { p.x = p.y = -1 }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)

    const draw = () => {
      t += 0.016
      energy += ((live.current ? 1 : 0.15) - energy) * 0.04
      const s = el.width / N
      g.clearRect(0, 0, el.width, el.height)
      g.fillStyle = 'currentColor'
      const l = lum.current
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const base = l ? l[y * N + x] : 0.5 + 0.5 * Math.sin(Math.hypot(x - N / 2, y - N / 2) * 0.5 - t * 2)
          const wave = calm ? 0 : Math.sin(t * 3 + x * 0.4 + y * 0.3) * 0.2 * energy
          const near = p.x < 0 ? 0 : Math.max(0, 1 - Math.hypot((x + 0.5) / N - p.x, (y + 0.5) / N - p.y) * 5)
          const r = s * 0.5 * Math.min(1, Math.max(0.05, 0.1 + base * 0.9 + wave + near * 0.5))
          g.beginPath()
          g.arc((x + 0.5) * s, (y + 0.5) * s, r, 0, 6.283)
          g.fill()
        }
      }
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
    }
  }, [])

  return <canvas ref={cv} className={className} aria-hidden />
}
