import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { usePlayer } from '../store/player'
import { useSound } from '../store/sound'
import { streamUrl } from '../api/client'
import { audioEl } from '../lib/audio'
import { applyRate, attach } from '../lib/sound'

// Единственный <audio> на всё приложение + эквалайзер + системные кнопки (экран блокировки, наушники)
export default function AudioEngine() {
  const ref = useRef<HTMLAudioElement>(null)
  const [cors, setCors] = useState(true) // с CORS можно обрабатывать звук; без него эквалайзер недоступен
  const { trackId, playing, volume, queue, index, setPlaying, next, prev } = usePlayer(useShallow((s) => ({
    trackId: s.trackId, playing: s.playing, volume: s.volume, queue: s.queue, index: s.index, setPlaying: s.setPlaying, next: s.next, prev: s.prev,
  })))
  const { rate, pitch } = useSound(useShallow((s) => ({ rate: s.rate, pitch: s.pitch })))
  const cur = queue[index]

  useEffect(() => {
    audioEl.current = ref.current
    if (ref.current) ref.current.volume = volume
  })

  useEffect(() => {
    const a = ref.current
    useSound.setState({ available: a && cors ? attach(a) : false })
  }, [cors])

  useEffect(() => { if (ref.current) applyRate(ref.current, rate, pitch) }, [rate, pitch, trackId])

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

  return (
    <audio
      key={cors ? 'cors' : 'plain'}
      ref={ref}
      crossOrigin={cors ? 'anonymous' : undefined}
      src={trackId ? streamUrl(trackId) : undefined}
      preload="auto"
      autoPlay
      onLoadedMetadata={(e) => applyRate(e.currentTarget, rate, pitch)}
      onTimeUpdate={(e) => usePlayer.setState({ time: e.currentTarget.currentTime })}
      onEnded={next}
      onError={() => {
        if (cors) setCors(false) // скорее всего, сервер файлов не отдаёт CORS: играем без эквалайзера
        else usePlayer.setState({ playing: false, error: 'Не удалось воспроизвести файл.' })
      }}
    />
  )
}
