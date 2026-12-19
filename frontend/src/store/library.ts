import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TrackMetadata } from '../api/types'

export const keyOf = (t: TrackMetadata) => `${t.source}:${t.external_id}`
export type Playlist = { id: string; name: string; tracks: TrackMetadata[] }

type Library = {
  name: string
  likes: TrackMetadata[]
  playlists: Playlist[]
  recent: string[]
  listenHistory: { track: TrackMetadata; count: number }[]
  tastePlays: { track: TrackMetadata; count: number }[]
  plays: number
  seconds: number
  toggleLike: (t: TrackMetadata) => void
  addPlaylist: (name: string, track?: TrackMetadata) => string
  removePlaylist: (id: string) => void
  addToPlaylist: (id: string, t: TrackMetadata) => void
  removeFromPlaylist: (id: string, key: string) => void
  pushRecent: (q: string) => void
  clearRecent: () => void
  setName: (n: string) => void
  countPlay: (track: TrackMetadata) => void
  recordTastePlay: (track: TrackMetadata) => void
}

// Пока всё хранится в браузере (localStorage). Позже можно заменить на запросы к бэкенду, интерфейс не изменится.
export const useLibrary = create<Library>()(persist((set) => ({
  name: 'Слушатель', likes: [], playlists: [], recent: [], listenHistory: [], tastePlays: [], plays: 0, seconds: 0,
  toggleLike: (t) => set((s) => ({
    likes: s.likes.some((x) => keyOf(x) === keyOf(t)) ? s.likes.filter((x) => keyOf(x) !== keyOf(t)) : [t, ...s.likes],
  })),
  addPlaylist: (name, track) => {
    const id = crypto.randomUUID()
    set((s) => ({ playlists: [...s.playlists, { id, name: name.trim() || 'Новый плейлист', tracks: track ? [track] : [] }] }))
    return id
  },
  removePlaylist: (id) => set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) })),
  addToPlaylist: (id, t) => set((s) => ({
    playlists: s.playlists.map((p) => (p.id === id && !p.tracks.some((x) => keyOf(x) === keyOf(t)) ? { ...p, tracks: [...p.tracks, t] } : p)),
  })),
  removeFromPlaylist: (id, key) => set((s) => ({
    playlists: s.playlists.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((x) => keyOf(x) !== key) } : p)),
  })),
  pushRecent: (q) => set((s) => ({ recent: [q, ...s.recent.filter((x) => x !== q)].slice(0, 8) })),
  clearRecent: () => set({ recent: [] }),
  setName: (name) => set({ name }),
  countPlay: (track) => set((s) => {
    const history = s.listenHistory ?? []
    const key = keyOf(track)
    return {
      plays: s.plays + 1,
      seconds: s.seconds + track.duration_seconds,
      listenHistory: [{ track, count: (history.find((item) => keyOf(item.track) === key)?.count ?? 0) + 1 },
        ...history.filter((item) => keyOf(item.track) !== key)].slice(0, 40),
    }
  }),
  recordTastePlay: (track) => set((s) => {
    const history = s.tastePlays ?? []
    const key = keyOf(track)
    const earlier = history.find((item) => keyOf(item.track) === key)
    const count = Math.min(10_000, (earlier?.count ?? 0) + 1)
    const added = [{ track, count }, ...history.filter((item) => keyOf(item.track) !== key)]
    return { tastePlays: added.sort((a, b) => b.count - a.count).slice(0, 100) }
  }),
}), { name: 'lonetrack-library' }))
