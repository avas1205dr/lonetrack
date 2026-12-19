import { useEffect, useRef } from 'react'
import type { TrackMetadata } from '../api/types'
import Lyrics from './Lyrics'
import { Stroke } from './Icon'

export default function LyricsModal({ open, onClose, track }: { open: boolean; onClose: () => void; track: TrackMetadata }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (open && dialog && !dialog.open) dialog.showModal()
    if (!open && dialog?.open) dialog.close()
  }, [open])
  return (
    <dialog ref={ref} className="lyrics glass" aria-label="Текст песни" onClose={onClose} onClick={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div className="lyrics-body">
        <header>
          <span><b>{track.name}</b><small>{track.artist_name}</small></span>
          <button className="icon glass" onClick={onClose} aria-label="Закрыть"><Stroke><path d="M6 6l12 12M18 6L6 18" /></Stroke></button>
        </header>
        {open && <Lyrics track={track} />}
      </div>
    </dialog>
  )
}
