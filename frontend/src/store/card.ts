import { create } from 'zustand'
import type { TrackMetadata } from '../api/types'

type CardState = {
  menu: { track: TrackMetadata; x: number; y: number; compact?: boolean } | null // карточка трека (правый клик или «⋯»)
  picker: TrackMetadata | null // окно «В плейлист»
  openMenu: (track: TrackMetadata, x: number, y: number, compact?: boolean) => void
  closeMenu: () => void
  openPicker: (track: TrackMetadata) => void
  closePicker: () => void
}

export const useCard = create<CardState>((set) => ({
  menu: null, picker: null,
  openMenu: (track, x, y, compact) => set({ menu: { track, x, y, compact } }),
  closeMenu: () => set({ menu: null }),
  openPicker: (track) => set({ picker: track, menu: null }),
  closePicker: () => set({ picker: null }),
}))
