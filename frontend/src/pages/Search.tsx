import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Link, useSearchParams } from 'react-router-dom'
import { useCard } from '../store/card'
import { useSearchSources, useTrackSearch } from '../api/tracks'
import { usePlayer } from '../store/player'
import { useLibrary } from '../store/library'
import { fmt } from '../lib/time'
import { artistPath, albumPath } from '../lib/artist'
import Like from '../components/Like'
import Cover from '../components/Cover'

const SOURCE_LABELS: Record<string, string> = {
  soundcloud: 'SoundCloud', youtube: 'YouTube', deezer: 'Deezer', jamendo: 'Jamendo',
}

function SourceIcon({ source }: { source: string }) {
  const logo = source === 'youtube' ? <path fillRule="evenodd" d="M22 7a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h14a3 3 0 0 0 3-3ZM10 8v8l6-4Z" />
    : source === 'soundcloud' ? <path d="M2 14h1v4H2zm2-2h1v6H4zm2-2h1v8H6zm2 1h1v7H8zm2-3a5 5 0 0 1 9 3 3.5 3.5 0 1 1 0 7h-9z" />
    : source === 'deezer' ? <path d="M12 20C8 16 2 13 2 8a5 5 0 0 1 10-1 5 5 0 0 1 10 1c0 5-6 8-10 12Z" />
    : <path d="M4 13h3v7H4zm4-6h3v13H8zm4-3h3v16h-3zm4 5h3v11h-3z" />
  return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">{logo}</svg>
}

export default function Search() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const source = params.get('source') ?? ''
  const available = useSearchSources()
  const enabled = available.data ?? []
  const selected = source ? enabled.filter((key) => source.split(',').includes(key)) : enabled
  const [input, setInput] = useState(query)
  const field = useRef<HTMLInputElement>(null)
  const submit = (value: string, chosen = source) => {
    const next = new URLSearchParams()
    if (value.trim()) next.set('q', value.trim())
    if (chosen) next.set('source', chosen)
    setParams(next, { replace: true })
  }
  const openMenu = useCard((s) => s.openMenu)
  useEffect(() => { setInput(query) }, [query])
  const { data, isFetching, error } = useTrackSearch(query, selected, selected.length > 0)
  const { cur, loading, playAt } = usePlayer(useShallow((s) => ({ cur: s.queue[s.index], loading: s.loading, playAt: s.playAt })))
  const { recent, pushRecent, clearRecent } = useLibrary(useShallow((s) => ({ recent: s.recent, pushRecent: s.pushRecent, clearRecent: s.clearRecent })))

  // Живой поиск: запрос уходит, когда пользователь на пол секунды перестал печатать
  useEffect(() => {
    if (input.trim() === query) return
    const t = setTimeout(() => {
      const next = new URLSearchParams()
      if (input.trim()) next.set('q', input.trim())
      if (source) next.set('source', source)
      setParams(next, { replace: true })
    }, 450)
    return () => clearTimeout(t)
  }, [input, query, source, setParams])
  useEffect(() => { if (data && query) pushRecent(query) }, [data, query, pushRecent])

  const failed = data ? Object.entries(data.errors) : []
  const tracks = data?.results ?? []
  type Entry = { title: string; detail: string; image?: string | null }
  const artists = new Map<string, Entry>()
  const albums = new Map<string, Entry>()
  for (const track of tracks) {
    const path = artistPath(track)
    if (path.startsWith('/artist/')) if (!artists.get(path)?.image) artists.set(path, { title: track.artist_name, detail: track.source, image: track.album_cover_url })
    const album = albumPath(track)
    if (album && track.album_name) if (!albums.get(album)?.image) albums.set(album, { title: track.album_name, detail: track.artist_name, image: track.album_cover_url })
  }
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submit(input) }}>
        <label htmlFor="q" className="hero">Что поставить?</label>
        <div className="search-controls"><div className="searchbox">
          <input id="q" ref={field} className="search glass" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="Артист или название" autoComplete="off" enterKeyHint="search" />
          {input && <button type="button" className="clear" aria-label="Очистить" onClick={() => { setInput(''); submit(''); field.current?.focus() }}>×</button>}
        </div>
          {enabled.length > 0 && <div className="source-picker glass" role="group" aria-label="Источники поиска">
            {enabled.map((key) => {
              const active = selected.includes(key)
              const label = SOURCE_LABELS[key] ?? key
              return <button key={key} type="button" className="source-icon" data-source={key} aria-label={label} title={label} aria-pressed={active} onClick={() => {
                const next = active ? selected.filter((item) => item !== key) : [...selected, key]
                submit(input, next.length === enabled.length ? '' : next.sort().join(',') || '-')
              }}><SourceIcon source={key} /></button>
            })}
          </div>}
        </div>
        {available.isError && <p className="note">Список источников недоступен. <button type="button" className="chip glass" onClick={() => void available.refetch()}>Повторить</button></p>}
      </form>

      {!query && recent.length > 0 && (
        <div className="recent">
          {recent.map((r) => <button key={r} className="chip glass" onClick={() => setInput(r)}>{r}</button>)}
          <button className="chip ghost" onClick={clearRecent}>Очистить</button>
        </div>
      )}
      {available.isSuccess && selected.length === 0 && <p className="note" role="status">Выберите источник для поиска.</p>}
      {error && <p className="note">Поиск не ответил: {error.message}</p>}
      {failed.map(([name, why]) => <p className="note" key={name}>Источник {name} не ответил ({why}). Показано то, что нашлось.</p>)}
      {data && data.results.length === 0 && !failed.length && <p className="note">Ничего не нашлось. Попробуйте другое слово.</p>}

      {query.length === 1 && <p className="note">Введите хотя бы два символа.</p>}
      {([{ entries: artists, label: 'Исполнители' }, { entries: albums, label: 'Альбомы' }]).map(({ entries, label }) => {
        if (!entries.size) return null
        return (
          <section className="catalog-section" key={label} aria-label={label}>
            <div className="section-head"><h2 className="sub">{label}</h2><span>{entries.size}</span></div>
            <ul className="catalog-rail">{Array.from(entries, ([to, entry]) => (
              <li key={to}><Link className="catalog-card glass" to={to} state={{ searchQuery: query, searchSource: source }}>
                <span className="catalog-art" data-artist={to.startsWith('/artist/')}><Cover src={entry.image} size={240} /></span>
                <strong title={entry.title}>{entry.title}</strong><small>{entry.detail}</small>
              </Link></li>
            ))}</ul>
          </section>
        )
      })}
      {tracks.length > 0 && <h2 className="sub">Треки</h2>}
      <ul className="grid">
        {isFetching && !data && Array.from({ length: 8 }, (_, i) => <li key={i} className="skel" style={{ '--i': i } as CSSProperties} />)}
        {data?.results.map((t, i) => {
          const active = cur?.external_id === t.external_id && cur?.source === t.source
          return (
            <li key={`${t.source}:${t.external_id}`} style={{ '--i': i } as CSSProperties}
              onContextMenu={(e) => { e.preventDefault(); openMenu(t, e.clientX, e.clientY) }}>
              <button className="card" data-active={active} data-loading={active && loading} onClick={() => void playAt(data.results, i)}>
                <span className="cover"><Cover src={t.album_cover_url} /></span>
                <b>{t.name}</b>
                <small>{t.artist_name} · {fmt(t.duration_seconds)}</small>
              </button>
              <button className="card-more glass" aria-label="Ещё" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(t, r.left, r.bottom + 6) }}>⋯</button>
              <Like track={t} className="card-like glass" />
            </li>
          )
        })}
      </ul>
    </>
  )
}
