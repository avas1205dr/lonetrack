import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { TrackMetadata, TrackRead } from './types'

export type SearchResponse = { results: TrackMetadata[]; errors: Record<string, string> }

export const searchTracks = (query: string, signal?: AbortSignal) =>
  api<SearchResponse>(`/tracks/search?query=${encodeURIComponent(query)}`, { signal })
export const importTrack = (meta: TrackMetadata) =>
  api<TrackRead>('/tracks/import', { method: 'POST', body: JSON.stringify(meta) })
export const getTrack = (id: number) => api<TrackRead>(`/tracks/${id}`)

export function useTrackSearch(query: string) {
  return useQuery({
    queryKey: ['tracks', 'search', query],
    queryFn: ({ signal }) => searchTracks(query, signal),
    enabled: query.length >= 2,
    staleTime: 5 * 60_000,
  })
}

const status = (t: TrackRead) => String(t.status).toLowerCase()

// Импортирует трек и ждёт, пока воркер его скачает (pending -> ready | failed)
export async function importAndWait(meta: TrackMetadata): Promise<number> {
  let track = await importTrack(meta)
  for (let i = 0; i < 240 && status(track) === 'pending'; i++) {
    await new Promise((r) => setTimeout(r, 500))
    track = await getTrack(track.id)
  }
  if (status(track) === 'failed') {
    const why = (track as TrackRead & { error?: string | null }).error // причина с сервера
    throw new Error(why ? `Не удалось загрузить: ${why.slice(0, 160)}` : 'Этот трек недоступен для загрузки.')
  }
  if (status(track) !== 'ready') throw new Error('Трек готовится слишком долго. Попробуйте ещё раз.')
  return track.id
}

export type ArtistPage = {
  profile: { id: string; name?: string | null; description?: string | null; subscribers?: number | string | null; artwork?: string | null; albums_count?: number | null }
  tracks: TrackMetadata[]
  albums: { id: string; title?: string | null; year?: string | null; type?: string | null; artwork?: string | null }[]
}
export const getArtist = (source: string, id: string) => api<ArtistPage>(`/tracks/artist/${source}/${encodeURIComponent(id)}`)
export const getAlbum = (source: string, id: string) => api<TrackMetadata[]>(`/tracks/album/${source}/${encodeURIComponent(id)}`)
