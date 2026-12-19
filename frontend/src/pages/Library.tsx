import { useState } from 'react'
import { useLibrary, keyOf, type Playlist } from '../store/library'
import { usePlayer } from '../store/player'
import { fmt } from '../lib/time'
import type { TrackMetadata } from '../api/types'
import { useCard } from '../store/card'
import { Link, useSearchParams } from 'react-router-dom'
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
  const [params, setParams] = useSearchParams()
  const openId = params.get('playlist')
  const setOpenId = (id: string | null) => setParams(id ? { playlist: id } : {})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')

  const lists: Playlist[] = [{ id: 'liked', name: 'Любимые', tracks: likes }, ...playlists]
  const open = lists.find((p) => p.id === openId)

  if (open) {
    const custom = open.id !== 'liked'
    return (
      <>
        <button className="chip glass back" onClick={() => { setOpenId(null); setConfirmDelete(false) }}>← Библиотека</button>
        <header className="me detail-hero glass"><span className="playlist-art"><Cover src={open.tracks[0]?.album_cover_url} /></span><div><small className="page-kicker">Плейлист</small><h1 className="title static">{open.name}</h1><p className="note">Треков: {open.tracks.length}</p></div></header>
        <div className="actions">
          <button className="pill" disabled={!open.tracks.length} onClick={() => void playAt(open.tracks, 0)}>Слушать</button>
          {custom && <button className="pill glass" disabled={!cur} onClick={() => cur && addToPlaylist(open.id, cur)}>Добавить текущий трек</button>}
          {custom && <button className="pill ghost" onClick={() => { if (!confirmDelete) { setConfirmDelete(true); return } removePlaylist(open.id); setOpenId(null); setConfirmDelete(false) }}>{confirmDelete ? 'Подтвердить удаление' : 'Удалить плейлист'}</button>}
        </div>
        {open.tracks.length ? <Rows tracks={open.tracks} onRemove={custom ? (k) => removeFromPlaylist(open.id, k) : undefined} /> : (
          <section className="playlist-empty glass"><h2 className="sub">Здесь пока нет треков</h2>
            <p className="note">{custom ? 'Откройте меню трека и выберите «В плейлист».' : 'Нажмите на сердечко рядом с треком, чтобы добавить его сюда.'}</p>
            <Link className="chip glass app-link" to="/search">Найти треки</Link>
          </section>
        )}
      </>
    )
  }

  return (
    <>
      <h1 className="title">Библиотека</h1>
      <p className="note">Любимые треки и ваши подборки.</p>
      <div className="playlist-grid">
        {lists.map((p) => {
          const favorite = p.id === 'liked'
          const artwork = p.tracks.find((track) => track.album_cover_url)?.album_cover_url
          return <button key={p.id} className="playlist-card glass" onClick={() => setOpenId(p.id)}>
            <span className="playlist-card-art" data-favorite={favorite} aria-hidden="true">
              {artwork ? <Cover src={artwork} /> : <span>{favorite ? '♥' : '♫'}</span>}
            </span>
            <span className="playlist-card-info">
              <strong>{p.name}</strong><small>{p.tracks.length ? `Треков: ${p.tracks.length}` : 'Пока нет треков'}</small>
            </span>
          </button>
        })}
        {creating ? (
          <form className="playlist-card playlist-create glass" onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            setOpenId(addPlaylist(name))
            setName('')
            setCreating(false)
          }}>
            <strong>Новый плейлист</strong>
            <label htmlFor="playlist-name">Название</label>
            <input id="playlist-name" ref={(el) => { el?.focus() }} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Например, В дорогу" />
            <div className="playlist-create-actions">
              <button className="pill" disabled={!name.trim()}>Создать</button>
              <button type="button" className="chip ghost" onClick={() => { setCreating(false); setName('') }}>Отмена</button>
            </div>
          </form>
        ) : (
          <button type="button" className="playlist-card glass" onClick={() => setCreating(true)}>
            <span className="playlist-card-art playlist-card-add" aria-hidden="true">+</span>
            <span className="playlist-card-info"><strong>Новый плейлист</strong><small>Соберите свою подборку</small></span>
          </button>
        )}
      </div>
    </>
  )
}
