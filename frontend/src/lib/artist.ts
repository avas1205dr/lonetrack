import type { TrackMetadata } from '../api/types'
import { getArtist, searchTracks, type ArtistPage } from '../api/tracks'
import { ApiError } from '../api/client'
import { artistKeys, hasArtistOverlap, sameCredits, titleKey } from './musicMatch'

// Страницы артистов есть у источников, которые умеют их отдавать; для остальных ведём в поиск по имени
export const albumPath = (t: TrackMetadata) => t.album_external_id && WITH_PAGE.has(t.source)
  ? `/album/${t.source}/${encodeURIComponent(t.album_external_id)}` : null

const WITH_PAGE = new Set(['youtube', 'deezer'])
const validArtist = (source: string, id?: string | null): id is string => !!id &&
  (source === 'youtube' ? /^UC[A-Za-z0-9_-]{22}$/.test(id) : source === 'deezer' && /^[1-9]\\d{0,14}$/.test(id))

export const artistRoute = (track: TrackMetadata) => `/artist/lookup?${new URLSearchParams({
  name: track.artist_name.slice(0, 160), title: track.name.slice(0, 160), source: track.source,
  ...(track.artist_external_id ? { id: track.artist_external_id.slice(0, 100) } : {}),
})}`

type Lookup = { name: string; title: string; source: string; id: string }
export async function resolveArtist(input: Lookup, signal: AbortSignal): Promise<{ source: string; page: ArtistPage } | null> {
  const expected = artistKeys(input.name)
  if (!expected.size) return null
  const matching = (value: string) => hasArtistOverlap(expected, artistKeys(value))
  const tried = new Set<string>()
  let failure: unknown
  const load = async (source: string, id: string) => {
    const key = `${source}:${id}`
    if (tried.has(key)) return null
    tried.add(key)
    try {
      const page = await getArtist(source, id, AbortSignal.any([signal, AbortSignal.timeout(6000)]))
      if ((page.profile?.name && matching(page.profile.name)) ||
        (!page.profile?.name && page.tracks?.some((track) => track.artist_external_id === id && matching(track.artist_name)))) return { source, page }
    } catch (error) {
      if (signal.aborted) throw error
      if (!(error instanceof ApiError && (error.status === 400 || error.status === 404))) failure = error
    }
    return null
  }
  if (validArtist(input.source, input.id)) {
    const direct = await load(input.source, input.id)
    if (direct) return direct
  }
  const response = await searchTracks(input.name.trim().slice(0, 160), '', AbortSignal.any([signal, AbortSignal.timeout(10_000)]))
  const matches = response.results.filter((track) => matching(track.artist_name)).sort((a, b) => {
    const score = (track: TrackMetadata) => Number(sameCredits(expected, artistKeys(track.artist_name))) * 4 +
      Number(!!input.title && titleKey(input.title) === titleKey(track.name)) * 3 + Number(track.source === input.source)
    return score(b) - score(a)
  })
  for (const track of matches) {
    if (tried.size >= 3) break
    if (!validArtist(track.source, track.artist_external_id)) continue
    const candidate = await load(track.source, track.artist_external_id)
    if (candidate) return candidate
  }
  if (matches.length) return {
    source: '',
    page: { profile: { id: '', name: input.name, artwork: matches[0].album_cover_url }, tracks: matches, albums: [] },
  }
  if (failure || Object.keys(response.errors ?? {}).length) throw new Error('Не удалось проверить профиль исполнителя. Попробуйте ещё раз.')
  return null
}

export const artistPath = (t: TrackMetadata) =>
  validArtist(t.source, t.artist_external_id)
    ? `/artist/${t.source}/${encodeURIComponent(t.artist_external_id)}`
    : `/search?q=${encodeURIComponent(t.artist_name)}`
