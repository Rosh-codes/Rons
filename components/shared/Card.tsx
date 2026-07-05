'use client'

import { useId } from 'react'
import { GiJesterHat } from 'react-icons/gi'
import { useTap } from './useTap'

/**
 * Generic SVG playing card. Razor-sharp at any size, no raster assets;
 * pip layouts and suit glyphs are drawn here (public domain shapes).
 * Width is controlled by the parent (className); aspect ratio is fixed.
 */

export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs'
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K'

export interface PlayingCardProps {
  rank?: Rank
  suit?: Suit
  /** Printed joker face (takes precedence over rank/suit). */
  joker?: boolean
  faceDown?: boolean
  selected?: boolean
  disabled?: boolean
  onTap?: () => void
  className?: string
  /** Accessible label; defaults to "rank of suit" or "face-down card". */
  label?: string
}

const INK = '#2a241c'
const RED = '#b3402e'

const SUIT_COLOR: Record<Suit, string> = {
  spades: INK,
  clubs: INK,
  hearts: RED,
  diamonds: RED,
}

// Glyphs are drawn centered on (0,0) in a ~72-unit box and scaled per use.
function SuitGlyph({
  suit,
  x,
  y,
  size,
  inverted = false,
}: {
  suit: Suit
  x: number
  y: number
  size: number
  inverted?: boolean
}) {
  const s = size / 72
  const transform = `translate(${x} ${y}) scale(${s})${inverted ? ' rotate(180)' : ''}`
  const fill = SUIT_COLOR[suit]
  switch (suit) {
    case 'hearts':
      return (
        <path
          transform={transform}
          fill={fill}
          d="M0 32 C -4 22 -14 14 -22 7 C -34 -3 -34 -22 -20 -27 C -10 -30 -3 -24 0 -16 C 3 -24 10 -30 20 -27 C 34 -22 34 -3 22 7 C 14 14 4 22 0 32 Z"
        />
      )
    case 'diamonds':
      return (
        <path
          transform={transform}
          fill={fill}
          d="M0 -33 C 7 -20 16 -8 25 0 C 16 8 7 20 0 33 C -7 20 -16 8 -25 0 C -16 -8 -7 -20 0 -33 Z"
        />
      )
    case 'spades':
      return (
        <g transform={transform} fill={fill}>
          <path d="M0 -32 C 8 -21 28 -7 28 7 C 28 21 12 25 4 15 C 4 15 4 18 4 20 L -4 20 C -4 18 -4 15 -4 15 C -12 25 -28 21 -28 7 C -28 -7 -8 -21 0 -32 Z" />
          <path d="M -11 33 C -5 28 -3 22 -3 15 L 3 15 C 3 22 5 28 11 33 Z" />
        </g>
      )
    case 'clubs':
      return (
        <g transform={transform} fill={fill}>
          <circle cx="0" cy="-15" r="13.5" />
          <circle cx="-13" cy="6" r="13.5" />
          <circle cx="13" cy="6" r="13.5" />
          <rect x="-4" y="-8" width="8" height="16" />
          <path d="M -11 33 C -5 28 -3 22 -3 14 L 3 14 C 3 22 5 28 11 33 Z" />
        </g>
      )
  }
}

// Pip positions for number cards, viewBox 240x336. y > 168 renders inverted,
// like a physical card.
const L = 78
const C = 120
const R = 162
const PIPS: Partial<Record<Rank, ReadonlyArray<readonly [number, number]>>> = {
  '2': [
    [C, 88],
    [C, 248],
  ],
  '3': [
    [C, 88],
    [C, 168],
    [C, 248],
  ],
  '4': [
    [L, 88],
    [R, 88],
    [L, 248],
    [R, 248],
  ],
  '5': [
    [L, 88],
    [R, 88],
    [C, 168],
    [L, 248],
    [R, 248],
  ],
  '6': [
    [L, 88],
    [R, 88],
    [L, 168],
    [R, 168],
    [L, 248],
    [R, 248],
  ],
  '7': [
    [L, 88],
    [R, 88],
    [C, 128],
    [L, 168],
    [R, 168],
    [L, 248],
    [R, 248],
  ],
  '8': [
    [L, 88],
    [R, 88],
    [C, 128],
    [L, 168],
    [R, 168],
    [C, 208],
    [L, 248],
    [R, 248],
  ],
  '9': [
    [L, 88],
    [R, 88],
    [L, 141],
    [R, 141],
    [C, 168],
    [L, 195],
    [R, 195],
    [L, 248],
    [R, 248],
  ],
  '10': [
    [L, 88],
    [R, 88],
    [C, 114],
    [L, 141],
    [R, 141],
    [L, 195],
    [R, 195],
    [C, 222],
    [L, 248],
    [R, 248],
  ],
}

function CardFace({ rank, suit }: { rank: Rank; suit: Suit }) {
  const color = SUIT_COLOR[suit]
  const isCourt = rank === 'J' || rank === 'Q' || rank === 'K'
  const indexFontSize = rank === '10' ? 34 : 40

  return (
    <>
      {/* corner indices, mirrored bottom-right */}
      {[false, true].map((flip) => (
        <g key={flip ? 'br' : 'tl'} transform={flip ? 'rotate(180 120 168)' : undefined}>
          <text
            x={33}
            y={52}
            textAnchor="middle"
            fontSize={indexFontSize}
            fontWeight={600}
            fill={color}
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {rank}
          </text>
          <SuitGlyph suit={suit} x={33} y={78} size={26} />
        </g>
      ))}

      {rank === 'A' && <SuitGlyph suit={suit} x={C} y={168} size={96} />}

      {isCourt && (
        <>
          <rect
            x={62}
            y={100}
            width={116}
            height={136}
            rx={12}
            fill="none"
            stroke={color}
            strokeWidth={2.5}
            opacity={0.55}
          />
          <text
            x={C}
            y={172}
            textAnchor="middle"
            fontSize={72}
            fontWeight={600}
            fill={color}
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {rank}
          </text>
          <SuitGlyph suit={suit} x={C} y={204} size={34} />
        </>
      )}

      {PIPS[rank]?.map(([x, y], i) => (
        <SuitGlyph key={i} suit={suit} x={x} y={y} size={44} inverted={y > 168} />
      ))}
    </>
  )
}

function JokerFace() {
  // Jester hat from game-icons.net (CC BY 3.0, via react-icons/gi) —
  // nested <svg> elements position like any SVG child.
  return (
    <>
      {[false, true].map((flip) => (
        <g key={flip ? 'br' : 'tl'} transform={flip ? 'rotate(180 120 168)' : undefined}>
          <GiJesterHat x={14} y={34} width={40} height={40} color="#b3502e" aria-hidden />
        </g>
      ))}
      <circle cx={120} cy={150} r={72} fill="#b3502e" opacity={0.09} />
      <GiJesterHat x={56} y={86} width={128} height={128} color="#b3502e" aria-hidden />
      <text
        x={120}
        y={262}
        textAnchor="middle"
        fontSize={28}
        fontWeight={600}
        letterSpacing={7}
        fill="#b3502e"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        JOKER
      </text>
    </>
  )
}

function CardBack({ patternId }: { patternId: string }) {
  return (
    <>
      <rect x={6} y={6} width={228} height={324} rx={16} fill="#33604f" />
      <rect
        x={18}
        y={18}
        width={204}
        height={300}
        rx={10}
        fill={`url(#${patternId})`}
        stroke="#c9a24b"
        strokeWidth={2}
        opacity={0.9}
      />
      <circle cx={120} cy={168} r={26} fill="#33604f" stroke="#c9a24b" strokeWidth={1.5} />
      <circle cx={120} cy={168} r={5} fill="#c9a24b" />
    </>
  )
}

export function PlayingCard({
  rank,
  suit,
  joker = false,
  faceDown = false,
  selected = false,
  disabled = false,
  onTap,
  className = '',
  label,
}: PlayingCardProps) {
  const patternId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const tap = useTap(onTap, disabled)
  const showFace = !faceDown && !joker && rank && suit

  const ariaLabel =
    label ??
    (faceDown ? 'face-down card' : joker ? 'joker' : showFace ? `${rank} of ${suit}` : 'card')

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={selected}
      disabled={disabled && !selected}
      {...tap}
      className={`touch-card focus-visible:ring-accent relative block aspect-[5/7] rounded-[9%] transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:outline-none ${
        selected ? 'shadow-lift -translate-y-3' : 'shadow-card'
      } ${onTap && !disabled ? 'cursor-pointer' : ''} ${className}`}
    >
      <svg viewBox="0 0 240 336" className="block h-full w-full" aria-hidden="true">
        <defs>
          <pattern
            id={patternId}
            width={24}
            height={24}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width={24} height={24} fill="#2c5545" />
            <circle cx={12} cy={12} r={2} fill="#c9a24b" opacity={0.55} />
            <rect x={11} y={0} width={2} height={24} fill="#264c3d" />
          </pattern>
        </defs>
        <rect
          x={2}
          y={2}
          width={236}
          height={332}
          rx={20}
          fill="#fdfbf4"
          stroke="rgba(42,36,28,0.16)"
          strokeWidth={2}
        />
        {faceDown ? (
          <CardBack patternId={patternId} />
        ) : joker ? (
          <JokerFace />
        ) : showFace ? (
          <CardFace rank={rank} suit={suit} />
        ) : null}
      </svg>
    </button>
  )
}
