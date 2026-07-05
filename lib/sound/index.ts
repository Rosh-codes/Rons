'use client'

import { Howl } from 'howler'
import { create } from 'zustand'

/**
 * Game-agnostic sound system. Games and the shell play named effects via
 * playSound(); nothing here knows about Rummy. Add new games' sounds to the
 * manifest (the Kenney casino pack in /public/sounds has dice/chip sounds
 * ready for Dominoes).
 *
 * - Howler handles the mobile autoplay-unlock dance (first user gesture).
 * - Effects get a small random pitch variation so rapid repeats (dealing!)
 *   sound organic instead of robotic.
 * - Mute is a zustand store persisted to localStorage; MuteButton renders it.
 *
 * Audio: kenney.nl "Casino Audio" + "Interface Sounds" packs, CC0.
 */

export type SoundName =
  | 'card-deal'
  | 'card-draw'
  | 'card-place'
  | 'card-fan'
  | 'card-shuffle'
  | 'your-turn'
  | 'game-win'
  | 'game-lose'

const MANIFEST: Record<SoundName, { src: string; volume: number }> = {
  'card-deal': { src: '/sounds/card-deal.mp3', volume: 0.7 },
  'card-draw': { src: '/sounds/card-draw.mp3', volume: 0.8 },
  'card-place': { src: '/sounds/card-place.mp3', volume: 0.9 },
  'card-fan': { src: '/sounds/card-fan.mp3', volume: 0.8 },
  'card-shuffle': { src: '/sounds/card-shuffle.mp3', volume: 0.8 },
  'your-turn': { src: '/sounds/your-turn.mp3', volume: 0.55 },
  'game-win': { src: '/sounds/game-win.mp3', volume: 0.8 },
  'game-lose': { src: '/sounds/game-lose.mp3', volume: 0.6 },
}

const MUTE_KEY = 'rons-muted'

interface SoundPrefs {
  muted: boolean
  toggleMuted: () => void
}

export const useSoundPrefs = create<SoundPrefs>((set, get) => ({
  muted: typeof window !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1',
  toggleMuted: () => {
    const muted = !get().muted
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
    } catch {
      /* private mode etc. — mute still applies for the session */
    }
    set({ muted })
  },
}))

const howls = new Map<SoundName, Howl>()

function getHowl(name: SoundName): Howl {
  let howl = howls.get(name)
  if (!howl) {
    const def = MANIFEST[name]
    howl = new Howl({ src: [def.src], volume: def.volume, preload: true })
    howls.set(name, howl)
  }
  return howl
}

export interface PlayOptions {
  /** Playback rate; default is a light 0.94–1.06 shuffle for organic feel. */
  rate?: number
  volume?: number
}

export function playSound(name: SoundName, opts: PlayOptions = {}): void {
  if (typeof window === 'undefined') return
  if (useSoundPrefs.getState().muted) return
  try {
    const howl = getHowl(name)
    const id = howl.play()
    howl.rate(opts.rate ?? 0.94 + Math.random() * 0.12, id)
    if (opts.volume !== undefined) howl.volume(opts.volume, id)
  } catch {
    // Audio is best-effort; never let it break gameplay.
  }
}

/** Warm the cache (e.g. on room mount) so first plays aren't late. */
export function preloadSounds(names: readonly SoundName[]): void {
  if (typeof window === 'undefined') return
  for (const name of names) getHowl(name)
}
