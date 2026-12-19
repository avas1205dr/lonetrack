import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { usePlayer } from './store/player'
import { useSettings } from './store/settings'
import { accentFrom } from './lib/palette'
import { seek } from './lib/audio'
import Backdrop from './components/Backdrop'
import AudioEngine from './components/AudioEngine'
import PlayerBar from './components/PlayerBar'
import Nav from './components/Nav'
import TrackCard from './components/TrackCard'
import SoundPanel from './components/SoundPanel'
import Search from './pages/Search'
import Home from './pages/Home'
import Library from './pages/Library'
import Profile from './pages/Profile'
import Settings from './pages/Settings'
import Artist from './pages/Artist'
import Album from './pages/Album'

function useGlobalEffects() {
  const cur = usePlayer((s) => s.queue[s.index])
  const { dynamic, accent, motion, glow } = useSettings()
  const cover = cur?.album_cover_url

  // Цвет интерфейса подстраивается под обложку играющего трека (или берётся из настроек)
  useEffect(() => {
    const root = document.documentElement.style
    if (!dynamic) { root.setProperty('--accent', accent); return }
    void accentFrom(cover).then((c) => root.setProperty('--accent', c))
  }, [cover, dynamic, accent])

  useEffect(() => {
    const d = document.documentElement.dataset
    if (motion) delete d.lite; else d.lite = '1'
    if (glow) delete d.glow; else d.glow = 'off'
  }, [motion, glow])

  const sheet = usePlayer((s) => s.open)
  useEffect(() => { document.documentElement.toggleAttribute('data-sheet', sheet) }, [sheet])
  useEffect(() => { document.title = cur ? `${cur.name} · ${cur.artist_name}` : 'Lonetrack' }, [cur])

  // Горячие клавиши
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, button, [role="slider"]') || e.metaKey || e.ctrlKey) return
      const p = usePlayer.getState()
      if (e.code === 'Space') { e.preventDefault(); p.setPlaying(!p.playing) }
      else if (e.key === 'ArrowRight') seek(p.time + 5)
      else if (e.key === 'ArrowLeft') seek(Math.max(0, p.time - 5))
      else if (e.key === 'n') p.next()
      else if (e.key === 'p') p.prev()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

function RootPage() {
  const { search, state } = useLocation()
  const params = new URLSearchParams(search)
  return params.has('q') || params.has('source') ? <Navigate to={`/search${search}`} state={state} replace /> : <Home />
}

export default function App() {
  useGlobalEffects()

  return (
    <>
      <Backdrop />
      <Nav />
      <main className="app">
        <Routes>
          <Route path="/" element={<RootPage />} />
          <Route path="/search" element={<Search />} />
          <Route path="/library" element={<Library />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/artist/lookup" element={<Artist />} />
          <Route path="/artist/:source/:id" element={<Artist />} />
          <Route path="/album/:source/:id" element={<Album />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <AudioEngine />
      <PlayerBar />
      <TrackCard />
      <SoundPanel />
    </>
  )
}
