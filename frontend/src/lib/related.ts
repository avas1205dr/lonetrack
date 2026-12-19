import { getAlbum, getArtist, searchTracks } from '../api/tracks'
import type { TrackMetadata } from '../api/types'
import { dailyDiscovery, discoveryBatch, distinctDiscovery, isPlayable } from './discovery'
import { artistKeys, artistNames, hasArtistOverlap, musicText, titleKey, uploadedRecording } from './musicMatch'

type Catalog = { tracks: TrackMetadata[]; failed: boolean; trusted?: boolean }
type Candidate = { track: TrackMetadata; trusted?: boolean }
const identity = (t: TrackMetadata) => `${t.source}:${t.external_id}`
const isrcKey = (t: TrackMetadata) => t.isrc?.trim().toUpperCase() || ''
const credit = (track: TrackMetadata) => uploadedRecording(track.name)?.artist ?? track.artist_name
const song = (track: TrackMetadata) => titleKey(uploadedRecording(track.name)?.title ?? track.name)
const names = (track: TrackMetadata) => artistKeys(credit(track))
const profileProviders = new Set(['youtube', 'deezer'])
const cache = new Map<string, { expires: number; promise: Promise<Catalog> }>()

function cached(key: string, run: () => Promise<Catalog>) {
  const prior = cache.get(key)
  if (prior && prior.expires > Date.now()) return prior.promise
  if (cache.size >= 24) {
    const evict = [...cache].find(([, value]) => Number.isFinite(value.expires))
    if (evict) cache.delete(evict[0])
    else return Promise.resolve({ tracks: [], failed: true })
  }
  const promise = run().catch(() => ({ tracks: [], failed: true }))
  const entry = { expires: Infinity, promise }
  cache.set(key, entry)
  void promise.then((result) => { entry.expires = Date.now() + (result.failed ? 20_000 : 5 * 60_000) })
  return promise
}

const profile = (track: TrackMetadata) => cached(`artist:${track.source}:${track.artist_external_id}`, async () => {
  const data = await getArtist(track.source, track.artist_external_id!, AbortSignal.timeout(5500))
  if (!Array.isArray(data.tracks)) throw new Error('Invalid artist catalog')
  return { tracks: data.tracks, failed: false, trusted: true }
})
const release = (track: TrackMetadata) => cached(`album:${track.source}:${track.album_external_id}`, async () => {
  const tracks = await getAlbum(track.source, track.album_external_id!, AbortSignal.timeout(5000))
  if (!Array.isArray(tracks)) throw new Error('Invalid release catalog')
  return { tracks, failed: false, trusted: true }
})
const search = (term: string, source = '') => cached(`search:${source}:${musicText(term)}`, async () => {
  const result = await searchTracks(term.trim().slice(0, 120), source, AbortSignal.timeout(9200))
  if (!Array.isArray(result.results)) throw new Error('Invalid search catalog')
  return { tracks: result.results, failed: Object.keys(result.errors ?? {}).length > 0 }
})

export function rankRelated(seed: TrackMetadata, candidates: Candidate[], excluded: TrackMetadata[]) {
  const held = [seed, ...excluded]
  const ids = new Set(held.map(identity)), isrcs = new Set(held.map(isrcKey).filter(Boolean))
  const titles = new Map<string, Set<string>[]>()
  function remember(track: TrackMetadata) {
    const key = song(track)
    const group = titles.get(key) ?? []
    group.push(names(track))
    titles.set(key, group)
  }
  held.forEach(remember)
  const seedArtists = names(seed)
  const seedTitle = song(seed)
  const scored = candidates.map(({ track, trusted }) => {
    const sameProvider = track.source === seed.source
    const bothIds = sameProvider && !uploadedRecording(seed.name) && !uploadedRecording(track.name) && seed.artist_external_id && track.artist_external_id
    const sameId = bothIds && seed.artist_external_id === track.artist_external_id
    const sameAlbum = sameProvider && !!seed.album_external_id && seed.album_external_id === track.album_external_id
    const byName = hasArtistOverlap(seedArtists, names(track)) && (!bothIds || sameId || trusted)
    const score = (sameId ? 12 : 0) + (sameAlbum ? 8 : 0) + (byName ? 6 : 0) + (trusted ? 4 : 0)
    return { track, score }
  }).sort((a, b) => b.score - a.score)
  const result: TrackMetadata[] = []
  for (const { track, score } of scored) {
    if (score <= 0 || !isPlayable(track)) continue
    const title = song(track), id = identity(track), isrc = isrcKey(track)
    if (!title || title === seedTitle || ids.has(id) || (isrc && isrcs.has(isrc)) ||
      titles.get(title)?.some((artist) => hasArtistOverlap(artist, names(track)))) continue
    ids.add(id)
    remember(track)
    if (isrc) isrcs.add(isrc)
    result.push(track)
    if (result.length === 12) break
  }
  return result
}

export async function makeWave(seed: TrackMetadata, held: TrackMetadata[], allow = (_track: TrackMetadata) => true) {
  const terms = artistNames(credit(seed)).filter((value) => musicText(value).length >= 2)
  if (!terms.length && !seed.artist_external_id) return []
  const tasks: Promise<Catalog>[] = []
  if (seed.artist_external_id && profileProviders.has(seed.source)) tasks.push(profile(seed))
  if (terms[0]) tasks.push(search(terms[0]))
  const catalogs = await Promise.all(tasks)
  const collect = () => rankRelated(seed, catalogs.flatMap((item) => item.tracks.filter(allow).map((track) => ({ track, trusted: item.trusted }))), held)
  let result = collect()
  if (result.length < 4) {
    if (terms[1]) catalogs.push(await search(terms[1]))
    else if (seed.album_external_id && profileProviders.has(seed.source)) catalogs.push(await release(seed))
    else if (terms[0] && catalogs.some((catalog) => !catalog.failed)) catalogs.push(await search(terms[0], seed.source))
    result = collect()
  }
  if (!result.length && catalogs.some((catalog) => catalog.failed)) throw new Error('Часть музыкальных источников не ответила.')
  return result
}

export async function recoverWave(seed: TrackMetadata, earlier: TrackMetadata[], held: TrackMetadata[], allow: (track: TrackMetadata) => boolean) {
  const name = artistNames(credit(seed))[0]
  const peer = [...earlier].reverse().find((track) => !hasArtistOverlap(names(seed), names(track)) && artistNames(credit(track))[0])
  const primary = name && seed.album_name && titleKey(seed.album_name) !== titleKey(seed.name)
    ? search(`${name} ${seed.album_name}`) : name ? search(name, seed.source) : null
  const alternate = peer ? search(artistNames(credit(peer))[0]) : null
  const [main, historic] = await Promise.all([primary, alternate])
  const a = main ? rankRelated(seed, main.tracks.filter(allow).map((track) => ({ track })), held) : []
  const b = historic && peer ? rankRelated(peer, historic.tracks.filter(allow).map((track) => ({ track })), [...held, ...a]) : []
  return { tracks: [...a, ...b].slice(0, 8), failed: !!main?.failed || !!historic?.failed }
}

export async function makeContinuation(seed: TrackMetadata, earlier: TrackMetadata[], held: TrackMetadata[], allow: (track: TrackMetadata) => boolean, deep = true) {
  let failed = false
  try {
    const related = await makeWave(seed, held, allow)
    if (related.length) return { tracks: related, failed: false, broad: false }
  } catch { failed = true }

  if (deep) {
    try {
      const result = await recoverWave(seed, earlier, held, allow)
      if (result.tracks.length) return { tracks: result.tracks, failed: false, broad: false }
      failed ||= result.failed
    } catch { failed = true }
  }

  const edition = dailyDiscovery()
  const batch = await discoveryBatch(edition.query)
  const tracks = distinctDiscovery(batch.tracks.filter(allow), [seed, ...held], 8)
  return { tracks, failed: !tracks.length && (failed || batch.failed), broad: tracks.length > 0 }
}
