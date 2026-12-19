import { Component, memo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useLocation, useNavigate } from 'react-router-dom'
import { artistRoute } from '../lib/artist'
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
  const { playing, loading, error, retryable, retryPlayback, setPlaying, next, prev } = usePlayer(useShallow((s) => ({
    playing: s.playing, loading: s.loading, error: s.error, retryable: s.retryable, retryPlayback: s.retryPlayback, setPlaying: s.setPlaying, next: s.next, prev: s.prev,
  })))
  return (
    <>
      <button className="icon glass" onClick={prev} aria-label="Предыдущий"><Icon d={PATH.prev} /></button>
      <button className={`icon blob ${big ? 'big' : ''}`} data-playing={playing} disabled={loading || (!!error && !retryable)}
        onClick={() => error ? retryPlayback() : setPlaying(!playing)} aria-label={error && retryable ? 'Повторить' : playing ? 'Пауза' : 'Играть'}>
        {error && retryable ? <Stroke><path d="M20 5v5h-5m5 0a8 8 0 1 0 0 6" /></Stroke> : <Icon d={playing ? PATH.pause : PATH.play} />}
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

type QueueViewportProps = { queueIds: number[]; onNearEnd: () => void; children: ReactNode }
type QueueSnapshot = { scroller: HTMLElement; visible: [string, number][] }

class QueueViewport extends Component<QueueViewportProps> {
  private view: HTMLOListElement | null = null
  private lastScroll = 0

  getSnapshotBeforeUpdate(previous: QueueViewportProps): QueueSnapshot | null {
    if (previous.queueIds === this.props.queueIds || !this.view) return null
    const list = this.view
    const scroller = list.scrollHeight > list.clientHeight + 1 ? list : list.closest<HTMLElement>('.sheet') ?? list
    const frame = scroller.getBoundingClientRect()
    const visible: [string, number][] = []
    for (const row of list.querySelectorAll<HTMLElement>('[data-queue-id]')) {
      const area = row.getBoundingClientRect()
      if (row.dataset.queueId && area.bottom > frame.top && area.top < frame.bottom) visible.push([row.dataset.queueId, area.top])
    }
    return { scroller, visible }
  }

  componentDidUpdate(_previous: QueueViewportProps, _state: unknown, snapshot: QueueSnapshot | null) {
    if (!snapshot || !this.view) return
    const rows = new Map(Array.from(this.view.querySelectorAll<HTMLElement>('[data-queue-id]')).map((row) => [row.dataset.queueId, row]))
    for (const [id, top] of snapshot.visible) {
      const row = rows.get(id)
      if (!row) continue
      const moved = row.getBoundingClientRect().top - top
      if (Math.abs(moved) > 1) {
        snapshot.scroller.scrollTop += moved
        if (snapshot.scroller === this.view) this.lastScroll = this.view.scrollTop
      }
      break
    }
  }

  render() {
    return <ol className="queue" aria-label="Очередь" ref={(view) => { this.view = view }} onScroll={(event) => {
      const view = event.currentTarget
      if (view.scrollTop > this.lastScroll && view.scrollHeight - view.clientHeight - view.scrollTop < 180) this.props.onNearEnd()
      this.lastScroll = view.scrollTop
    }}>{this.props.children}</ol>
  }
}

const Queue = memo(function Queue() {
  const { queue, queueIds, index, playAt, prefetchWave } = usePlayer(useShallow((s) => ({ queue: s.queue, queueIds: s.queueIds, index: s.index, playAt: s.playAt, prefetchWave: s.prefetchWave })))
  const openMenu = useCard((s) => s.openMenu)
  return (
    <QueueViewport queueIds={queueIds} onNearEnd={prefetchWave}>
      {queue.map((t, i) => (
        <li key={queueIds[i] ?? `${t.source}:${t.external_id}:${i}`} data-queue-id={queueIds[i]} data-played={i < index} onContextMenu={(e) => { e.preventDefault(); openMenu(t, e.clientX, e.clientY) }}>
          <button className="qrow" data-active={i === index} onClick={() => void playAt(queue, i)}>
            <Cover src={t.album_cover_url} size={120} />
            <span><b>{t.name}</b><small>{t.artist_name}</small></span>
            <em>{fmt(t.duration_seconds)}</em>
          </button>
          <button className="row-more" aria-label="Ещё" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(t, r.right - 344, r.bottom + 4) }}>⋯</button>
        </li>
      ))}
    </QueueViewport>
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
  const location = useLocation()
  const scrollPos = useRef(0)
  const prefetchWave = usePlayer((s) => s.prefetchWave)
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
        onScroll={(event) => {
          const sheet = event.currentTarget
          if (tab === 'queue' && sheet.scrollTop > scrollPos.current) {
            const queue = sheet.querySelector('.side .queue')
            if (queue && queue.getBoundingClientRect().bottom - sheet.getBoundingClientRect().bottom < 180) prefetchWave()
          }
          scrollPos.current = sheet.scrollTop
        }}
        onTouchStart={(e) => { swipe.current = e.currentTarget.scrollTop === 0 ? e.touches[0].clientY : null }}
        onTouchEnd={(e) => { if (swipe.current !== null && e.changedTouches[0].clientY - swipe.current > 110) setOpen(false) }}>
        <button className="icon glass close" onClick={() => setOpen(false)} aria-label="Свернуть"><Icon d={PATH.down} /></button>
        <div className="stage" data-mode={tab}>
          <div className="art-wrap">
            <div className="art" data-playing={playing}><Cover src={cur.album_cover_url} fullscreen eager={open} /></div>
          </div>
          <div className="info">
            <h2>{cur.name}</h2>
            <p><button className="artist-link" onClick={() => { setOpen(false); navigate(artistRoute(cur), { state: location.pathname === '/search' ? { searchQuery: new URLSearchParams(location.search).get('q'), searchSource: new URLSearchParams(location.search).get('source') } : location.state }) }}>{cur.artist_name}</button></p>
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
          <div className={tab === 'lyrics' ? 'side lyric-side' : 'side glass'}>
            <div className="tabs" role="group" aria-label="Разделы плеера">
              <button aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>Очередь</button>
              <button aria-pressed={tab === 'lyrics'} onClick={() => setTab('lyrics')}>Текст</button>
            </div>
            {open && (tab === 'queue' ? <Queue /> : <Lyrics track={cur} />)}
          </div>
        </div>
      </section>
    </>
  )
}
