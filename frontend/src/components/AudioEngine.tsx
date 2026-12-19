import { useCallback, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { usePlayer } from '../store/player'
import { useLibrary } from '../store/library'
import { listenMeter } from '../lib/listenMeter'
import { useSound } from '../store/sound'
import { streamUrl } from '../api/client'
import { audioEl } from '../lib/audio'
import { applyRate, attach } from '../lib/sound'

// Единственный <audio> на всё приложение + эквалайзер + системные кнопки (экран блокировки, наушники)
export default function AudioEngine() {
  const ref = useRef<HTMLAudioElement>(null)
  const heard = useRef(listenMeter())
  const [corsFallback, setCorsFallback] = useState<number | null>(null)
  const fallbackPosition = useRef<{ serial: number; time: number } | null>(null)
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastProgress = useRef(0)
  const { trackId, playing, volume, queue, index, setPlaying, next, prev, finish, playbackSerial, streamRevision } = usePlayer(useShallow((s) => ({
    trackId: s.trackId, playing: s.playing, volume: s.volume, queue: s.queue, index: s.index, setPlaying: s.setPlaying, next: s.next, prev: s.prev, finish: s.finish,
    playbackSerial: s.playbackSerial, streamRevision: s.streamRevision,
  })))
  const { rate, pitch } = useSound(useShallow((s) => ({ rate: s.rate, pitch: s.pitch })))
  const cur = queue[index]
  const cors = corsFallback !== playbackSerial
  const src = trackId ? streamUrl(trackId, `${playbackSerial}:${streamRevision}`) : undefined
  const clearStall = useCallback(() => { if (stallTimer.current !== null) clearTimeout(stallTimer.current); stallTimer.current = null }, [])
  const currentLoad = useCallback((audio: HTMLAudioElement) => {
    const state = usePlayer.getState()
    return !!src && ref.current === audio && state.trackId === trackId && state.playbackSerial === playbackSerial &&
      state.streamRevision === streamRevision && (!audio.currentSrc || audio.currentSrc === audio.src)
  }, [src, trackId, playbackSerial, streamRevision])
  const watchStall = useCallback((audio: HTMLAudioElement) => {
    if (!currentLoad(audio) || stallTimer.current !== null || !usePlayer.getState().playing) return
    stallTimer.current = setTimeout(() => {
      stallTimer.current = null
      if (!currentLoad(audio) || !usePlayer.getState().playing) return
      usePlayer.getState().mediaFault(playbackSerial, streamRevision, audio.currentTime)
    }, 13_000)
  }, [currentLoad, playbackSerial, streamRevision])

  useEffect(() => {
    audioEl.current = ref.current
    if (ref.current) ref.current.volume = volume
  })

  useEffect(() => {
    const a = ref.current
    useSound.setState({ available: a && cors ? attach(a) : false })
  }, [cors, src])

  useEffect(() => { if (ref.current) applyRate(ref.current, rate, pitch) }, [rate, pitch, trackId])

  useEffect(() => {
    const a = ref.current
    clearStall()
    if (!a || !src) return
    if (playing) {
      watchStall(a)
      a.play().catch((error: DOMException) => {
        if (!currentLoad(a) || error.name === 'AbortError') return
        if (error.name === 'NotAllowedError') {
          clearStall()
          setPlaying(false)
        } else watchStall(a)
      })
    } else a.pause()
    return clearStall
  }, [playing, src, cors, setPlaying, clearStall, currentLoad, watchStall])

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
      src={src}
      preload="auto"
      onLoadedMetadata={(e) => {
        const audio = e.currentTarget
        if (!currentLoad(audio)) return
        applyRate(audio, rate, pitch)
        const saved = fallbackPosition.current
        const at = saved?.serial === playbackSerial ? saved.time : usePlayer.getState().resumeAt
        fallbackPosition.current = null
        lastProgress.current = at
        if (at > 0) audio.currentTime = Number.isFinite(audio.duration) ? Math.min(at, Math.max(0, audio.duration - .2)) : at
      }}
      onTimeUpdate={(e) => {
        const audio = e.currentTarget
        if (!currentLoad(audio)) return
        if (!audio.seeking && Math.abs(audio.currentTime - lastProgress.current) > .12) {
          lastProgress.current = audio.currentTime
          clearStall()
        }
        const state = usePlayer.getState()
        const track = state.queue[state.index]
        usePlayer.setState({ time: audio.currentTime })
        if (track && heard.current.sample({
          session: state.playbackSerial, now: performance.now(), position: audio.currentTime, rate: audio.playbackRate,
          duration: Number.isFinite(audio.duration) ? audio.duration : track.duration_seconds,
          audible: state.playing && !state.loading && !audio.paused && !audio.seeking && !audio.muted && audio.volume > .01,
        })) useLibrary.getState().recordTastePlay(track)
      }}
      onSeeking={() => heard.current.clear()}
      onPause={() => { heard.current.clear(); if (!usePlayer.getState().playing) clearStall() }}
      onPlaying={clearStall}
      onWaiting={(e) => { heard.current.clear(); watchStall(e.currentTarget) }}
      onStalled={(e) => watchStall(e.currentTarget)}
      onEnded={(e) => { if (currentLoad(e.currentTarget)) { clearStall(); void finish() } }}
      onError={(e) => {
        const audio = e.currentTarget
        if (!currentLoad(audio)) return
        clearStall()
        if (cors) {
          fallbackPosition.current = { serial: playbackSerial, time: audio.currentTime }
          setCorsFallback(playbackSerial)
        } else usePlayer.getState().mediaFault(playbackSerial, streamRevision,
          audio.currentTime || (fallbackPosition.current?.serial === playbackSerial ? fallbackPosition.current.time : usePlayer.getState().time))
      }}
    />
  )
}
