import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { TrackMetadata, TrackRead } from './types'

export type SearchResponse = { results: TrackMetadata[]; errors: Record<string, string> }

export const searchTracks = (query: string, source: string | readonly string[] = '', signal?: AbortSignal) => {
  const params = new URLSearchParams({ query, limit: '40' })
  for (const name of [...new Set(typeof source === 'string' ? (source ? [source] : []) : source)].sort()) params.append('sources', name)
  return api<SearchResponse>(`/tracks/search?${params}`, { signal })
}

export function useSearchSources() {
  return useQuery({
    queryKey: ['tracks', 'sources'],
    queryFn: ({ signal }) => api<string[]>('/tracks/sources', { signal }),
    staleTime: 5 * 60_000,
    retry: false,
  })
}
export const importTrack = (meta: TrackMetadata, retry = false) =>
  api<TrackRead>(retry ? '/tracks/import?retry=true' : '/tracks/import', { method: 'POST', body: JSON.stringify(meta), signal: AbortSignal.timeout(15_000) })
export const getTrack = (id: number, signal?: AbortSignal) => api<TrackRead>(`/tracks/${id}`, { signal })

export function useTrackSearch(query: string, source: string | readonly string[], active = true) {
  const names = [...new Set(typeof source === 'string' ? (source ? [source] : []) : source)].sort()
  return useQuery({
    queryKey: ['tracks', 'search', query, names],
    queryFn: ({ signal }) => searchTracks(query, names, signal),
    enabled: active && query.length >= 2,
    retry: false,
    staleTime: 5 * 60_000,
  })
}

const status = (t: TrackRead) => String(t.status).toLowerCase()

// Импортирует трек и ждёт, пока воркер его скачает (pending -> ready | failed)
const preparations = new Map<string, Promise<number>>()

export function importAndWait(meta: TrackMetadata, retry = false): Promise<number> {
  const key = `${meta.source}:${meta.external_id}`
  const existing = preparations.get(key)
  if (existing) return existing
  const preparation = importTrack(meta, retry).then(waitForAudio).finally(() => preparations.delete(key))
  preparations.set(key, preparation)
  return preparation
}

type Preparation = TrackRead & { preparation?: string | null; retryable?: boolean; error?: string | null }
export class TrackPreparationError extends Error {
  readonly retryable: boolean
  constructor(message: string, retryable = true) { super(message); this.retryable = retryable }
}

export const repairAudio = (id: number) => api<TrackRead>(`/tracks/${id}/repair`, {
  method: 'POST', signal: AbortSignal.timeout(12_000),
}).then(waitForAudio)

async function waitForAudio(initial: TrackRead): Promise<number> {
  let track: Preparation = initial
  const deadline = AbortSignal.timeout(75_000)
  for (let i = 0; !deadline.aborted && status(track) === 'pending'; i++) {
    if (track.preparation === 'stale') throw new TrackPreparationError('Обработка трека прервалась. Нажмите «Повторить».')
    await new Promise((r) => setTimeout(r, i < 12 ? 300 : 900))
    try { track = await getTrack(track.id, deadline) }
    catch (error) { if (deadline.aborted) break; throw error }
  }
  if (status(track) === 'failed') {
    throw new TrackPreparationError(track.error || 'Этот трек недоступен для загрузки.', track.retryable !== false)
  }
  if (status(track) !== 'ready') throw new TrackPreparationError('Трек ещё не готов. Нажмите «Повторить», чтобы проверить подготовку.')
  return track.id
}

export type ArtistPage = {
  profile: { id: string; name?: string | null; description?: string | null; subscribers?: number | string | null; artwork?: string | null; albums_count?: number | null }
  tracks: TrackMetadata[]
  albums: { id: string; title?: string | null; year?: string | null; type?: string | null; artwork?: string | null }[]
}
export const getArtist = (source: string, id: string, signal?: AbortSignal) => api<ArtistPage>(`/tracks/artist/${source}/${encodeURIComponent(id)}`, { signal })
export const getAlbum = (source: string, id: string, signal?: AbortSignal) => api<TrackMetadata[]>(`/tracks/album/${source}/${encodeURIComponent(id)}`, { signal })
