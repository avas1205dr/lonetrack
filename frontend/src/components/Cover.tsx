import { useEffect, useState } from 'react'
import { thumb } from '../lib/img'

// Обложка с запасным вариантом: миниатюра -> оригинал -> заглушка (вместо значка «битой картинки»)
export default function Cover({ src, size = 400 }: { src?: string | null; size?: number }) {
  const [stage, setStage] = useState(0)
  useEffect(() => setStage(0), [src])
  if (!src || stage > 1) return <i />
  return (
    <img src={stage === 0 ? (thumb(src, size) ?? src) : src} alt="" loading="lazy" referrerPolicy="no-referrer"
      onError={() => setStage((s) => s + 1)} />
  )
}
