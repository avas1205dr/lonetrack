import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getArtist } from '../api/tracks'
import { resolveArtist } from '../lib/artist'
import { usePlayer } from '../store/player'
import TrackRows from '../components/TrackRows'
import Cover from '../components/Cover'

const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact' })

export default function Artist() {
  const { searchQuery, searchSource } = useLocation().state ?? {}
  const searchParams = new URLSearchParams()
  if (typeof searchQuery === 'string' && searchQuery) searchParams.set('q', searchQuery)
  if (typeof searchSource === 'string' && searchSource) searchParams.set('source', searchSource)
  const searchTo = searchParams.size ? `/search?${searchParams}` : '/search'
  const { source = '', id = '' } = useParams()
  const [lookup] = useSearchParams()
  const input = { name: lookup.get('name') ?? '', title: lookup.get('title') ?? '', id: lookup.get('id') ?? '', source: lookup.get('source') ?? '' }
  const isLookup = !source
  const playAt = usePlayer((s) => s.playAt)
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: isLookup ? ['artist-lookup', input] : ['artist', source, id],
    queryFn: async ({ signal }) => isLookup ? resolveArtist(input, signal) : { source, page: await getArtist(source, id, signal) },
    staleTime: 10 * 60_000, retry: false,
  })

  if (isLoading) return <p className="note">Загружаю исполнителя…</p>
  if (error || !data) {
    return <><p className="note">{error?.message ?? 'Исполнитель не найден'}</p><button className="chip glass" onClick={() => void refetch()}>Повторить</button> <Link className="chip glass back search-back" to={searchTo}>← К поиску</Link></>
  }
  const { profile: p, tracks, albums } = data.page
  const provider = data.source
  return (
    <>
      <Link to={searchTo} className="chip glass back search-back">← К поиску</Link>
      <header className="me detail-hero glass">
        {p.artwork ? <img className="avatar-img" src={p.artwork} alt="" /> : <div className="avatar blob" data-playing="true" aria-hidden>{(p.name ?? '?')[0]}</div>}
        <div>
          <small className="page-kicker">Исполнитель{provider ? ` · ${provider}` : ''}</small>
          <h1 className="title static">{p.name || tracks[0]?.artist_name || 'Исполнитель'}</h1>
          <p className="note">{p.subscribers ? `${typeof p.subscribers === 'number' ? compact.format(p.subscribers) : p.subscribers} подписчиков` : provider || 'Найденные треки'}</p>
          <div className="actions">
            <button className="pill" disabled={!tracks.length} onClick={() => void playAt(tracks, 0)}>Слушать</button>
          </div>
        </div>
      </header>
      {p.description && <details className="detail-bio glass"><summary>Об исполнителе</summary><p className="bio">{p.description}</p></details>}
      <div className="section-head"><h2 className="sub">Популярное</h2><span>{tracks.length}</span></div>
      <TrackRows tracks={tracks} />
      {albums.length > 0 && (
        <>
          <h2 className="sub">Альбомы и синглы</h2>
          <ul className="grid">
            {albums.map((a) => (
              <li key={a.id}>
                <Link className="card" to={`/album/${provider}/${encodeURIComponent(a.id)}`} state={{ searchQuery, searchSource }}>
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
