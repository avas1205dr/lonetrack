import { useMemo, useRef, useState, type CSSProperties } from 'react'
import { seek } from '../lib/audio'

const BARS = 72

// Детерминированный «профиль громкости» трека (по id), чтобы у каждого трека был свой рисунок
function profile(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  let s = 0.5
  return Array.from({ length: BARS }, () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    s = s * 0.55 + (((h >>> 0) % 1000) / 1000) * 0.45
    return 0.2 + s * 0.8
  })
}

// Волна = полоса перемотки: тяни или кликай. Пока тянешь, трек не дёргается, перемотка применяется при отпускании
export default function Wave({ seed, time, duration, busy, className }: {
  seed: string; time: number; duration: number; busy?: boolean; className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const heights = useMemo(() => profile(seed), [seed])
  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width))
  }
  const p = drag ?? (duration ? Math.min(1, time / duration) : 0)

  return (
    <div
      ref={ref} role="slider" tabIndex={0} aria-label="Перемотка"
      aria-valuemin={0} aria-valuemax={duration} aria-valuenow={Math.round(p * duration)}
      className={`wave ${className ?? ''}`} data-busy={busy}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(at(e.clientX)) }}
      onPointerMove={(e) => { if (drag !== null) setDrag(at(e.clientX)) }}
      onPointerUp={(e) => { const v = at(e.clientX); setDrag(null); seek(v * duration) }}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') seek(Math.min(duration, time + 5))
        if (e.key === 'ArrowLeft') seek(Math.max(0, time - 5))
      }}
    >
      {heights.map((h, i) => (
        <i key={i} data-on={i / BARS < p} style={{ height: `${h * 100}%`, '--i': i } as CSSProperties} />
      ))}
    </div>
  )
}
