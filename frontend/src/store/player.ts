import { create } from 'zustand'
import type { TrackMetadata } from '../api/types'
import { importAndWait, importTrack, repairAudio, TrackPreparationError } from '../api/tracks'
import { ApiError } from '../api/client'
import { makeContinuation } from '../lib/related'
import { keyOf, useLibrary } from './library'
import { isDisliked, sameInterestTrack, useDisliked } from './disliked'

type PlayerState = {
  queue: TrackMetadata[]
  queueIds: number[]
  playbackSerial: number
  streamRevision: number
  resumeAt: number
  retryable: boolean
  mediaFault: (serial: number, revision: number, position: number) => void
  retryPlayback: () => void
  index: number
  trackId: number | null
  playing: boolean
  loading: boolean
  error: string | null
  open: boolean
  time: number
  volume: number
  waveNotice: string | null
  interestNotice: TrackMetadata | null
  dismissTrack: (track: TrackMetadata) => void
  restoreTrack: (track: TrackMetadata) => void
  playAt: (queue: TrackMetadata[], index: number) => Promise<void>
  enqueue: (t: TrackMetadata, next: boolean) => void
  waveFor: (track: TrackMetadata) => Promise<void>
  prefetchWave: () => void
  finish: () => Promise<void>
  next: () => void
  prev: () => void
  setPlaying: (v: boolean) => void
  setOpen: (v: boolean) => void
  setVolume: (v: number) => void
}

type Prefetch = {
  queue: TrackMetadata[]
  version: number
  promise: ReturnType<typeof makeContinuation>
}

export const usePlayer = create<PlayerState>((set, get) => {
  let loadToken = 0
  let recoveredSerial = -1
  let rowSequence = 0
  let recent: TrackMetadata[] = []
  const rowId = () => ++rowSequence
  let queueVersion = 0
  let automatic: Prefetch | null = null
  let finishing: Prefetch | null = null
  let growing: Prefetch | null = null
  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  let manual: number | null = null
  let manualEnd: { version: number; load: number } | null = null
  let superseded: TrackMetadata[] = []
  let generated = new WeakSet<TrackMetadata>()
  let interestTimer: ReturnType<typeof setTimeout> | undefined
  let undo: { changed: TrackMetadata[]; removed: { track: TrackMetadata; index: number; id: number }[] } | null = null
  const permitted = (track: TrackMetadata) => !isDisliked(track, useDisliked.getState().entries)
  let skipTimes: number[] = []
  let noticeTimer: ReturnType<typeof setTimeout> | undefined

  const notice = (message: string | null, temporary = false) => {
    clearTimeout(noticeTimer)
    set({ waveNotice: message })
    if (temporary) noticeTimer = setTimeout(() => set({ waveNotice: null }), 6500)
  }

  const queueChanged = () => {
    queueVersion += 1
    automatic = null
    finishing = null
    growing = null
    clearTimeout(scrollTimer)
    scrollTimer = undefined
    manual = null
    manualEnd = null
    skipTimes = []
    notice(null)
  }

  const prepare = (): Prefetch | null => {
    const { queue, index } = get()
    const seed = queue.at(-1)
    if (!seed || index < 0 || !queue[index] || manual !== null) return null
    if (automatic?.queue === queue && automatic.version === queueVersion) return automatic
    automatic = { queue, version: queueVersion, promise: makeContinuation(seed, [...recent, ...queue.slice(0, index)], [...queue, ...recent, ...superseded], permitted) }
    return automatic
  }

  const extendAhead = async () => {
    const { queue, index } = get()
    if (!queue[index] || queue.slice(index + 1).filter((track) => generated.has(track)).length >= 5) return
    const request = prepare()
    if (!request || request === growing || request === finishing) return
    growing = request
    const result = await request.promise
    if (growing !== request) return
    growing = null
    if (finishing === request || request.version !== queueVersion || get().queue !== request.queue || !result.tracks.length) return
    const appended = result.tracks.filter(permitted).slice(0, 8)
    if (!appended.length) return
    appended.forEach((track) => generated.add(track))
    automatic = null
    set({ queue: [...request.queue, ...appended], queueIds: [...get().queueIds, ...appended.map(rowId)] })
    if (result.broad) notice('В конец очереди добавлены треки из «Открытий».', true)
  }

  const retryCurrent = async (position: number, useRepair: boolean) => {
    const { queue, index, trackId, playbackSerial, loading } = get()
    const track = queue[index]
    if (!track || loading) return
    const mine = ++loadToken
    set({ loading: true, playing: false, error: null, retryable: true })
    try {
      const updatedId = useRepair && trackId ? await repairAudio(trackId) : await importAndWait(track, true)
      if (mine !== loadToken || get().playbackSerial !== playbackSerial || get().queue[get().index] !== track) return
      const resumeAt = Number.isFinite(position) && position > 0 ? position : 0
      set({ trackId: updatedId, resumeAt, time: resumeAt, streamRevision: get().streamRevision + 1, loading: false, playing: true })
      if (!trackId) useLibrary.getState().countPlay(track)
    } catch (error) {
      if (mine !== loadToken) return
      const retryable = error instanceof TrackPreparationError ? error.retryable : !(error instanceof ApiError && error.status === 409)
      set({ loading: false, error: error instanceof Error ? error.message : 'Не удалось подготовить аудио.', retryable })
    }
  }

  return {
    queue: [], queueIds: [], playbackSerial: 0, streamRevision: 0, resumeAt: 0, retryable: true, index: -1, trackId: null, playing: false, loading: false, error: null, open: false, time: 0, volume: 0.85, waveNotice: null, interestNotice: null,
    playAt: async (queue, index) => {
      const current = queue[index]
      if (!current) return
      const replacing = queue !== get().queue
      const keys = replacing ? queue.map(rowId) : get().queueIds
      if (replacing) { queueChanged(); superseded = []; recent = []; generated = new WeakSet() }
      const trim = Math.max(0, index - 10)
      if (trim) {
        recent = [...recent, ...queue.slice(0, trim)].slice(-100)
        queue = queue.slice(trim)
        index -= trim
        // Warm results can survive a front trim because the set of blocked recordings is retained.
        if (automatic && automatic.queue === get().queue && automatic.version === queueVersion) automatic.queue = queue
      }
      const mine = ++loadToken
      set({ queue, queueIds: trim ? keys.slice(trim) : keys, playbackSerial: get().playbackSerial + 1, index, trackId: null, streamRevision: 0, resumeAt: 0, retryable: true, loading: true, error: null, playing: false, time: 0 })
      try {
        const id = await importAndWait(current)
        if (mine !== loadToken || get().queue[get().index] !== current) return
        set({ trackId: id, playing: true, loading: false })
        useLibrary.getState().countPlay(current)
        const state = get()
        const next = state.queue[state.index + 1]
        if (next) void importTrack(next).catch(() => undefined)
        if (state.queue.length - state.index - 1 <= 3) void extendAhead()
      } catch (error) {
        if (mine === loadToken) set({ loading: false, error: (error as Error).message, retryable: !(error instanceof TrackPreparationError) || error.retryable })
      }
    },
    mediaFault: (serial, revision, position) => {
      const state = get()
      if (state.playbackSerial !== serial || state.streamRevision !== revision || state.loading || !state.trackId) return
      if (recoveredSerial === serial) {
        set({ playing: false, error: 'Аудио не ответило. Нажмите «Повторить».', retryable: true })
        return
      }
      recoveredSerial = serial
      void retryCurrent(position, true)
    },
    retryPlayback: () => {
      const state = get()
      if (!state.retryable) return
      // An explicit retry is a single attempt, not a new loop of automatic retries.
      if (state.trackId !== null) recoveredSerial = state.playbackSerial
      void retryCurrent(state.time, state.trackId !== null)
    },
    enqueue: (track, next) => {
      const { queue, queueIds, index, playAt } = get()
      if (!queue.length) { void playAt([track], 0); return }
      const current = queue[index]
      if (current && keyOf(current) === keyOf(track)) return
      // Only move duplicates in the unplayed tail; preserve the listening history.
      const head = queue.slice(0, index + 1)
      const kept = queue.slice(index + 1).map((entry, offset) => ({ entry, id: queueIds[index + 1 + offset] })).filter(({ entry }) => keyOf(entry) !== keyOf(track))
      const tail = kept.map(({ entry }) => entry)
      const tailIds = kept.map(({ id }) => id)
      generated.delete(track)
      if (next) { tail.unshift(track); tailIds.unshift(rowId()) }
      else { tail.push(track); tailIds.push(rowId()) }
      queueChanged()
      set({ queue: [...head, ...tail], queueIds: [...queueIds.slice(0, index + 1), ...tailIds] })
      if (tail.length <= 3) void extendAhead()
    },
    dismissTrack: (track) => {
      useDisliked.getState().dismiss(track)
      const { queue, queueIds, index } = get()
      const removed: { track: TrackMetadata; index: number; id: number }[] = []
      const updated = queue.filter((entry, at) => {
        if (at <= index || !generated.has(entry) || !sameInterestTrack(entry, track)) return true
        removed.push({ track: entry, index: at, id: queueIds[at] })
        return false
      })
      queueChanged()
      const changed = removed.length ? updated : queue
      undo = { changed, removed }
      clearTimeout(interestTimer)
      const ids = removed.length ? queueIds.filter((id) => !removed.some((item) => item.id === id)) : queueIds
      set({ queue: changed, queueIds: ids, interestNotice: track })
      interestTimer = setTimeout(() => set({ interestNotice: null }), 8000)
    },
    restoreTrack: (track) => {
      useDisliked.getState().restore(track)
      const { queue, queueIds, index, interestNotice } = get()
      const restoration = interestNotice && sameInterestTrack(interestNotice, track) && undo?.changed === queue ? undo.removed : []
      const updated = restoration.length ? [...queue] : queue
      const updatedIds = restoration.length ? [...queueIds] : queueIds
      for (const removed of restoration) {
        const at = Math.max(index + 1, removed.index)
        updated.splice(at, 0, removed.track)
        updatedIds.splice(at, 0, removed.id)
      }
      queueChanged()
      if (interestNotice && sameInterestTrack(interestNotice, track)) {
        clearTimeout(interestTimer)
        undo = null
        set({ queue: updated, queueIds: updatedIds, interestNotice: null })
      } else set({ queue: updated, queueIds: updatedIds })
    },
    waveFor: async (seed) => {
      const snapshot = get().queue
      queueChanged()
      const mine = queueVersion
      manual = mine
      notice('Подбираю волну…')
      try {
        const result = await makeContinuation(seed, [...recent, ...snapshot.slice(0, get().index)], [...snapshot, ...recent, ...superseded], permitted)
        const { tracks } = result
        if (mine !== queueVersion || snapshot !== get().queue) return
        manual = null
        const resume = manualEnd?.version === mine && manualEnd.load === loadToken
        manualEnd = null
        if (!tracks.length) { notice(result.failed ? 'Каталог сейчас отвечает не полностью. Очередь не изменена.' : 'В каталоге пока нет новых треков для этой очереди.', true); return }
        const { index, playAt } = get()
        if (!snapshot[index]) {
          void playAt([seed, ...tracks], 0)
          tracks.forEach((track) => generated.add(track))
        } else {
          superseded = [...superseded, ...snapshot.slice(index + 1)].slice(-240)
          tracks.forEach((track) => generated.add(track))
          const queue = [...snapshot.slice(0, index + 1), ...tracks]
          set({ queue, queueIds: [...get().queueIds.slice(0, index + 1), ...tracks.map(rowId)] })
          if (resume) void playAt(queue, index + 1)
          else void importTrack(tracks[0]).catch(() => undefined)
        }
        notice(result.broad ? `Дополнено из «Открытий»: ${tracks.length}.` : `Волна добавлена: ${tracks.length}.`, true)
      } catch {
        if (mine === queueVersion && snapshot === get().queue) notice('Не удалось подобрать волну. Очередь не изменена.', true)
      } finally {
        if (manual === mine) manual = null
        if (manualEnd?.version === mine) manualEnd = null
      }
    },
    prefetchWave: () => {
      if (scrollTimer !== undefined || growing || finishing || manual !== null) return
      const version = queueVersion
      // One trailing append per scroll window, even while scroll events continue.
      scrollTimer = setTimeout(() => {
        scrollTimer = undefined
        if (version === queueVersion) void extendAhead()
      }, 5000)
    },
    finish: async () => {
      const { queue, index, playAt, loading } = get()
      if (!queue[index] || loading) return
      if (index + 1 < queue.length) { await playAt(queue, index + 1); return }
      const request = prepare()
      if (!request) {
        if (manual !== null) manualEnd = { version: manual, load: loadToken }
        set({ playing: false })
        return
      }
      if (finishing === request) return
      finishing = request
      const mine = loadToken
      set({ playing: false })
      notice('Подбираю продолжение…')
      const stillWaiting = () => finishing === request && mine === loadToken && request.version === queueVersion && get().queue === queue && get().index === index
      const result = await request.promise
      if (!stillWaiting()) return
      finishing = null
      if (!result.tracks.length) {
        notice(result.failed ? 'Источники не ответили. Можно нажать «Следующий» и попробовать ещё раз.' : 'В каталоге пока нет новых треков для этой очереди.', true)
        if (result.failed && automatic === request) {
          setTimeout(() => { if (automatic === request) automatic = null }, 25_000)
        }
        return
      }
      result.tracks.forEach((track) => generated.add(track))
      const extended = [...queue, ...result.tracks]
      automatic = null
      set({ queue: extended, queueIds: [...get().queueIds, ...result.tracks.map(rowId)] })
      notice(result.broad ? 'Продолжаю треками из «Открытий».' : null, result.broad)
      await playAt(extended, index + 1)
    },
    next: () => {
      const { queue, index, playAt } = get()
      const now = Date.now()
      skipTimes = [...skipTimes.filter((at) => now - at <= 8000), now].slice(-3)
      if (index + 1 < queue.length && (skipTimes.length === 3 || queue.length - index - 1 <= 3)) void extendAhead()
      if (index + 1 < queue.length) void playAt(queue, index + 1)
      else void get().finish()
    },
    prev: () => {
      const { queue, index, time, playAt } = get()
      if (time > 3 || index === 0) set({ time: 0 })
      else if (index > 0) void playAt(queue, index - 1)
    },
    setPlaying: (playing) => {
      manualEnd = null
      if (finishing) { finishing = null; notice(null) }
      set({ playing })
    },
    setOpen: (open) => set({ open }),
    setVolume: (volume) => set({ volume }),
  }
})
