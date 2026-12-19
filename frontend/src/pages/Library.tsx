import { useState, type CSSProperties } from 'react'
import { useLibrary, keyOf, type Playlist } from '../store/library'
import { usePlayer } from '../store/player'
import { fmt } from '../lib/time'
import type { TrackMetadata } from '../api/types'
import { useCard } from '../store/card'
import Cover from '../components/Cover'

function Rows({ tracks, onRemove }: { tracks: TrackMetadata[]; onRemove?: (k: string) => void }) {
  const playAt = usePlayer((s) => s.playAt)
  const openMenu = useCard((s) => s.openMenu)
  if (!tracks.length) return <p className="note">Здесь пока пусто.</p>
  return (
    <ol className="panel glass rows">
      {tracks.map((t, i) => (
        <li key={keyOf(t)} onContextMenu={(e) => { e.preventDefault(); openMenu(t, e.clientX, e.clientY) }}>
          <button className="qrow" onClick={() => void playAt(tracks, i)}>
            <Cover src={t.album_cover_url} size={120} />
            <span><b>{t.name}</b><small>{t.artist_name}</small></span>
            <em>{fmt(t.duration_seconds)}</em>
          </button>
          {onRemove && <button className="clear" aria-label="Убрать" onClick={() => onRemove(keyOf(t))}>×</button>}
        </li>
      ))}
    </ol>
  )
}

export default function Library() {
  const { likes, playlists, addPlaylist, removePlaylist, addToPlaylist, removeFromPlaylist } = useLibrary()
  const cur = usePlayer((s) => s.queue[s.index])
  const playAt = usePlayer((s) => s.playAt)
  const [openId, setOpenId] = useState<string | null>(null)
  const [name, setName] = useState('')

  const lists: Playlist[] = [{ id: 'liked', name: 'Любимые', tracks: likes }, ...playlists]
  const open = lists.find((p) => p.id === openId)

  if (open) {
    const custom = open.id !== 'liked'
    return (
      <>
        <button className="chip glass back" onClick={() => setOpenId(null)}>← Библиотека</button>
        <h1 className="title">{open.name}</h1>
        <p className="note">Треков: {open.tracks.length}</p>
        <div className="actions">
          <button className="pill" disabled={!open.tracks.length} onClick={() => void playAt(open.tracks, 0)}>Слушать</button>
          {custom && <button className="pill glass" disabled={!cur} onClick={() => cur && addToPlaylist(open.id, cur)}>Добавить текущий трек</button>}
          {custom && <button className="pill ghost" onClick={() => { removePlaylist(open.id); setOpenId(null) }}>Удалить плейлист</button>}
        </div>
        <Rows tracks={open.tracks} onRemove={custom ? (k) => removeFromPlaylist(open.id, k) : undefined} />
      </>
    )
  }

  return (
    <>
      <h1 className="title">Библиотека</h1>
      <div className="tiles">
        {lists.map((p, i) => (
          <button key={p.id} className="tile" style={{ '--h': i * 47 } as CSSProperties} onClick={() => setOpenId(p.id)}>
            <b>{p.name}</b><small>Треков: {p.tracks.length}</small>
          </button>
        ))}
        <form className="tile glass new" onSubmit={(e) => { e.preventDefault(); addPlaylist(name); setName('') }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Новый плейлист" aria-label="Название плейлиста" />
          <button className="pill" disabled={!name.trim()}>Создать</button>
        </form>
      </div>
    </>
  )
}
