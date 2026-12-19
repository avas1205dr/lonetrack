import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getArtist } from '../api/tracks'
import { usePlayer } from '../store/player'
import TrackRows from '../components/TrackRows'
import Cover from '../components/Cover'

const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact' })

export default function Artist() {
  const { source = '', id = '' } = useParams()
  const playAt = usePlayer((s) => s.playAt)
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['artist', source, id], queryFn: () => getArtist(source, id), staleTime: 10 * 60_000, retry: false,
  })

  if (isLoading) return <p className="note">Загружаю исполнителя…</p>
  if (error || !data) {
    return <><p className="note">{error?.message ?? 'Исполнитель не найден'}</p><button className="chip glass" onClick={() => void refetch()}>Повторить</button> <Link className="chip glass back" to="/">← К поиску</Link></>
  }
  const { profile: p, tracks, albums } = data
  return (
    <>
      <div className="me">
        {p.artwork ? <img className="avatar-img" src={p.artwork} alt="" /> : <div className="avatar blob" data-playing="true" aria-hidden>{(p.name ?? '?')[0]}</div>}
        <div>
          <h1 className="title static">{p.name || tracks[0]?.artist_name || 'Исполнитель'}</h1>
          <p className="note">{p.subscribers ? `${typeof p.subscribers === 'number' ? compact.format(p.subscribers) : p.subscribers} подписчиков` : source}</p>
        </div>
      </div>
      <div className="actions">
        <button className="pill" disabled={!tracks.length} onClick={() => void playAt(tracks, 0)}>Слушать</button>
      </div>
      {p.description && <p className="bio">{p.description}</p>}
      <h2 className="sub">Популярное</h2>
      <TrackRows tracks={tracks} />
      {albums.length > 0 && (
        <>
          <h2 className="sub">Альбомы и синглы</h2>
          <ul className="grid">
            {albums.map((a) => (
              <li key={a.id}>
                <Link className="card" to={`/album/${source}/${encodeURIComponent(a.id)}`}>
                  <span className="cover"><Cover src={a.artwork} /></span>
                  <b>{a.title || 'Альбом'}</b>
                  <small>{[a.year, a.type].filter(Boolean).join(' · ')}</small>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
