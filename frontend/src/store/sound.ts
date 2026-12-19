import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const BAND_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '3k', '4k', '8k', '12k', '16k']
export const PRESETS: Record<string, number[]> = {
  'Нейтральный': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Басы': [7, 7, 6, 4, 2, 0, 0, 0, 0, 0, 0, 0],
  'Высокие': [0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 6, 7],
  'Вокал': [-2, -2, -1, 0, 1, 2, 3, 3, 2, 1, 0, 0],
  'Громкий': [5, 5, 3, 1, 0, 0, 0, 1, 2, 3, 5, 5],
}
// rate: скорость, pitch: меняется ли тональность вместе со скоростью (эффекты slowed / nightcore)
export const SPEEDS: Record<string, { rate: number; pitch: boolean }> = {
  Slowed: { rate: 0.85, pitch: true }, Default: { rate: 1, pitch: false }, Speed: { rate: 1.2, pitch: true },
}
export const SURROUND: [string, number][] = [['Нет', 0], ['Медленно', 0.08], ['Средне', 0.16], ['Быстро', 0.32]] // Гц вращения звука
export const ECHO: [string, number][] = [['Нет', 0], ['Лёгкое', 0.18], ['Среднее', 0.3], ['Сильное', 0.42]] // громкость повторов

type Saved = { name: string; bands: number[]; preamp: number }
type Sound = {
  enabled: boolean; bands: number[]; preamp: number; preset: string; saved: Saved[]
  rate: number; pitch: boolean; speedPreset: string; surround: number; echo: number
  available: boolean | null // false, если сервер файлов не отдаёт CORS и обработка звука невозможна
  open: boolean
}

// Раньше было 6 полос: растягиваем сохранённые настройки до 12
const widen = (b: number[]) => (b.length === 12 ? b : Array.from({ length: 12 }, (_, i) => b[Math.floor(i / 2)] ?? 0))
const upgrade = (p: Sound): Sound => ({ ...p, bands: widen(p.bands ?? []), saved: (p.saved ?? []).map((x) => ({ ...x, bands: widen(x.bands) })) })

export const useSound = create<Sound>()(persist(() => ({
  enabled: true, bands: Array(12).fill(0), preamp: 0, preset: 'Нейтральный', saved: [],
  rate: 1, pitch: false, speedPreset: 'Default', surround: 0, echo: 0, available: null, open: false,
} as Sound), {
  name: 'lonetrack-sound',
  partialize: ({ available: _a, open: _o, ...rest }) => rest, // эти поля не сохраняются
  version: 1,
  migrate: (saved) => upgrade(saved as Sound),
}))

const set = useSound.setState
export const setOpen = (open: boolean) => set({ open })
export const setBand = (i: number, v: number) => set((s) => ({ bands: s.bands.map((b, j) => (j === i ? v : b)), preset: 'Своя' }))
export const setPreamp = (preamp: number) => set({ preamp })
export const applyPreset = (name: string) => {
  const s = useSound.getState(), mine = s.saved.find((x) => x.name === name), bands = PRESETS[name] ?? mine?.bands
  if (bands) set({ bands: [...bands], preamp: mine?.preamp ?? 0, preset: name })
}
// Имя по умолчанию («Мой 1», «Мой 2»…): подставляется как подсказка и используется, если название не введено
export const nextPresetName = (saved: Saved[]) => {
  let n = saved.length + 1
  while (saved.some((x) => x.name === `Мой ${n}`)) n++
  return `Мой ${n}`
}
export const savePreset = (name?: string) => set((s) => {
  const base = (name ?? '').trim().slice(0, 20) || nextPresetName(s.saved)
  let final = base, k = 2
  while (PRESETS[final] || s.saved.some((x) => x.name === final)) final = `${base} ${k++}` // имя не должно повторяться
  return { saved: [...s.saved, { name: final, bands: [...s.bands], preamp: s.preamp }], preset: final }
})
export const removePreset = (name: string) => set((s) => ({ saved: s.saved.filter((x) => x.name !== name) }))
export const setSpeedPreset = (name: string) => set(SPEEDS[name] ? { ...SPEEDS[name], speedPreset: name } : { speedPreset: name })
export const cycleSurround = () => set((s) => ({ surround: (s.surround + 1) % SURROUND.length }))
export const cycleEcho = () => set((s) => ({ echo: (s.echo + 1) % ECHO.length }))
export const resetSound = () => set({ bands: Array(12).fill(0), preamp: 0, preset: 'Нейтральный', surround: 0, echo: 0, rate: 1, pitch: false, speedPreset: 'Default' })
