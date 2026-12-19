import type { TrackMetadata } from '../api/types'
import { keyOf, useLibrary } from '../store/library'

export default function Like({ track, className = '', label }: { track: TrackMetadata; className?: string; label?: boolean }) {
  const on = useLibrary((s) => s.likes.some((x) => keyOf(x) === keyOf(track)))
  const toggle = useLibrary((s) => s.toggleLike)
  return (
    <button className={`like ${className}`} data-on={on} aria-pressed={on} aria-label={on ? 'Убрать из любимых' : 'В любимые'} onClick={() => toggle(track)}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden>
        <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.4A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
      </svg>
      {label && (on ? 'В любимых' : 'Нравится')}
    </button>
  )
}
