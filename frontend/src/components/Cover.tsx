import { useState } from 'react'
import { coverCandidates } from '../lib/img'

function CoverImages({ candidates, eager }: { candidates: string[]; eager: boolean }) {
  const [index, setIndex] = useState(0)
  const src = candidates[index]
  if (!src) return <i className="cover-placeholder" aria-hidden="true" />
  return <img key={src} src={src} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
    onError={() => setIndex((current) => current === index ? current + 1 : current)} />
}

export default function Cover({
  src, size = 400, fullscreen = false, eager = false,
}: { src?: string | null; size?: number; fullscreen?: boolean; eager?: boolean }) {
  const candidates = coverCandidates(src, size, fullscreen)
  // Reset the fallback state synchronously; late errors from the previous track cannot advance this list.
  return <CoverImages key={JSON.stringify(candidates)} candidates={candidates} eager={eager} />
}
