import { Link, useLocation, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getAlbum } from '../api/tracks'
import { usePlayer } from '../store/player'
import { artistRoute } from '../lib/artist'
import { fmt } from '../lib/time'
import TrackRows from '../components/TrackRows'

export default function Album() {
  const { searchQuery, searchSource } = useLocation().state ?? {}
  const searchParams = new URLSearchParams()
  if (typeof searchQuery === 'string' && searchQuery) searchParams.set('q', searchQuery)
  if (typeof searchSource === 'string' && searchSource) searchParams.set('source', searchSource)
  const searchTo = searchParams.size ? `/search?${searchParams}` : '/search'
  const { source = '', id = '' } = useParams()
  const playAt = usePlayer((s) => s.playAt)
  const { data: tracks, isLoading, error, refetch } = useQuery({
    queryKey: ['album', source, id], queryFn: () => getAlbum(source, id), staleTime: 10 * 60_000, retry: false,
  })

  if (isLoading) return <p className="note">Загружаю альбом…</p>
  if (error || !tracks) {
    return <><p className="note">{error?.message ?? 'Альбом не найден'}</p><button className="chip glass" onClick={() => void refetch()}>Повторить</button> <Link className="chip glass back search-back" to={searchTo}>← К поиску</Link></>
  }
  const first = tracks[0]
  return (
    <>
      <div className="me">
        {first?.album_cover_url ? <img className="avatar-img square" src={first.album_cover_url} alt="" /> : <div className="avatar blob" data-playing="true" aria-hidden>♪</div>}
        <div>
          <h1 className="title static">{first?.album_name ?? 'Альбом'}</h1>
          {first && <p className="note"><Link className="artist-link" to={artistRoute(first)} state={{ searchQuery, searchSource }}>{first.artist_name}</Link> · Треков: {tracks.length} · {fmt(tracks.reduce((sum, t) => sum + t.duration_seconds, 0))}</p>}
        </div>
      </div>
      <div className="actions">
        <button className="pill" disabled={!tracks.length} onClick={() => void playAt(tracks, 0)}>Слушать</button>
      </div>
      <TrackRows tracks={tracks} />
    </>
  )
}
