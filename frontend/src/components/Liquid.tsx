import { useEffect, useRef, type CSSProperties } from 'react'

// w: размер (vmax), x/y: позиция (%), k: сила параллакса, d: период дрейфа (с)
const ORBS = [
  { w: 46, x: 58, y: -10, k: 30, d: 19 },
  { w: 30, x: 76, y: 46, k: -45, d: 23 },
  { w: 38, x: -12, y: 56, k: 55, d: 27 },
  { w: 15, x: 40, y: 18, k: -70, d: 17 },
  { w: 9, x: 90, y: 16, k: 90, d: 15 },
]

// Стеклянные капли. Анимируется только transform (идёт на видеокарте), параллакс обновляется не чаще кадра.
export default function Liquid({ playing, paused = false, className = '' }: { playing: boolean; paused?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (paused || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = ref.current!
    let raf = 0, x = 0, y = 0
    const flush = () => { raf = 0; el.style.setProperty('--mx', String(x)); el.style.setProperty('--my', String(y)) }
    const move = (e: PointerEvent) => {
      x = e.clientX / innerWidth - 0.5
      y = e.clientY / innerHeight - 0.5
      if (!raf) raf = requestAnimationFrame(flush)
    }
    addEventListener('pointermove', move, { passive: true })
    return () => { removeEventListener('pointermove', move); cancelAnimationFrame(raf) }
  }, [paused])

  return (
    <div ref={ref} className={`liquid ${className}`} data-playing={playing} data-paused={paused} aria-hidden>
      {ORBS.map((o, i) => (
        <i key={i} className="orb" style={{ width: `${o.w}vmax`, left: `${o.x}%`, top: `${o.y}%`, '--k': o.k, '--d': `${o.d}s` } as CSSProperties} />
      ))}
    </div>
  )
}
