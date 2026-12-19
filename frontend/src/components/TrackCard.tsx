import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { TrackMetadata } from '../api/types'
import { importAndWait } from '../api/tracks'
import { downloadTrack } from '../lib/download'
import { usePlayer } from '../store/player'
import { isDisliked, useDisliked } from '../store/disliked'
import { useCard } from '../store/card'
import Like from './Like'
import Cover from './Cover'
import PlaylistPicker from './PlaylistPicker'
import { Stroke } from './Icon'
import { artistRoute, albumPath } from '../lib/artist'

const SOURCE: Record<string, string> = { soundcloud: 'SoundCloud', jamendo: 'Jamendo', youtube: 'YouTube', deezer: 'Deezer' }

function Item({ icon, children, onClick, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button role="menuitem" disabled={disabled} onClick={onClick}><Stroke>{icon}</Stroke><span>{children}</span></button>
}

// Карточка трека: на компьютере всплывает у курсора, на телефоне выезжает снизу.
// compact: короткое меню для текущего трека.
function Card({ track, x, y, compact }: { track: TrackMetadata; x: number; y: number; compact?: boolean }) {
  const { closeMenu: close, openPicker } = useCard()
  const enqueue = usePlayer((s) => s.enqueue)
  const waveFor = usePlayer((s) => s.waveFor)
  const setSheet = usePlayer((s) => s.setOpen)
  const dismissTrack = usePlayer((s) => s.dismissTrack)
  const restoreTrack = usePlayer((s) => s.restoreTrack)
  const hidden = useDisliked((s) => isDisliked(track, s.entries))
  const navigate = useNavigate()
  const location = useLocation()
  const search = new URLSearchParams(location.search)
  const back = location.pathname === '/search' ? { searchQuery: search.get('q'), searchSource: search.get('source') } : location.state
  const ref = useRef<HTMLDivElement>(null)
  const [mobile] = useState(() => matchMedia('(max-width: 699px), (pointer: coarse)').matches)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    ref.current?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [close])

  // Любой трек сначала готовится на сервере (для текущего это мгновенно), потом сохраняется файл
  const download = async () => {
    setBusy(true); setErr('')
    try { await downloadTrack(await importAndWait(track), track); close() }
    catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  const toArtist = () => { close(); setSheet(false); navigate(artistRoute(track), { state: back }) }
  const album = albumPath(track)
  const albumItem = album && <Item key="album" icon={<circle cx="12" cy="12" r="8" />} onClick={() => { close(); setSheet(false); navigate(album, { state: back }) }}>К альбому</Item>
  const pos = mobile ? undefined : { left: Math.max(8, Math.min(x, innerWidth - (compact ? 272 : 352))), top: Math.max(8, Math.min(y, innerHeight - (compact ? 310 : 510))) }

  const wave = <Item key="wave" icon={<path d="M2 12h3l3-6 4 12 4-10 3 4h3" />} onClick={() => { close(); void waveFor(track) }}>Волна по треку</Item>
  const interest = <Item key="interest" icon={<path d="M12 21 3.8 12.8A5 5 0 0 1 11 6l1 1 1-1a5 5 0 0 1 7.2 6.8L12 21m0-14-2 5 4 1-2 5" />}
    onClick={() => { close(); if (hidden) restoreTrack(track); else dismissTrack(track) }}>{hidden ? 'Вернуть в рекомендации' : 'Не интересно'}</Item>
  const dl = <Item key="dl" icon={<path d="M12 4v11M7 11l5 5 5-5M5 20h14" />} disabled={busy} onClick={() => void download()}>{busy ? 'Скачиваю…' : 'Скачать'}</Item>
  const artist = <Item key="ar" icon={<><circle cx="12" cy="8" r="4" /><path d="M4 20c1-4 4-6 8-6s7 2 8 6" /></>} onClick={toArtist}>К исполнителю</Item>

  return (
    <>
      <div className="tcard-backdrop" data-m={mobile} onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close() }} />
      <div ref={ref} tabIndex={-1} className="tcard glass" data-m={mobile} data-compact={compact} style={pos} role="menu" aria-label="Действия с треком">
        {!compact && (
          <>
            <div className="tc-head">
              <Cover src={track.album_cover_url} size={160} />
              <span><b>{track.name}</b><small>{track.artist_name}</small></span>
              <em className="tc-src">{SOURCE[track.source] ?? track.source}</em>
            </div>
            <div className="tc-acts">
              <Like track={track} />
              <button aria-label="В плейлист" title="В плейлист" onClick={() => openPicker(track)}>
                <Stroke><path d="M4 7h11M4 12h7M4 17h7M17 13v6M14 16h6" /></Stroke>
              </button>
              <button aria-label="В конец очереди" title="В конец очереди" onClick={() => { enqueue(track, false); close() }}>
                <Stroke><path d="M4 7h16M4 12h16M4 17h7M17 15l4 2.5-4 2.5z" /></Stroke>
              </button>
              <button aria-label="Скопировать название" title="Скопировать название" onClick={() => { void navigator.clipboard?.writeText(`${track.artist_name} — ${track.name}`); close() }}>
                <Stroke><path d="M9 9h10v10H9zM5 15V5h10" /></Stroke>
              </button>
            </div>
          </>
        )}
        <div className="tc-list">
          {compact ? [wave, interest, dl, artist, albumItem] : [
            <Item key="nx" icon={<path d="M4 7h10M4 12h6M4 17h6M15 10l5 3.5-5 3.5z" />} onClick={() => { enqueue(track, true); close() }}>Следующим</Item>,
            wave, interest, artist, albumItem, dl,
          ]}
        </div>
        {err && <p className="note tc-err">{err}</p>}
      </div>
    </>
  )
}

// Один экземпляр на всё приложение: карточка трека и окно «В плейлист»
export default function TrackCard() {
  const { menu, picker, closePicker } = useCard()
  const waveNotice = usePlayer((s) => s.waveNotice)
  const interestNotice = usePlayer((s) => s.interestNotice)
  const restoreTrack = usePlayer((s) => s.restoreTrack)
  return (
    <>
      <div className="wave-notice">
        <div role="status" aria-live="polite">{waveNotice && <span className="glass">{waveNotice}</span>}</div>
        {interestNotice && <div className="interest-notice glass"><small role="status">Убрано из рекомендаций.</small><button className="chip glass" onClick={() => restoreTrack(interestNotice)}>Отменить</button></div>}
      </div>
      {menu && <Card track={menu.track} x={menu.x} y={menu.y} compact={menu.compact} />}
      {picker && <PlaylistPicker open onClose={closePicker} track={picker} />}
    </>
  )
}
