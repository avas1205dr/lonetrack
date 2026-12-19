import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type Settings = {
  motion: boolean // анимация фона
  glow: boolean // свечение вокруг обложки
  wave: boolean // волна по треку (иначе простая полоса)
  dynamic: boolean // цвет по обложке
  accent: string // цвет, если динамический выключен
  set: (p: Partial<Omit<Settings, 'set'>>) => void
}

export const useSettings = create<Settings>()(persist((set) => ({
  motion: (navigator.hardwareConcurrency ?? 8) > 4, glow: true, wave: true, dynamic: true, accent: 'hsl(8 100% 60%)',
  set: (p) => set(p),
}), {
  name: 'lonetrack-settings',
  version: 2,
  // v2: волна снова включена у всех (раньше её можно было случайно выключить в меню)
  migrate: (saved) => ({ ...(saved as Settings), wave: true }),
}))
