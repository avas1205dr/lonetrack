import { streamUrl } from '../api/client'
import type { TrackMetadata } from '../api/types'

const EXT: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/webm': 'webm' }
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()

// Скачивает уже подготовленный трек тем же адресом, что и воспроизведение (/tracks/{id}/stream)
export async function downloadTrack(id: number, meta: TrackMetadata) {
  const url = streamUrl(id)
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(String(res.status))
    const blob = await res.blob()
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = `${safe(`${meta.artist_name} - ${meta.name}`)}.${EXT[blob.type.split(';')[0]] ?? 'm4a'}`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(href), 10_000)
  } catch {
    window.open(url, '_blank') // запасной вариант, если браузер не дал прочитать файл напрямую
  }
}
