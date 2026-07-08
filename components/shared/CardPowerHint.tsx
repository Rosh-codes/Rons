'use client'

/**
 * Compact banner explaining what a special-power card does at the moment it
 * becomes relevant (drawn, discarded, pending). Deliberately game-agnostic:
 * the game supplies the badge glyph and text, this component only handles
 * presentation — so any future game with power cards reuses it as-is.
 */
export interface CardPowerHintProps {
  /** Leading badge glyph, e.g. the card's rank ("Q"). */
  badge?: string
  /** Short name of the power, e.g. "Blind swap". */
  title: string
  /** What it does, or what to do right now. */
  description: string
  /** Softer look when the hint describes another player's pending power. */
  muted?: boolean
  className?: string
}

export function CardPowerHint({
  badge,
  title,
  description,
  muted = false,
  className = '',
}: CardPowerHintProps) {
  return (
    <div
      role="status"
      className={`animate-rise-in shadow-panel flex items-center gap-3 rounded-2xl px-4 py-3 ${
        muted ? 'bg-surface-deep' : 'bg-accent-soft'
      } ${className}`}
    >
      {badge && (
        <span
          aria-hidden
          className={`font-display flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-bold ${
            muted ? 'bg-surface-raised text-ink-muted' : 'bg-gold text-ink'
          }`}
        >
          {badge}
        </span>
      )}
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${muted ? 'text-ink-muted' : 'text-ink'}`}>{title}</p>
        <p className="text-ink-muted text-xs">{description}</p>
      </div>
    </div>
  )
}
