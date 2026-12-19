import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TrackMetadata } from '../api/types'
import { musicText } from '../lib/musicMatch'

const recordingKeys = (track: TrackMetadata) => [
  `source:${track.source}:${track.external_id}`,
  ...(track.isrc?.trim() ? [`isrc:${track.isrc.trim().toUpperCase()}`] : []),
  ...(track.artist_name && track.name ? [`metadata:${musicText(track.artist_name)}:${musicText(track.name)}`] : []),
]
const same = (a: string[], b: string[]) => a.some((key) => b.includes(key))
export const sameInterestTrack = (a: TrackMetadata, b: TrackMetadata) => same(recordingKeys(a), recordingKeys(b))
export const isDisliked = (track: TrackMetadata, entries: string[][]) => entries.some((entry) => same(entry, recordingKeys(track)))

type Preferences = { entries: string[][]; dismiss: (track: TrackMetadata) => void; restore: (track: TrackMetadata) => void }
export const useDisliked = create<Preferences>()(persist((set) => ({
  entries: [],
  dismiss: (track) => set(({ entries }) => {
    const keys = recordingKeys(track)
    const matching = entries.filter((entry) => same(entry, keys))
    return { entries: [...entries.filter((entry) => !same(entry, keys)).slice(-499), [...new Set([...keys, ...matching.flat()])]] }
  }),
  restore: (track) => set(({ entries }) => ({ entries: entries.filter((entry) => !same(entry, recordingKeys(track))) })),
}), { name: 'lonetrack-disliked' }))
