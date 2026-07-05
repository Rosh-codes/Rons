'use client'

import { IoVolumeHighOutline, IoVolumeMuteOutline } from 'react-icons/io5'
import { useSoundPrefs } from '@/lib/sound'
import { useTap } from './useTap'

export function MuteButton() {
  const muted = useSoundPrefs((s) => s.muted)
  const toggleMuted = useSoundPrefs((s) => s.toggleMuted)
  const tap = useTap(toggleMuted)

  return (
    <button
      type="button"
      aria-label={muted ? 'unmute sounds' : 'mute sounds'}
      aria-pressed={muted}
      {...tap}
      className="touch-card text-ink-muted hover:text-ink focus-visible:ring-accent flex h-11 w-11 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      {muted ? <IoVolumeMuteOutline size={20} /> : <IoVolumeHighOutline size={20} />}
    </button>
  )
}
