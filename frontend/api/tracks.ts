import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { TrackMetadata, TrackRead } from './types'

export type SearchResponse = { results: TrackMetadata[]; errors: Record<string, string> }

export const searchTracks = (query: string) =>
  api<SearchResponse>(`/tracks/search?query=${encodeURIComponent(query)}`)
export const importTrack = (meta: TrackMetadata) =>
  api<TrackRead>('/tracks/import', { method: 'POST', body: JSON.stringify(meta) })
export const getTrack = (id: number) => api<TrackRead>(`/tracks/${id}`)

export function useTrackSearch(query: string) {
  return useQuery({
    queryKey: ['tracks', 'search', query],
    queryFn: () => searchTracks(query),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
  })
}

const status = (t: TrackRead) => String(t.status).toLowerCase()

// Импортирует трек и ждёт, пока воркер его скачает (pending -> ready | failed)
export async function importAndWait(meta: TrackMetadata): Promise<number> {
  let track = await importTrack(meta)
  for (let i = 0; i < 120 && status(track) === 'pending'; i++) {
    await new Promise((r) => setTimeout(r, 500))
    track = await getTrack(track.id)
  }
  if (status(track) === 'failed') throw new Error('Этот трек недоступен для загрузки.')
  if (status(track) !== 'ready') throw new Error('Трек готовится слишком долго. Попробуйте ещё раз.')
  return track.id
}
