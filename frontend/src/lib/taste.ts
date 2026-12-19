import type { TrackMetadata } from '../api/types'
import { artistKeys, artistNames, cleanTrackTitle, musicText, uploadedRecording } from './musicMatch'

export type LanguageSignal = 'cyrillic' | 'english' | 'unknown'
export type RepeatPlay = { track: TrackMetadata; count: number }
const english = new Set('the this that my your our you we me i love heart night day dream away home fire with for down over life world time forever never again dancing dance song story feel feelgood waiting morning summer winter stars sky rain moon lonely light dark fall into blue jazz blues one two back city lost gone come stay road english'.split(' '))

export const tasteArtist = (track: TrackMetadata) => uploadedRecording(track.name)?.artist ?? track.artist_name

export function explicitTags(track: TrackMetadata) {
  const fields = track as TrackMetadata & { tags?: unknown; genre?: unknown }
  return [...(typeof fields.genre === 'string' ? [fields.genre] : []), ...(Array.isArray(fields.tags) ? fields.tags : [])]
    .filter((term): term is string => typeof term === 'string' && !!term.trim()).map((term) => term.trim().slice(0, 60)).slice(0, 8)
}

export function languageSignal(track: TrackMetadata): LanguageSignal {
  const field = (track as TrackMetadata & { language?: unknown }).language
  if (typeof field === 'string' && /^(?:ru|rus)(?:-|$)/i.test(field)) return 'cyrillic'
  if (typeof field === 'string' && /^(?:en|eng)(?:-|$)/i.test(field)) return 'english'
  const title = cleanTrackTitle(uploadedRecording(track.name)?.title ?? track.name)
  const letters = title.match(/\p{L}/gu)?.length ?? 0
  const cyrillic = title.match(/\p{Script=Cyrillic}/gu)?.length ?? 0
  if (cyrillic >= 3 && cyrillic / Math.max(letters, 1) >= .64 && !/[іїєґўјљњћџђѓќ]/iu.test(title)) return 'cyrillic'
  const terms = musicText(title).split(' ')
  if (!cyrillic && new Set(terms.filter((term) => english.has(term))).size >= 2) return 'english'
  return 'unknown'
}

export function strongTaste(liked: TrackMetadata[], repeats: RepeatPlay[]) {
  const likes = liked.slice(-20).reverse()
  const heard = repeats.filter(({ count }) => count >= 2).slice(0, 20)
  const total = heard.reduce((sum, { count }) => sum + Math.sqrt(Math.min(count, 36)), 0)
  return [
    ...likes.map((track) => ({ track, weight: (heard.length ? .62 : 1) / likes.length })),
    ...heard.map(({ track, count }) => ({ track, weight: (likes.length ? .38 : 1) * Math.sqrt(Math.min(count, 36)) / total })),
  ]
}

export function tasteLanguages(signals: ReturnType<typeof strongTaste>) {
  const masses = { cyrillic: 0, english: 0, unknown: 0 }
  for (const { track, weight } of signals) masses[languageSignal(track)] += weight
  return masses
}

export function representativeArtists(signals: ReturnType<typeof strongTaste>) {
  const artists = new Map<string, { label: string; weight: number }>()
  for (const { track, weight } of signals) {
    for (const label of artistNames(tasteArtist(track)).slice(0, 2)) {
      if (label.length < 2 || label.length > 70 || /[/:@]|^\d+$/.test(label)) continue
      const key = [...artistKeys(label)][0]
      if (!key) continue
      const item = artists.get(key)
      artists.set(key, { label: item?.label ?? label, weight: (item?.weight ?? 0) + weight })
    }
  }
  return [...artists.values()].sort((a, b) => b.weight - a.weight).slice(0, 2).map(({ label }) => label)
}
