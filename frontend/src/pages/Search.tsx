import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Link, useSearchParams } from 'react-router-dom'
import { useCard } from '../store/card'
import { useTrackSearch } from '../api/tracks'
import { usePlayer } from '../store/player'
import { useLibrary } from '../store/library'
import { fmt } from '../lib/time'
import { artistPath, albumPath } from '../lib/artist'
import Like from '../components/Like'
import Cover from '../components/Cover'

export default function Search() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [input, setInput] = useState(query)
  const field = useRef<HTMLInputElement>(null)
  const submit = (value: string) => setParams(value.trim() ? { q: value.trim() } : {}, { replace: true })
  const openMenu = useCard((s) => s.openMenu)
  useEffect(() => { setInput(query) }, [query])
  const { data, isFetching, error } = useTrackSearch(query)
  const { cur, loading, playAt } = usePlayer(useShallow((s) => ({ cur: s.queue[s.index], loading: s.loading, playAt: s.playAt })))
  const { recent, pushRecent, clearRecent } = useLibrary(useShallow((s) => ({ recent: s.recent, pushRecent: s.pushRecent, clearRecent: s.clearRecent })))

  // Живой поиск: запрос уходит, когда пользователь на пол секунды перестал печатать
  useEffect(() => {
    if (input.trim() === query) return
    const t = setTimeout(() => setParams(input.trim() ? { q: input.trim() } : {}, { replace: true }), 450)
    return () => clearTimeout(t)
  }, [input, query, setParams])
  useEffect(() => { if (data && query) pushRecent(query) }, [data, query, pushRecent])

  const failed = data ? Object.entries(data.errors) : []
  const tracks = data?.results ?? []
  const artists = new Map<string, string>()
  const albums = new Map<string, string>()
  for (const track of tracks) {
    const path = artistPath(track)
    if (path.startsWith('/artist/')) artists.set(path, track.artist_name)
    const album = albumPath(track)
    if (album && track.album_name) albums.set(album, `${track.album_name} · ${track.artist_name}`)
  }
  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submit(input) }}>
        <label htmlFor="q" className="hero">Что поставить?</label>
        <div className="searchbox">
          <input id="q" ref={field} className="search glass" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="Артист или название" autoComplete="off" enterKeyHint="search" />
          {input && <button type="button" className="clear" aria-label="Очистить" onClick={() => { setInput(''); submit(''); field.current?.focus() }}>×</button>}
        </div>
      </form>

      {!query && recent.length > 0 && (
        <div className="recent">
          {recent.map((r) => <button key={r} className="chip glass" onClick={() => setInput(r)}>{r}</button>)}
          <button className="chip ghost" onClick={clearRecent}>Очистить</button>
        </div>
      )}
      {error && <p className="note">Поиск не ответил: {error.message}</p>}
      {failed.map(([name, why]) => <p className="note" key={name}>Источник {name} не ответил ({why}). Показано то, что нашлось.</p>)}
      {data && data.results.length === 0 && !failed.length && <p className="note">Ничего не нашлось. Попробуйте другое слово.</p>}

      {query.length === 1 && <p className="note">Введите хотя бы два символа.</p>}
      {([{ entries: artists, label: 'Исполнители' }, { entries: albums, label: 'Альбомы' }]).map(({ entries, label }) => {
        if (!entries.size) return null
        return <section key={label}><h2 className="sub">{label}</h2><div className="recent">{Array.from(entries, ([to, name]) => <Link className="chip glass" to={to} key={to}>{name}</Link>)}</div></section>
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
