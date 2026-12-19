import type { TrackMetadata } from './types'
import { api } from './client'
import { dailyDiscovery, DISCOVERY, discoveryBatch, distinctDiscovery } from '../lib/discovery'
import { artistKeys, hasArtistOverlap, musicText, uploadedRecording } from '../lib/musicMatch'
import { explicitTags, languageSignal, representativeArtists, strongTaste, tasteArtist, tasteLanguages, type RepeatPlay } from '../lib/taste'

const key = (track: TrackMetadata) => `${track.source}:${track.external_id}`
type Style = typeof DISCOVERY[number]['query'] | 'русская музыка' | 'русский рэп' | 'русский инди-поп' | 'русская электроника' | 'русский рок' | 'indie rock' | 'jazz soul'
type CatalogQuery = { query: string; artist?: string; context?: Style }

function features(track: TrackMetadata, context?: Style) {
  const extracted = uploadedRecording(track.name)
  return {
    source: track.source,
    external_id: track.external_id.slice(0, 250),
    title: (extracted?.title ?? track.name).slice(0, 180),
    artist: tasteArtist(track).slice(0, 180),
    album: track.album_name?.slice(0, 180) ?? '',
    isrc: track.isrc?.slice(0, 24) ?? '',
    tags: explicitTags(track),
    language: languageSignal(track),
    context,
  }
}

function chooseGenre(signals: ReturnType<typeof strongTaste>) {
  const weights = new Map<string, number>()
  for (const { track, weight } of signals) {
    const tags = musicText(explicitTags(track).join(' '))
    const meta = musicText(`${track.album_name ?? ''} ${uploadedRecording(track.name)?.title ?? track.name}`)
    for (const [pattern, name] of [[/\b(?:rap|hip hop|trap)\b|рэп|хип хоп|трэп/u, 'rap'], [/\b(?:indie|pop|shoegaze)\b|инди|поп/u, 'indie'],
      [/\b(?:rock|metal|punk)\b|рок|метал|панк/u, 'rock'], [/\b(?:techno|electronic|house|dance)\b|электроник|техно/u, 'electronic'],
      [/\b(?:jazz|soul|blues)\b|джаз|соул/u, 'jazz']] as const) {
      const contribution = pattern.test(tags) ? weight * 3 : pattern.test(meta) ? weight : 0
      if (contribution) weights.set(name, (weights.get(name) ?? 0) + contribution)
    }
  }
  return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0]
}

export function personalCatalogs(liked: TrackMetadata[], repeats: RepeatPlay[]): CatalogQuery[] {
  const signals = strongTaste(liked, repeats)
  if (!signals.length) {
    const edition = dailyDiscovery()
    return [{ query: edition.query, context: edition.query }]
  }
  const genre = chooseGenre(signals)
  const { cyrillic, english } = tasteLanguages(signals)
  const results: CatalogQuery[] = representativeArtists(signals).map((artist) => ({ query: artist, artist }))
  const add = (query: Style) => results.push({ query, context: query })
  const englishStyle: Style = genre === 'rap' ? 'alternative hip hop' : genre === 'rock' ? 'indie rock' :
    genre === 'electronic' ? 'electronic dance' : genre === 'jazz' ? 'jazz soul' : 'indie pop'
  const russianStyle: Style = genre === 'rap' ? 'русский рэп' : genre === 'rock' ? 'русский рок' :
    genre === 'electronic' ? 'русская электроника' : genre === 'indie' ? 'русский инди-поп' : 'русская музыка'

  if (cyrillic >= .27) {
    add(russianStyle)
    add(english >= .25 ? englishStyle : russianStyle === 'русская музыка' ? 'русский инди-поп' : 'русская музыка')
  } else {
    add(genre ? englishStyle : dailyDiscovery().query)
    if (english < .25) add(englishStyle)
  }
  return [...new Map(results.map((item) => [item.query.toLowerCase(), item])).values()].slice(0, 4)
}

export async function makePersonalWave(recent: TrackMetadata[], liked: TrackMetadata[], repeats: RepeatPlay[],
  allow: (track: TrackMetadata) => boolean, signal: AbortSignal) {
  // At most four requests. Search providers receive only public catalogue queries, not a listening history or profile.
  const catalogs = personalCatalogs(liked, repeats)
  const batches = await Promise.all(catalogs.map(async ({ query, artist, context }) => ({
    artist, context, ...(await discoveryBatch(query)),
  })))
  signal.throwIfAborted()
  const rows = batches.flatMap(({ artist, context, tracks }) => tracks
    .filter((track) => !artist || hasArtistOverlap(artistKeys(artist), artistKeys(tasteArtist(track))))
    .map((track) => ({ track, context })))
  const contexts = new Map(rows.map(({ track, context }) => [key(track), context]))
  const candidates = distinctDiscovery(rows.map(({ track }) => track).filter(allow), [...recent, ...liked, ...repeats.map(({ track }) => track)], 72)
  if (!candidates.length) return { tracks: [], personalized: false, failed: batches.some(({ failed }) => failed), rankUnavailable: false }

  try {
    const ranked = await api<{ indices: number[]; personalized: boolean }>('/recommendations/rank', {
      method: 'POST',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      body: JSON.stringify({
        recent: recent.slice(0, 8).map((track) => features(track)),
        liked: liked.slice(-20).reverse().map((track) => features(track)),
        repeated: repeats.filter(({ count }) => count >= 2).slice(0, 20).map(({ track, count }) => ({ track: features(track), count })),
        candidates: candidates.map((track) => features(track, contexts.get(key(track)))),
        limit: 12,
      }),
    })
    if (!Array.isArray(ranked.indices)) throw new Error('Invalid recommendations')
    const tracks = [...new Set(ranked.indices)].flatMap((index) =>
      Number.isInteger(index) && candidates[index] ? [candidates[index]] : []).filter(allow).slice(0, 12)
    return { tracks, personalized: ranked.personalized === true, failed: false, rankUnavailable: false }
  } catch (error) {
    if (signal.aborted) throw error
    return { tracks: candidates.filter(allow).slice(0, 12), personalized: false, failed: true, rankUnavailable: true }
  }
}
