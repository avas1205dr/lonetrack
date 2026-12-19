export type TimedLine = { at: number; text: string }
export type LyricsBody = { kind: 'synced'; lines: TimedLine[] } | { kind: 'plain'; text: string }

const MAX_TEXT = 48_000
const stamp = /^\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/
const stripWordTimings = (text: string) => text.replace(/<\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?>/g, '').trim()

function suppliedText(value: unknown) {
  return typeof value === 'string' && value.length <= MAX_TEXT ? value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') : ''
}

export function parseLyrics(synced: unknown, plain: unknown): LyricsBody | null {
  const raw = suppliedText(synced)
  const rows = raw.split('\n').slice(0, 1500)
  const offsetText = rows.find((line) => /^\s*\[offset\s*:\s*[+-]?\d+\]\s*$/i.test(line))
  const offset = Math.max(-60, Math.min(60, Number(offsetText?.match(/:\s*([+-]?\d+)/)?.[1] ?? 0) / 1000))
  const values = new Map<number, string>()
  const fallback: string[] = []
  for (const row of rows) {
    let line = row.trim()
    const times: number[] = []
    let match
    while ((match = stamp.exec(line)) && times.length < 20) {
      times.push(Math.max(0, Math.round((Number(match[1]) * 60 + Number(match[2]) + Number('0.' + (match[3] || '0')) + offset) * 1000) / 1000))
      line = line.slice(match[0].length).trimStart()
    }
    const text = stripWordTimings(line)
    if (!text || /^\[.+?\]/.test(text)) continue
    fallback.push(text)
    for (const time of times) {
      if (values.size >= 1200) break
      const old = values.get(time)
      values.set(time, old && old !== text ? old + '\n' + text : text)
    }
  }
  if (values.size) return { kind: 'synced', lines: [...values].sort(([a], [b]) => a - b).map(([at, text]) => ({ at, text })) }
  const text = suppliedText(plain).trim() || fallback.join('\n')
  return text ? { kind: 'plain', text } : null
}

export function songLineAt(lines: TimedLine[], time: number) {
  let lo = 0, hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].at <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
