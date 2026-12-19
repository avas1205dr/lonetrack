import type { TrackMetadata } from '../api/types'
import { usePlayer } from '../store/player'
import { useCard } from '../store/card'
import { fmt } from '../lib/time'
import Cover from './Cover'

// Список треков: клик играет всё как очередь, правый клик открывает карточку трека
export default function TrackRows({ tracks }: { tracks: TrackMetadata[] }) {
  const playAt = usePlayer((s) => s.playAt)
  const openMenu = useCard((s) => s.openMenu)
  if (!tracks.length) return <p className="note">Здесь пока пусто.</p>
  return (
    <ol className="panel glass rows">
      {tracks.map((t, i) => (
        <li key={`${t.source}:${t.external_id}`} onContextMenu={(e) => { e.preventDefault(); openMenu(t, e.clientX, e.clientY) }}>
          <button className="qrow" onClick={() => void playAt(tracks, i)}>
            <Cover src={t.album_cover_url} size={120} />
            <span><b>{t.name}</b><small>{t.artist_name}{t.album_name ? ` · ${t.album_name}` : ''}</small></span>
            <em>{fmt(t.duration_seconds)}</em>
          </button>
          <button className="clear" aria-label="Ещё" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(t, r.right - 344, r.bottom + 4) }}>⋯</button>
        </li>
      ))}
    </ol>
  )
}
