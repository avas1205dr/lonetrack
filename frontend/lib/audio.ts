import { usePlayer } from '../store/player'

export const audioEl: { current: HTMLAudioElement | null } = { current: null }

// Перемотка. Работает, если сервер файлов отвечает на Range-запросы кодом 206 (MinIO это умеет).
export function seek(t: number) {
  const a = audioEl.current
  if (!a || !Number.isFinite(t)) return
  a.currentTime = t
  usePlayer.setState({ time: t })
}
