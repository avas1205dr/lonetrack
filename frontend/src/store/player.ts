import { create } from 'zustand'
import type { TrackMetadata } from '../api/types'
import { importAndWait, importTrack } from '../api/tracks'
import { keyOf, useLibrary } from './library'

type PlayerState = {
  queue: TrackMetadata[]
  index: number
  trackId: number | null // id трека в нашей БД, по нему строится URL стрима
  playing: boolean
  loading: boolean
  error: string | null
  open: boolean // развёрнут ли экран «Сейчас играет»
  time: number
  volume: number
  playAt: (queue: TrackMetadata[], index: number) => Promise<void>
  enqueue: (t: TrackMetadata, next: boolean) => void
  next: () => void
  prev: () => void
  setPlaying: (v: boolean) => void
  setOpen: (v: boolean) => void
  setVolume: (v: number) => void
}

let token = 0 // защита от гонки: считается только последний клик

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [], index: -1, trackId: null, playing: false, loading: false, error: null, open: false, time: 0, volume: 0.85,
  playAt: async (queue, index) => {
    const mine = ++token
    set({ queue, index, loading: true, error: null, playing: false, time: 0 })
    try {
      const id = await importAndWait(queue[index])
      if (mine !== token) return
      set({ trackId: id, playing: true, loading: false })
      useLibrary.getState().countPlay(queue[index].duration_seconds)
      // Заранее просим бэкенд скачать следующий трек, чтобы переключение было мгновенным
      const nxt = queue[index + 1]
      if (nxt) void importTrack(nxt).catch(() => undefined)
    } catch (e) {
      if (mine === token) set({ loading: false, error: (e as Error).message })
    }
  },
  // Добавить в очередь: следующим или в конец (дубликаты убираются)
  enqueue: (t, next) => {
    const { queue, index, playAt } = get()
    if (!queue.length) { void playAt([t], 0); return }
    const cur = queue[index]
    if (cur && keyOf(cur) === keyOf(t)) return
    const rest = queue.filter((x) => x === cur || keyOf(x) !== keyOf(t))
    const at = rest.indexOf(cur)
    rest.splice(next ? at + 1 : rest.length, 0, t)
    set({ queue: rest, index: at })
  },
  next: () => {
    const { queue, index, playAt } = get()
    if (index + 1 < queue.length) void playAt(queue, index + 1)
    else set({ playing: false })
  },
  prev: () => {
    const { queue, index, time, playAt } = get()
    if (time > 3 || index === 0) set({ time: 0 })
    else void playAt(queue, index - 1)
  },
  setPlaying: (playing) => set({ playing }),
  setOpen: (open) => set({ open }),
  setVolume: (volume) => set({ volume }),
}))
