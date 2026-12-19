import type { TrackMetadata } from '../api/types'

// Страницы артистов есть у источников, которые умеют их отдавать; для остальных ведём в поиск по имени
export const albumPath = (t: TrackMetadata) => t.album_external_id && WITH_PAGE.has(t.source)
  ? `/album/${t.source}/${encodeURIComponent(t.album_external_id)}` : null

const WITH_PAGE = new Set(['youtube', 'deezer'])

export const artistPath = (t: TrackMetadata) =>
  t.artist_external_id && WITH_PAGE.has(t.source)
    ? `/artist/${t.source}/${encodeURIComponent(t.artist_external_id)}`
    : `/?q=${encodeURIComponent(t.artist_name)}`
