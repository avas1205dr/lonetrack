import type { ReactNode } from 'react'

export const PATH = {
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h4v14H7zm6 0h4v14h-4z',
  next: 'M6 5l9 7-9 7zM17 5h2v14h-2z',
  prev: 'M18 5l-9 7 9 7zM5 5h2v14H5z',
  down: 'M7 10l5 5 5-5z',
}
export const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden><path d={d} /></svg>
)
export const Stroke = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>{children}</svg>
)
