import { memo, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useNavigate } from 'react-router-dom'
import { artistPath } from '../lib/artist'
import { usePlayer } from '../store/player'
import { useSettings } from '../store/settings'
import { useCard } from '../store/card'
import { setOpen as openSound } from '../store/sound'
import { fmt } from '../lib/time'
import { Icon, PATH, Stroke } from './Icon'
import Wave from './Wave'
import Like from './Like'
import Cover from './Cover'
import Lyrics from './Lyrics'

function Controls({ big }: { big?: boolean }) {
  const { playing, loading, trackId, setPlaying, next, prev } = usePlayer(useShallow((s) => ({
    playing: s.playing, loading: s.loading, trackId: s.trackId, setPlaying: s.setPlaying, next: s.next, prev: s.prev,
  })))
  return (
    <>
      <button className="icon glass" onClick={prev} aria-label="Предыдущий"><Icon d={PATH.prev} /></button>
      <button className={`icon blob ${big ? 'big' : ''}`} data-playing={playing} disabled={loading && !trackId}
        onClick={() => setPlaying(!playing)} aria-label={playing ? 'Пауза' : 'Играть'}>
        <Icon d={playing ? PATH.pause : PATH.play} />
      </button>
      <button className="icon glass" onClick={next} aria-label="Следующий"><Icon d={PATH.next} /></button>
    </>
  )
}

// Только эти два компонента подписаны на время и перерисовываются на каждом тике
function Progress(p: { seed: string; duration: number; busy: boolean; className: string; bars: number }) {
  const time = usePlayer((s) => s.time)
  const wave = useSettings((s) => s.wave)
  return <Wave seed={p.seed} time={time} duration={p.duration} busy={p.busy} className={p.className} bars={p.bars} flat={!wave} />
}
function Clock({ duration }: { duration: number }) {
  const time = usePlayer((s) => s.time)
  return <div className="times"><span>{fmt(time)}</span><span>{fmt(duration)}</span></div>
}

const Queue = memo(function Queue() {
  const { queue, index, playAt } = usePlayer(useShallow((s) => ({ queue: s.queue, index: s.index, playAt: s.playAt })))
  const openMenu = useCard((s) => s.openMenu)
  return (
    <ol className="queue" aria-label="Очередь">
      {queue.map((t, i) => (
        <li key={`${t.source}:${t.external_id}`} onContextMenu={(e) => { e.preventDefault(); openMenu(t, e.clientX, e.clientY) }}>
          <button className="qrow" data-active={i === index} onClick={() => void playAt(queue, i)}>
            <Cover src={t.album_cover_url} size={120} />
            <span><b>{t.name}</b><small>{t.artist_name}</small></span>
            <em>{fmt(t.duration_seconds)}</em>
          </button>
          <button className="row-more" aria-label="Ещё" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(t, r.right - 344, r.bottom + 4) }}>⋯</button>
        </li>
      ))}
    </ol>
  )
})

export default function PlayerBar() {
  const { cur, playing, loading, error, open, volume, setOpen, setVolume } = usePlayer(useShallow((s) => ({
    cur: s.queue[s.index], playing: s.playing, loading: s.loading, error: s.error, open: s.open,
    volume: s.volume, setOpen: s.setOpen, setVolume: s.setVolume,
  })))
  const { openMenu, openPicker } = useCard()
  const [tab, setTab] = useState<'queue' | 'lyrics'>('queue')
  const navigate = useNavigate()
  const swipe = useRef<number | null>(null) // свайп вниз закрывает плеер на телефоне
  if (!cur) return null
  const dur = cur.duration_seconds
  const seed = `${cur.source}:${cur.external_id}`
  const sub = error ?? (loading ? 'Готовлю трек…' : cur.artist_name)

  return (
    <>
      <div className="dock glass">
        <button className="dock-main" onClick={() => setOpen(true)} aria-label="Открыть плеер"
          onContextMenu={(e) => { e.preventDefault(); openMenu(cur, e.clientX, e.clientY - 440) }}>
          <Cover src={cur.album_cover_url} size={120} />
          <span><b>{cur.name}</b><small>{sub}</small></span>
        </button>
        <Progress seed={seed} duration={dur} busy={loading} className="dock-wave" bars={64} />
        <Like track={cur} className="dock-like" />
        <div className="dock-ctl"><Controls /></div>
        <button className="icon glass dock-sound" onClick={() => openSound(true)} aria-label="Звук" title="Звук"><Stroke><path d="M3 8h5M13 8h8M3 16h9M17 16h4" /><circle cx="10.5" cy="8" r="2.5" /><circle cx="14.5" cy="16" r="2.5" /></Stroke></button>
        <input className="vol" type="range" min={0} max={1} step={0.02} value={volume} aria-label="Громкость"
          style={{ '--p': volume } as CSSProperties} onChange={(e) => setVolume(Number(e.target.value))} />
      </div>

      <section className="sheet" data-open={open} inert={!open} aria-label="Сейчас играет"
        onTouchStart={(e) => { swipe.current = e.currentTarget.scrollTop === 0 ? e.touches[0].clientY : null }}
        onTouchEnd={(e) => { if (swipe.current !== null && e.changedTouches[0].clientY - swipe.current > 110) setOpen(false) }}>
        <button className="icon glass close" onClick={() => setOpen(false)} aria-label="Свернуть"><Icon d={PATH.down} /></button>
        <div className="stage">
          <div className="art-wrap">
            <div className="art" data-playing={playing}>{cur.album_cover_url ? <img src={cur.album_cover_url} alt="" /> : <i />}</div>
          </div>
          <div className="info">
            <h2>{cur.name}</h2>
            <p><button className="artist-link" onClick={() => { setOpen(false); navigate(artistPath(cur)) }}>{cur.artist_name}</button></p>
            <div className="acts">
              <Like track={cur} className="icon glass" />
              <button className="icon glass" onClick={() => openPicker(cur)} aria-label="В плейлист" title="В плейлист">
                <Stroke><path d="M4 7h11M4 12h7M4 17h7M17 13v6M14 16h6" /></Stroke>
              </button>
              <button className="icon glass" onClick={() => openSound(true)} aria-label="Звук" title="Звук"><Stroke><path d="M3 8h5M13 8h8M3 16h9M17 16h4" /><circle cx="10.5" cy="8" r="2.5" /><circle cx="14.5" cy="16" r="2.5" /></Stroke></button>
              <button className="icon glass" aria-haspopup="menu" aria-label="Ещё" title="Ещё"
                onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(cur, r.left, r.bottom + 8, true) }}>
                <Stroke><path d="M5 12h.01M12 12h.01M19 12h.01" /></Stroke>
              </button>
            </div>
            <Progress seed={seed} duration={dur} busy={loading} className="big-wave" bars={96} />
            <Clock duration={dur} />
            <div className="controls"><Controls big /></div>
            {(error || loading) && <p className="note">{error ?? 'Готовлю трек… Это занимает несколько секунд.'}</p>}
          </div>
          <div className="side glass">
            <div className="tabs" role="tablist">
              <button role="tab" aria-selected={tab === 'queue'} onClick={() => setTab('queue')}>Очередь</button>
              <button role="tab" aria-selected={tab === 'lyrics'} onClick={() => setTab('lyrics')}>Текст</button>
            </div>
            {tab === 'queue' ? <Queue /> : <Lyrics track={cur} />}
          </div>
        </div>
      </section>
    </>
  )
}
