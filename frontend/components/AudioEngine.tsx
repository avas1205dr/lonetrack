import { useEffect, useRef } from 'react'
import { usePlayer } from '../store/player'
import { streamUrl } from '../api/client'
import { audioEl } from '../lib/audio'

// Единственный <audio> на всё приложение + системные кнопки (экран блокировки, наушники)
export default function AudioEngine() {
  const ref = useRef<HTMLAudioElement>(null)
  const { trackId, playing, volume, queue, index, setPlaying, next, prev } = usePlayer()
  const cur = queue[index]

  useEffect(() => {
    audioEl.current = ref.current
    if (ref.current) ref.current.volume = volume
  })

  useEffect(() => {
    const a = ref.current
    if (!a || !trackId) return
    if (playing) a.play().catch(() => setPlaying(false))
    else a.pause()
  }, [playing, trackId, setPlaying])

  useEffect(() => {
    if (!cur || !('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    ms.metadata = new MediaMetadata({
      title: cur.name,
      artist: cur.artist_name,
      artwork: cur.album_cover_url ? [{ src: cur.album_cover_url, sizes: '500x500' }] : [],
    })
    ms.setActionHandler('play', () => setPlaying(true))
    ms.setActionHandler('pause', () => setPlaying(false))
    ms.setActionHandler('nexttrack', next)
    ms.setActionHandler('previoustrack', prev)
  }, [cur, setPlaying, next, prev])

  if (!trackId) return null
  return (
    <audio
      ref={ref}
      key={trackId}
      src={streamUrl(trackId)}
      preload="auto"
      autoPlay
      onTimeUpdate={(e) => usePlayer.setState({ time: e.currentTarget.currentTime })}
      onEnded={next}
      onError={() => usePlayer.setState({ playing: false, error: 'Не удалось воспроизвести файл.' })}
    />
  )
}
