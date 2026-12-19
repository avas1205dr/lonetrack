import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTrackSearch } from './api/tracks'
import { usePlayer } from './store/player'
import { accentFrom } from './lib/palette'
import { fmt } from './lib/time'
import Dots from './components/Dots'
import AudioEngine from './components/AudioEngine'
import PlayerBar from './components/PlayerBar'
import { Icon, PATH, Stroke } from './components/Icon'

export default function App() {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const { data, isFetching, error } = useTrackSearch(query)
  const { queue, index, playing, loading, playAt, setOpen } = usePlayer()
  const cur = queue[index]
  const cover = cur?.album_cover_url

  // Цвет интерфейса подстраивается под обложку играющего трека
  useEffect(() => {
    void accentFrom(cover).then((c) => document.documentElement.style.setProperty('--accent', c))
  }, [cover])

  const failed = data ? Object.entries(data.errors) : []

  return (
    <>
      <div className="aurora" aria-hidden><i /><i /><i /></div>
      <nav className="rail">
        <button className="icon glass" onClick={() => { setOpen(false); field.current?.focus() }} aria-label="Поиск">
          <Stroke><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></Stroke>
        </button>
        <button className="icon glass" disabled={!cur} onClick={() => setOpen(true)} aria-label="Сейчас играет"><Icon d={PATH.play} /></button>
      </nav>

      <main className="app">
        <Dots src={cover} playing={playing} className="hero-dots" />
        <form onSubmit={(e) => { e.preventDefault(); setQuery(input.trim()) }}>
          <label htmlFor="q" className="hero">Что поставить?</label>
          <input id="q" ref={field} className="search glass" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="Артист или название" autoComplete="off" enterKeyHint="search" />
        </form>

        {isFetching && <p className="note">Ищу…</p>}
        {error && <p className="note">Поиск не ответил: {error.message}</p>}
        {failed.map(([name, why]) => (
          <p className="note" key={name}>Источник {name} не ответил ({why}). Показано то, что нашлось.</p>
        ))}
        {data && data.results.length === 0 && !failed.length && <p className="note">Ничего не нашлось. Попробуйте другое слово.</p>}

        <ul className="grid">
          {data?.results.map((t, i) => {
            const active = cur?.external_id === t.external_id && cur?.source === t.source
            return (
              <li key={`${t.source}:${t.external_id}`} style={{ '--i': i } as CSSProperties}>
                <button className="card" data-active={active} data-loading={active && loading} onClick={() => void playAt(data.results, i)}>
                  <span className="cover">{t.album_cover_url ? <img src={t.album_cover_url} alt="" loading="lazy" /> : <i />}</span>
                  <b>{t.name}</b>
                  <small>{t.artist_name} · {fmt(t.duration_seconds)}</small>
                </button>
              </li>
            )
          })}
        </ul>
      </main>
      <AudioEngine />
      <PlayerBar />
    </>
  )
}
