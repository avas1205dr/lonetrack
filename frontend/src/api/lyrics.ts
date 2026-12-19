import type { TrackMetadata } from './types'
import { api } from './client'
import { parseLyrics, type LyricsBody } from '../lib/lrc'
import { artistKeys, artistNames, cleanTrackTitle, creditSubset, hasArtistOverlap, sameCredits, titleKey, uploadedRecording, versions, fuzzyTitleScore, usefulTitleToken } from '../lib/musicMatch'

type Entry = { id: number; trackName: string; artistName: string; albumName?: string; duration?: number; body: LyricsBody; uncertain?: boolean; baseWords?: boolean }
const lyricsHost = 'https://lrclib.net'
let cooldown = 0
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const tempo = new Set(['slowed', 'speed', 'reverb'])
const variantTags = (title: string) => versions(title).split(',').filter(Boolean)
const creativeVersion = (title: string) => variantTags(title).filter((tag) => !tempo.has(tag)).join(',')
const isSpeedEdit = (title: string) => variantTags(title).some((tag) => tempo.has(tag))

function wordsOnly(synced: unknown, plain: unknown): LyricsBody | null {
  const preferred = parseLyrics(null, plain)
  if (preferred) return preferred
  const body = parseLyrics(synced, null)
  return body?.kind === 'synced' ? { kind: 'plain', text: body.lines.map((line) => line.text).join('\n') } : body
}

function record(value: unknown, seed: TrackMetadata, credit = uploadCredit(seed) ?? seed) {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  const id = r.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || r.instrumental === true ||
      typeof r.trackName !== 'string' || typeof r.artistName !== 'string') return null
  const trackName = r.trackName.slice(0, 160), artistName = r.artistName.slice(0, 160)
  const trackTitle = titleKey(trackName), seedTitle = titleKey(credit.name)
  const artist = artistKeys(credit.artist_name), contributor = artistKeys(artistName)
  const exactArtist = sameCredits(artist, contributor)
  if (!trackTitle || trackTitle !== seedTitle || (!exactArtist && !creditSubset(artist, contributor) && !creditSubset(contributor, artist))) return null
  const duration = typeof r.duration === 'number' && Number.isFinite(r.duration) && r.duration > 0 ? r.duration : undefined
  const albumName = typeof r.albumName === 'string' ? r.albumName.slice(0, 160) : undefined
  const difference = duration && seed.duration_seconds > 0 ? Math.abs(seed.duration_seconds - duration) : undefined
  const candidateVersion = versions(trackName), seedVersion = versions(seed.name)
  const primary = artistKeys(artistNames(credit.artist_name)[0] ?? '')
  // Tempo edits share words with the verified underlying recording, not its timeline.
  const baseWords = isSpeedEdit(seed.name) && !isSpeedEdit(trackName) &&
    creativeVersion(seed.name) === creativeVersion(trackName) && hasArtistOverlap(primary, contributor)
  if (!baseWords && !exactArtist && (difference === undefined || difference > 10)) return null
  if (!baseWords && candidateVersion !== seedVersion && ((candidateVersion && seedVersion) || difference === undefined || difference > 4)) return null
  if (!baseWords && difference !== undefined && difference > (exactArtist ? 28 : 10)) return null
  const timed = !baseWords && candidateVersion === seedVersion && difference !== undefined && difference <= 4
  const body = timed ? parseLyrics(r.syncedLyrics, r.plainLyrics) : wordsOnly(r.syncedLyrics, r.plainLyrics)
  if (!body) return null
  const rank = (normalize(trackName) === normalize(credit.name) ? 80 : 40) +
    (exactArtist ? 30 : 0) + (candidateVersion === seedVersion ? 18 : 0) +
    (albumName && seed.album_name && normalize(albumName) === normalize(seed.album_name) ? 20 : 0) +
    (duration && seed.duration_seconds > 0 ? Math.max(0, 15 - Math.abs(seed.duration_seconds - duration)) : 0)
  return { entry: { id, trackName, artistName, albumName, duration, body, baseWords }, rank }
}

export function lyricsFingerprint(entry: Entry) {
  return entry.body.kind === 'plain' ? normalize(entry.body.text) :
    entry.body.lines.map(({ at, text }) => `${Math.round(at)}:${normalize(text)}`).join('\n')
}

async function request(path: '/api/search' | '/api/get' | `/api/get/${number}`, params: URLSearchParams, signal: AbortSignal, timeout: number): Promise<unknown> {
  if (Date.now() < cooldown) throw new Error('LRCLIB просит подождать. Повторите поиск позже.')
  let response
  try {
    response = await fetch(`${lyricsHost}${path}?${params}`, {
      headers: { 'Lrclib-Client': 'Lonetrack/0.1 (http://localhost:5173/)' },
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error('Не удалось связаться с LRCLIB.')
  }
  if (response.status === 429 || response.status === 503) {
    const header = response.headers.get('Retry-After')
    const delay = header && /^\d+$/.test(header) ? Number(header) * 1000 : header ? Date.parse(header) - Date.now() : NaN
    cooldown = Date.now() + (Number.isFinite(delay) ? Math.max(1000, delay) : 60_000)
    throw new Error('LRCLIB просит подождать. Повторите поиск позже.')
  }
  if (response.status === 404) return null
  if (!response.ok) throw new Error('LRCLIB сейчас недоступен.')
  if (!response.headers.get('Content-Type')?.toLowerCase().includes('application/json')) throw new Error('LRCLIB вернул неожиданный ответ.')
  return response.json().catch(() => { throw new Error('Не удалось прочитать ответ LRCLIB.') })
}

function signature(track: TrackMetadata, relaxed = false) {
  const credit = uploadCredit(track) ?? track
  const clearTitle = (relaxed || isSpeedEdit(track.name)) ? cleanTrackTitle(credit.name) || credit.name : credit.name
  const artist = (relaxed || credit !== track) ? artistNames(credit.artist_name)[0] ?? credit.artist_name : credit.artist_name
  return new URLSearchParams({ track_name: clearTitle.trim().slice(0, 160), artist_name: artist.trim().slice(0, 160) })
}

export async function searchLyrics(track: TrackMetadata, signal: AbortSignal, relaxed = false) {
  const params = signature(track, relaxed)
  const raw = await request('/api/search', params, signal, 6000)
  if (raw === null) return []
  if (!Array.isArray(raw)) throw new Error('LRCLIB вернул неожиданный формат.')
  const ranked = raw.slice(0, 20).flatMap((value) => {
    const match = record(value, track)
    return match ? [match] : []
  }).sort((a, b) => b.rank - a.rank || a.entry.id - b.entry.id)
  const seen = new Set<number>(), copies = new Set<string>()
  const candidates: Entry[] = []
  for (const { entry } of ranked) {
    const fingerprint = lyricsFingerprint(entry)
    if (seen.has(entry.id) || copies.has(fingerprint)) continue
    seen.add(entry.id)
    copies.add(fingerprint)
    candidates.push(entry)
    if (candidates.length === 8) break
  }
  return candidates
}

export async function lookupLyrics(track: TrackMetadata, signal: AbortSignal) {
  const params = signature(track)
  if (track.album_name) params.set('album_name', track.album_name.slice(0, 160))
  const duration = Math.round(track.duration_seconds)
  if (!isSpeedEdit(track.name) && duration > 0 && duration <= 3600) params.set('duration', String(duration))
  const raw = await request('/api/get', params, signal, 8500)
  return record(raw, track)?.entry ?? null
}

export type SavedChoice = { record_id: number | null; rejected: number[] }
const choiceParams = (track: TrackMetadata) => new URLSearchParams({ source: track.source, track: track.external_id })
export const getChoice = (track: TrackMetadata, signal: AbortSignal) =>
  api<SavedChoice>(`/lyrics/choice?${choiceParams(track)}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) })
export const setChoice = (track: TrackMetadata, id: number, reject = false) =>
  api<SavedChoice>(reject ? '/lyrics/choice/reject' : '/lyrics/choice', {
    method: reject ? 'POST' : 'PUT', body: JSON.stringify({ source: track.source, track: track.external_id, record_id: id }),
    signal: AbortSignal.timeout(6000),
  })
export const resetChoices = (track: TrackMetadata) =>
  api<SavedChoice>(`/lyrics/choice/reset?${choiceParams(track)}`, { method: 'POST', signal: AbortSignal.timeout(6000) })

export async function savedLyrics(id: number, track: TrackMetadata, signal: AbortSignal): Promise<Entry | null> {
  const raw = await request(`/api/get/${id}`, new URLSearchParams(), signal, 6000)
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (row.id !== id || row.instrumental === true || typeof row.trackName !== 'string' || typeof row.artistName !== 'string') return null
  const baseWords = isSpeedEdit(track.name) && !isSpeedEdit(row.trackName)
  const timed = !baseWords && versions(track.name) === versions(row.trackName) && typeof row.duration === 'number' && Math.abs(row.duration - track.duration_seconds) <= 4
  const body = timed ? parseLyrics(row.syncedLyrics, row.plainLyrics) : wordsOnly(row.syncedLyrics, row.plainLyrics)
  return body ? { id, trackName: row.trackName.slice(0, 160), artistName: row.artistName.slice(0, 160), body, baseWords } : null
}

type Recording = { title: string; artist: string; duration: number }

function uploadCredit(track: TrackMetadata) {
  const credit = uploadedRecording(track.name)
  return credit ? { ...track, name: credit.title, artist_name: credit.artist, album_name: null } : null
}

export async function widerLyrics(track: TrackMetadata, signal: AbortSignal) {
  const extracted = uploadCredit(track)
  const base = extracted ?? track
  const cleanTitle = cleanTrackTitle(base.name) || base.name
  const params = new URLSearchParams({ title: cleanTitle.slice(0, 160), artist: base.artist_name.slice(0, 160) })
  const isrc = track.isrc?.replace(/-/g, '').toUpperCase()
  if (isrc && /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc)) params.set('isrc', isrc)
  const recordings = await api<Recording[]>(`/lyrics/recording?${params}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) })
  if (!Array.isArray(recordings)) throw new Error('Не удалось проверить метаданные записи.')
  const possible = recordings.filter((row) => row && typeof row.title === 'string' && typeof row.artist === 'string' && typeof row.duration === 'number' &&
    (isrc || (titleKey(row.title) === titleKey(base.name) && hasArtistOverlap(artistKeys(row.artist), artistKeys(base.artist_name)))) &&
    (track.duration_seconds <= 0 || Math.abs(track.duration_seconds - row.duration) <= 8))
  const candidate = possible.find((row) => normalize(row.title) !== normalize(base.name) || normalize(row.artist) !== normalize(base.artist_name))
  if (!candidate) return []
  if (isSpeedEdit(track.name)) return [] // already queried the verified base; do not relabel timings as this upload
  return searchLyrics({ ...base, name: candidate.title, artist_name: candidate.artist }, signal)
}

export async function titleOnlyLyrics(track: TrackMetadata, signal: AbortSignal): Promise<Entry[]> {
  const extracted = uploadCredit(track)
  const title = cleanTrackTitle(extracted?.name ?? track.name)
  const target = titleKey(title)
  const duration = Math.round(track.duration_seconds)
  if (target.length < 3 || !duration || duration < 25 || duration > 3600) return []
  const expectedVersion = versions(track.name)
  const inferred = artistKeys(extracted?.artist_name ?? track.artist_name)
  const ranked: { candidate: Entry; score: number }[] = []
  const collect = (raw: unknown) => {
    if (raw === null) return
    if (!Array.isArray(raw)) throw new Error('LRCLIB вернул неожиданный формат.')
    for (const value of raw.slice(0, 20)) {
    if (!value || typeof value !== 'object') continue
    const row = value as Record<string, unknown>
    if (typeof row.id !== 'number' || !Number.isSafeInteger(row.id) || row.id < 1 || row.instrumental === true ||
      typeof row.trackName !== 'string' || typeof row.artistName !== 'string' || !row.artistName.trim() ||
      typeof row.duration !== 'number' || !Number.isFinite(row.duration) || row.duration < 1) continue
    const titleFit = fuzzyTitleScore(title, row.trackName)
    if (!titleFit) continue
    const artistFit = hasArtistOverlap(inferred, artistKeys(row.artistName))
    const difference = Math.abs(row.duration - duration)
    const baseWords = isSpeedEdit(track.name) && !isSpeedEdit(row.trackName) && artistFit &&
      creativeVersion(track.name) === creativeVersion(row.trackName)
    // An ambiguous title must be close in time and version. Only a clear credited artist may bridge an edit.
    if (!baseWords && (versions(row.trackName) !== expectedVersion || difference > Math.min(7, Math.max(3, duration * .035)))) continue
    const body = wordsOnly(row.syncedLyrics, row.plainLyrics)
    if (!body) continue
    ranked.push({ candidate: { id: row.id, trackName: row.trackName.slice(0, 160), artistName: row.artistName.slice(0, 160),
      duration: row.duration, body, uncertain: true, baseWords }, score: titleFit * 100 + (artistFit ? 30 : 0) - (baseWords ? 10 : difference) })
    }
  }
  collect(await request('/api/search', new URLSearchParams({ track_name: title.slice(0, 160) }), signal, 6500))
  const useful = usefulTitleToken(title)
  if (!ranked.length && useful) {
    const prefix = useful.slice(0, Math.min(11, Math.max(4, useful.length - 2)))
    collect(await request('/api/search', new URLSearchParams({ q: prefix }), signal, 5200))
  }
  ranked.sort((a, b) => b.score - a.score || a.candidate.id - b.candidate.id)
  const unique: Entry[] = [], ids = new Set<number>(), records = new Set<string>()
  for (const { candidate } of ranked) {
    const key = lyricsFingerprint(candidate)
    if (ids.has(candidate.id) || records.has(key)) continue
    ids.add(candidate.id)
    records.add(key)
    unique.push(candidate)
    if (unique.length >= 5) break
  }
  return unique
}
