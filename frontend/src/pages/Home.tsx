import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useShallow } from 'zustand/react/shallow'
import { makePersonalWave } from '../api/recommendations'
import type { TrackMetadata } from '../api/types'
import Cover from '../components/Cover'
import TrackRows from '../components/TrackRows'
import { albumPath, artistRoute } from '../lib/artist'
import { dailyDiscovery, discoveryBatch } from '../lib/discovery'
import { artistKeys } from '../lib/musicMatch'
import { keyOf, useLibrary } from '../store/library'
import { usePlayer } from '../store/player'
import { isDisliked, useDisliked } from '../store/disliked'

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="home-section"><div className="home-heading"><h2>{title}</h2>{action}</div>{children}</section>
}

function MusicCard({ track, onPlay }: { track: TrackMetadata; onPlay: () => void }) {
  return <button type="button" className="home-tile glass" onClick={onPlay}>
    <span className="home-tile-art"><Cover src={track.album_cover_url} size={350} /><i className="home-playmark" aria-hidden="true">▶</i></span>
    <strong>{track.name}</strong><small>{track.artist_name}</small>
  </button>
}

export default function Home() {
  const { name, history, tastePlays, likes, playlists } = useLibrary(useShallow((s) => ({
    name: s.name, history: s.listenHistory, tastePlays: s.tastePlays, likes: s.likes, playlists: s.playlists,
  })))
  const { current, setOpen, playAt } = usePlayer(useShallow((s) => ({ current: s.queue[s.index], setOpen: s.setOpen, playAt: s.playAt })))
  const blocked = useDisliked((s) => s.entries)
  const [now] = useState(() => new Date())
  const [mixStatus, setMixStatus] = useState('')
  const [mixBusy, setMixBusy] = useState(false)
  const attempt = useRef<AbortController | null>(null)
  useEffect(() => () => attempt.current?.abort(), [])
  const edition = dailyDiscovery(now)
  const discovery = useQuery({ queryKey: ['home-discovery', edition.query], queryFn: () => discoveryBatch(edition.query),
    staleTime: 15 * 60_000, retry: false, refetchOnWindowFocus: false })
  const discoverable = (discovery.data?.tracks ?? []).filter((track) => !isDisliked(track, blocked))
  const suggested = discoverable.slice(0, 4)
  const recent = (history ?? []).map(({ track }) => track).slice(0, 5)
  const favourites = likes.slice(0, 5)
  const featured = current ?? likes.at(-1) ?? tastePlays?.find(({ count }) => count >= 2)?.track ?? suggested[0]
  const startMix = async () => {
    if (attempt.current && !attempt.current.signal.aborted) return
    const controller = new AbortController()
    attempt.current = controller
    setMixBusy(true)
    setMixStatus('')
    try {
      const mix = await makePersonalWave((history ?? []).map(({ track }) => track), likes, tastePlays ?? [],
        (track) => !isDisliked(track, useDisliked.getState().entries), controller.signal)
      if (controller.signal.aborted) return
      if (!mix.tracks.length) { setMixStatus(mix.failed ? 'Каталог сейчас недоступен. Попробуйте чуть позже.' : 'Пока нет новых доступных треков для волны.'); return }
      setMixStatus(mix.rankUnavailable ? 'Локальное ранжирование недоступно. Включаю треки из каталога.' : mix.personalized ? 'Подборка по любимым авторам, жанрам и повторным прослушиваниям.' : 'Начинаю с открытий: пока мало подходящих треков по вашему вкусу.')
      void playAt(mix.tracks, 0)
    } catch { if (!controller.signal.aborted) setMixStatus('Не удалось собрать волну. Попробуйте ещё раз.') }
    finally { if (attempt.current === controller) { attempt.current = null; if (!controller.signal.aborted) setMixBusy(false) } }
  }
  const hour = now.getHours()
  const hello = hour < 6 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер'
  const personalized = name.trim() && name.trim() !== 'Слушатель'
  const ranking = (history ?? []).filter(({ count }) => count >= 2).sort((a, b) => b.count - a.count).slice(0, 4)
  const albums = new Map<string, TrackMetadata>()
  for (const track of [...recent, ...favourites, ...discoverable]) {
    const path = albumPath(track)
    if (path && track.album_name && !albums.has(path)) albums.set(path, track)
    if (albums.size >= 6) break
  }
  const artists = new Map<string, TrackMetadata>()
  for (const track of suggested) {
    const key = [...artistKeys(track.artist_name)].sort().join(',')
    if (key && !artists.has(key)) artists.set(key, track)
  }
  const listPreview = playlists.slice(0, 5)
  return <>
    <header className="home-hero glass">
      <div className="home-intro">
        <p className="home-kicker">LONETRACK · ГЛАВНАЯ</p>
        <h1>{hello}{personalized && <span>{`, ${name.trim()}`}</span>}</h1>
        <p>{likes.length || tastePlays?.some(({ count }) => count >= 2) ? 'Своя подборка по любимым авторам, жанрам и трекам, к которым вы возвращаетесь.' : 'Начнём с открытий. Подборка станет ближе к вашему вкусу, когда появятся прослушивания.'}</p>
        <div className="home-hero-actions">
          <button type="button" className="pill home-wave" aria-busy={mixBusy} disabled={mixBusy} onClick={() => void startMix()}>
            <span aria-hidden="true">▶</span> {mixBusy ? 'Собираю волну…' : 'Моя волна'}
          </button>
          {current ? <button type="button" className="pill glass" onClick={() => setOpen(true)}>К плееру</button> : <Link className="pill glass app-link" to="/search">Поиск</Link>}
        </div>
        {mixStatus && <p className="home-mix-status" role="status">{mixStatus}</p>}
      </div>
      <div className="home-feature" data-mixing={mixBusy} aria-hidden={!featured}>
        {featured?.album_cover_url ? <Cover src={featured.album_cover_url} size={480} /> : <svg viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="77"/><circle cx="90" cy="90" r="65"/><circle cx="90" cy="90" r="52"/><circle cx="90" cy="90" r="39"/><circle cx="90" cy="90" r="17"/><circle cx="90" cy="90" r="4"/></svg>}
        {featured && <span><strong>{featured.name}</strong><small>{featured.artist_name}</small></span>}
      </div>
    </header>

    <Section title="Открытия" action={<Link className="chip glass app-link" to={`/search?q=${encodeURIComponent(edition.query)}`}>В поиске</Link>}>
      <p className="home-caption">{edition.title} · {edition.detail}</p>
      {suggested.length ? <div className="home-music-grid">{suggested.map((track, i) => <MusicCard key={keyOf(track)} track={track} onPlay={() => void playAt(suggested, i)} />)}</div> :
        <p className="home-empty glass" role="status">{discovery.isFetching ? 'Подбираю музыку из каталога…' : discovery.data?.failed ?
          'Каталог сейчас отвечает не полностью. Попробуйте поиск или послушайте сохранённые треки.' : 'В этой подборке пока нет доступных треков.'}</p>}
    </Section>

    <Section title="Недавно слушали">
      {recent.length ? <TrackRows tracks={recent} /> : <p className="home-empty glass">Здесь появятся треки после первых запусков. <Link className="app-link" to="/search">Перейти к поиску →</Link></p>}
    </Section>

    {albums.size > 0 && <Section title="Релизы из этой подборки">
      <div className="home-rail">{Array.from(albums, ([to, track]) => <Link className="home-tile glass app-link" to={to} key={to}>
        <span className="home-tile-art"><Cover src={track.album_cover_url} size={300} /></span><strong>{track.album_name}</strong><small>{track.artist_name}</small></Link>)}</div>
    </Section>}

    {artists.size >= 2 && <Section title="Артисты из открытий">
      <div className="home-rail home-artists">{Array.from(artists, ([key, track]) => <Link className="home-tile glass app-link" to={artistRoute(track)} key={key}>
        <span className="home-tile-art"><Cover src={track.album_cover_url} size={260} /></span><strong>{track.artist_name}</strong></Link>)}</div>
    </Section>}

    {ranking.length > 0 && <Section title="Чаще включали"><div className="home-ranking glass">
      {ranking.map(({ track, count }, i) => <button key={keyOf(track)} onClick={() => void playAt(ranking.map((item) => item.track), i)}>
        <span aria-hidden="true">{i + 1}</span><b>{track.name}</b><small>{count} запусков</small></button>)}</div></Section>}

    <Section title="Мои плейлисты" action={<Link className="chip glass app-link" to="/library">Библиотека</Link>}>
      {listPreview.length ? <div className="home-rail">
        {listPreview.map((playlist) => <Link key={playlist.id}
          className="home-tile glass app-link" to={`/library?playlist=${encodeURIComponent(playlist.id)}`}>
          <span className="home-tile-art"><Cover src={playlist.tracks.find((track) => track.album_cover_url)?.album_cover_url} size={300} /></span>
          <strong>{playlist.name}</strong><small>{playlist.tracks.length ? `Треков: ${playlist.tracks.length}` : 'Пока пусто'}</small>
        </Link>)}
      </div> : <p className="home-empty glass">Соберите свою подборку. <Link className="app-link" to="/library">Создать плейлист →</Link></p>}
    </Section>
  </>
}
