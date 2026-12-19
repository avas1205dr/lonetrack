import { useEffect, useRef } from 'react'
import type { TrackMetadata } from '../api/types'
import { Stroke } from './Icon'

// ЗАГЛУШКА. Когда на бэкенде появится текст (в модели Track уже есть поле lyrics),
// верни здесь массив строк, и окно покажет их вместо заглушки.
function useLyrics(_track: TrackMetadata): { lines: string[] | null } {
  return { lines: null }
}

export default function LyricsModal({ open, onClose, track }: { open: boolean; onClose: () => void; track: TrackMetadata }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { lines } = useLyrics(track)

  // Нативный <dialog>: сам ловит Esc, держит фокус внутри и закрывает фон от кликов
  useEffect(() => {
    const d = ref.current!
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className="lyrics glass" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="lyrics-body">
        <header>
          <span><b>{track.name}</b><small>{track.artist_name}</small></span>
          <button className="icon glass" onClick={onClose} aria-label="Закрыть"><Stroke><path d="M6 6l12 12M18 6L6 18" /></Stroke></button>
        </header>
        {lines ? (
          <ol className="lines">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
        ) : (
          <div className="lyrics-empty">
            <Stroke><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></Stroke>
            <p>Текст этой песни пока недоступен</p>
            <small>Здесь появятся строки, подсвечивающиеся в такт музыке.</small>
          </div>
        )}
      </div>
    </dialog>
  )
}
