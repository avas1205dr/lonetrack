import { usePlayer } from '../store/player'
import { fmt } from '../lib/time'
import { Icon, PATH, Stroke } from './Icon'
import Dots from './Dots'
import Wave from './Wave'

export default function PlayerBar() {
  const { queue, index, playing, loading, error, open, time, volume, trackId, setPlaying, setOpen, setVolume, next, prev, playAt } = usePlayer()
  const cur = queue[index]
  if (!cur) return null
  const dur = cur.duration_seconds
  const seed = `${cur.source}:${cur.external_id}`
  const sub = error ?? (loading ? 'Готовлю трек…' : cur.artist_name)
  const ctl = (big?: boolean) => (
    <>
      <button className="icon glass" onClick={prev} aria-label="Предыдущий"><Icon d={PATH.prev} /></button>
      <button className={`icon blob ${big ? 'big' : ''}`} data-playing={playing} disabled={loading && !trackId}
        onClick={() => setPlaying(!playing)} aria-label={playing ? 'Пауза' : 'Играть'}>
        <Icon d={playing ? PATH.pause : PATH.play} />
      </button>
      <button className="icon glass" onClick={next} aria-label="Следующий"><Icon d={PATH.next} /></button>
    </>
  )

  return (
    <>
      <div className="dock glass">
        <button className="dock-main" onClick={() => setOpen(true)} aria-label="Открыть плеер">
          {cur.album_cover_url ? <img src={cur.album_cover_url} alt="" /> : <i />}
          <span><b>{cur.name}</b><small>{sub}</small></span>
        </button>
        <Wave seed={seed} time={time} duration={dur} busy={loading} className="dock-wave" />
        <div className="dock-ctl">{ctl()}</div>
        <input className="vol" type="range" min={0} max={1} step={0.02} value={volume} aria-label="Громкость"
          style={{ '--p': volume } as React.CSSProperties} onChange={(e) => setVolume(Number(e.target.value))} />
      </div>

      <section className="sheet" data-open={open} inert={!open} aria-label="Сейчас играет">
        <Dots src={cur.album_cover_url} playing={playing} className="sheet-dots" />
        <button className="icon glass close" onClick={() => setOpen(false)} aria-label="Свернуть"><Icon d={PATH.down} /></button>
        <div className="stage">
          <div className="art" data-playing={playing}>
            {cur.album_cover_url ? <img src={cur.album_cover_url} alt="" /> : <i />}
          </div>
          <div className="info">
            <span className="chip glass"><Stroke><path d="M5 9v6M9 5v14M13 8v8M17 6v12" /></Stroke> Сейчас играет</span>
            <h2>{cur.name}</h2>
            <p>{cur.artist_name}</p>
            <Wave seed={seed} time={time} duration={dur} busy={loading} className="big-wave" />
            <div className="times"><span>{fmt(time)}</span><span>{fmt(dur)}</span></div>
            <div className="controls">{ctl(true)}</div>
            {(error || loading) && <p className="note">{error ?? 'Готовлю трек… Это занимает несколько секунд.'}</p>}
          </div>
          <ol className="queue glass" aria-label="Очередь">
            {queue.map((t, i) => (
              <li key={`${t.source}:${t.external_id}`}>
                <button className="qrow" data-active={i === index} onClick={() => void playAt(queue, i)}>
                  {t.album_cover_url ? <img src={t.album_cover_url} alt="" loading="lazy" /> : <i />}
                  <span><b>{t.name}</b><small>{t.artist_name}</small></span>
                  <em>{fmt(t.duration_seconds)}</em>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  )
}
