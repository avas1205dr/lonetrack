const cyrillic = 'абвгдежзийклмнопрстуфхцчшщъыьэюя'
const latin = ['a','b','v','g','d','e','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','kh','ts','ch','sh','shch','','y','','e','yu','ya']
const letters = new Map([...cyrillic].map((letter, i) => [letter, latin[i]]))

export const musicText = (value: string) => value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const transliterate = (name: string) => [...name].map((letter) => letters.get(letter) ?? letter).join('')
const artistKey = (name: string) => {
  const latinName = transliterate(musicText(name)).replaceAll(' ', '')
  return latinName === 'aysgergert' || latinName === 'aisgergert' ? 'icegergert' : latinName
}

export function artistNames(value: string) {
  const source = value.slice(0, 180).replace(/^(.{2,40}?)\s+([a-z0-9]+)\s+-\s+([a-z0-9]+\s+\d{1,4})$/iu, '$1, $2-$3')
  return source.split(/[,&;+\p{Cc}•·×]|\s+(?:feat(?:uring)?\.?|ft\.?|with|and|et|ja|ir|oraz|и|x|х)\s+/iu)
    .map((part) => part.trim()).filter(Boolean).slice(0, 5)
}

export function artistKeys(value: string) {
  return new Set(artistNames(value).map(artistKey).filter(Boolean))
}

export const hasArtistOverlap = (a: Set<string>, b: Set<string>) => [...a].some((value) => b.has(value))
export const sameCredits = (a: Set<string>, b: Set<string>) => a.size > 0 && a.size === b.size && [...a].every((value) => b.has(value))
export const creditSubset = (a: Set<string>, b: Set<string>) => a.size > 0 && [...a].every((value) => b.has(value))

const decorators = /^(?:feat\b|ft\b|with\b|при участии\b|prod\b|official\b|music video\b|audio\b|lyrics\b|visualizer\b|remix\b|ремикс\b|radio edit\b|(?:ultra\s+)?slowed\b|sped up\b|speed up\b|rever[bd]\b|acoustic\b|live\b|instrumental\b|karaoke\b|demo\b)/iu

export function cleanTrackTitle(value: string) {
  return value.slice(0, 200).replace(/[[(]([^\])]+)[\])]/gu, (all, part: string) => decorators.test(part.trim()) ? ' ' : all)
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/iu, '')
    .replace(/\s+[-–—]\s+(.+)$/u, (all, part: string) => decorators.test(part.trim()) ? '' : all)
    .replace(/\s+(?:(?:ultra\s+)?slowed|sped\s*up|speed\s*up|rever[bd])(?:\s*(?:[&+,/]|and)?\s*(?:slowed|sped\s*up|speed\s*up|rever[bd]))*\s*$/iu, '')
    .replace(/\s+/gu, ' ').trim()
}

export const titleKey = (value: string) => transliterate(musicText(cleanTrackTitle(value) || value))
export function versions(value: string) {
  const t = musicText(value)
  const items = [
    [/\bremix\b|ремикс/u, 'remix'], [/\bslowed\b/u, 'slowed'], [/\bsped up\b|\bspeed up\b/u, 'speed'], [/\brever[bd]\b/u, 'reverb'],
    [/\binstrumental\b|\bkaraoke\b|инструментал/u, 'instrumental'], [/\blive\b|\bconcert\b/u, 'live'],
    [/\bacoustic\b|акустик/u, 'acoustic'], [/\bdemo\b/u, 'demo'],
  ] as const
  return items.filter(([pattern]) => pattern.test(t)).map(([, tag]) => tag).join(',')
}

export function uploadedRecording(value: string) {
  const match = /^(.{2,65}?)\s+[–—]\s+(.{2,110})$/u.exec(value) ?? /^(.{2,65}?)\s+-\s+(.{2,110})$/u.exec(value) ?? /^([A-Za-z0-9][A-Za-z0-9 ,.'_-]{1,48}?)[-–—]\s*(\p{Script=Cyrillic}.{1,109})$/u.exec(value)
  if (!match || /[[\](){}/:@]/u.test(match[1]) || /^(?:official|lyrics?|audio|mix|remix|new|video|music|премьера)\b/i.test(match[1])) return null
  const name = match[2].replace(/\s*\((?:official (?:video|audio)|lyrics?|open verse|open)\)\s*$/i, '').trim()
  return name ? { artist: match[1].trim(), title: name } : null
}

const negation = new Set(['не', 'ни', 'нет', 'без', 'no', 'not', 'never', 'without', 'cannot'])
const filler = new Set(['a', 'an', 'the', 'of', 'and', 'is', 'в', 'на', 'и', 'о', 'с', 'к', 'по', 'для'])
const splitTitle = (title: string) => musicText(cleanTrackTitle(title)).split(' ').filter(Boolean)
function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, prev[j] + 1, prev[j - 1] + Number(a[i - 1] !== b[j - 1]))
    prev = next
  }
  return prev[b.length]
}

/** Return 0 for an unsafe match; higher is a better candidate, never a confirmation. */
export function fuzzyTitleScore(left: string, right: string) {
  const a = splitTitle(left), b = splitTitle(right)
  if (!a.length || !b.length || a.length > 12 || b.length > 12) return 0
  const an = a.filter((word) => negation.has(word)), bn = b.filter((word) => negation.has(word))
  if (an.join(' ') !== bn.join(' ')) return 0
  if (an.length && Math.max(a.length, b.length) > 2) {
    const scope = (words: string[]) => words.flatMap((word, i) => negation.has(word) ? [words[i + 1] ?? ''] : []).join(' ')
    if (scope(a) !== scope(b)) return 0
  }
  if (a.join(' ') === b.join(' ')) return 1
  const meaningful = (words: string[]) => [...new Set(words.filter((word) => !negation.has(word) && !filler.has(word)))].sort()
  const src = meaningful(a), dst = meaningful(b)
  if (!src.length || !dst.length || src.join('').length < 6 || dst.join('').length < 6) return 0
  if (src.join(' ') === dst.join(' ')) return .95
  if (src.length !== dst.length) return 0
  let typos = 0
  const remaining = dst.filter((word) => !src.includes(word))
  for (const word of src.filter((token) => !dst.includes(token))) {
    const match = remaining.findIndex((other) => Math.min(word.length, other.length) >= 5 &&
      editDistance(word, other) <= (Math.min(word.length, other.length) >= 9 ? 2 : 1))
    if (match < 0 || ++typos > 1) return 0
    remaining.splice(match, 1)
  }
  return remaining.length ? 0 : .82
}

export function usefulTitleToken(title: string) {
  return splitTitle(title).filter((word) => word.length >= 5 && !negation.has(word) && !filler.has(word))
    .sort((a, b) => b.length - a.length)[0]
}
