import { searchTracks } from '../api/tracks'
import type { TrackMetadata } from '../api/types'
import { artistKeys, musicText, titleKey, uploadedRecording } from './musicMatch'

export const DISCOVERY = [
  { title: 'На мягкой волне', query: 'indie pop', detail: 'Инди-поп' },
  { title: 'Больше движения', query: 'electronic dance', detail: 'Электроника' },
  { title: 'В своём ритме', query: 'alternative hip hop', detail: 'Альтернативный хип-хоп' },
  { title: 'Чуть тише', query: 'ambient downtempo', detail: 'Эмбиент и даунтемпо' },
] as const

export function dailyDiscovery(now = new Date()) {
  const localDay = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000)
  return DISCOVERY[localDay % DISCOVERY.length]
}

const playableSources = new Set(['youtube', 'soundcloud', 'deezer', 'jamendo', 'user_upload'])
export const isPlayable = (track: TrackMetadata) => playableSources.has(track.source) && !!track.external_id?.trim() &&
  !!track.name?.trim() && !!track.artist_name?.trim() && Number.isFinite(track.duration_seconds) && track.duration_seconds > 0
const keys = (track: TrackMetadata) => {
  const uploaded = uploadedRecording(track.name)
  return [
  `id:${track.source}:${track.external_id}`,
  ...(track.isrc?.trim() ? [`isrc:${track.isrc.trim().toUpperCase()}`] : []),
  `name:${[...artistKeys(uploaded?.artist ?? track.artist_name)].sort().join(',')}:${titleKey(uploaded?.title ?? track.name)}`,
  ]
}

export function distinctDiscovery(tracks: TrackMetadata[], held: TrackMetadata[] = [], limit = 12) {
  const seen = new Set(held.flatMap(keys)), byArtist = new Map<string, number>(), result: TrackMetadata[] = []
  for (const track of tracks) {
    if (!isPlayable(track) || track.duration_seconds < 35 || track.duration_seconds > 1200) continue
    const identity = keys(track), artist = musicText(uploadedRecording(track.name)?.artist ?? track.artist_name)
    if (identity.some((key) => seen.has(key)) || (byArtist.get(artist) ?? 0) >= 2 || !artist || !titleKey(track.name)) continue
    identity.forEach((key) => seen.add(key))
    byArtist.set(artist, (byArtist.get(artist) ?? 0) + 1)
    result.push(track)
    if (result.length >= limit) break
  }
  return result
}

type Batch = { tracks: TrackMetadata[]; failed: boolean }
const requests = new Map<string, { expires: number; promise: Promise<Batch> }>()

export function discoveryBatch(query: string) {
  const previous = requests.get(query)
  if (previous && previous.expires > Date.now()) return previous.promise
  if (requests.size >= 32) {
    const evict = [...requests].find(([, item]) => Number.isFinite(item.expires))
    if (evict) requests.delete(evict[0])
    else return Promise.resolve({ tracks: [], failed: true })
  }
  const promise = searchTracks(query, '', AbortSignal.timeout(9000)).then(
    (response) => ({ tracks: distinctDiscovery(response.results, [], 24), failed: Object.keys(response.errors ?? {}).length > 0 }),
    () => ({ tracks: [], failed: true }),
  )
  const item = { expires: Infinity, promise }
  requests.set(query, item)
  void promise.then((result) => { item.expires = Date.now() + (result.tracks.length ? 15 * 60_000 : 60_000) })
  return promise
}
