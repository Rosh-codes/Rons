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

/** Card-back palettes — each game picks one so tables differ at a glance. */
export type CardBackVariant = 'emerald' | 'terracotta'

export interface PlayingCardProps {
  rank?: Rank
  suit?: Suit
  /** Printed joker face (takes precedence over rank/suit). */
  joker?: boolean
  faceDown?: boolean
  /** Which back design to show when faceDown (default: the emerald back). */
  backVariant?: CardBackVariant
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

// A full-body jester figure drawn as vector art, centered on (0,0) in a
// ~140-unit-wide box, scaled and positioned per use.
function Jester({ x, y, size }: { x: number; y: number; size: number }) {
  const s = size / 140
  const gold = '#c9a24b'
  const red = '#b3402e'
  const green = '#33604f'
  const ink = '#2a241c'
  const skin = '#f0d3ae'
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {/* three-pointed jester hat with bells */}
      <path
        d="M0 -96 C -14 -90 -28 -82 -40 -70 C -52 -76 -64 -74 -60 -60 L -44 -44 C -30 -58 -14 -66 0 -68 C 14 -66 30 -58 44 -44 L 60 -60 C 64 -74 52 -76 40 -70 C 28 -82 14 -90 0 -96 Z"
        fill={red}
      />
      <path
        d="M0 -96 C 0 -68 0 -68 0 -68 C 14 -66 30 -58 44 -44 L 60 -60 C 64 -74 52 -76 40 -70 C 28 -82 14 -90 0 -96 Z"
        fill={green}
      />
      <path d="M-6 -96 L6 -96 L4 -78 L-4 -78 Z" fill={gold} />
      <circle cx={0} cy={-100} r={7} fill={gold} stroke={ink} strokeWidth={1.2} />
      <circle cx={-62} cy={-58} r={7} fill={gold} stroke={ink} strokeWidth={1.2} />
      <circle cx={62} cy={-58} r={7} fill={gold} stroke={ink} strokeWidth={1.2} />
      {/* face */}
      <circle cx={0} cy={-42} r={26} fill={skin} stroke={ink} strokeWidth={1.5} />
      <path
        d="M-40 -46 C -30 -66 30 -66 40 -46 C 30 -54 -30 -54 -40 -46 Z"
        fill={ink}
        opacity={0.12}
      />
      <circle cx={-9} cy={-46} r={3.4} fill={ink} />
      <circle cx={9} cy={-46} r={3.4} fill={ink} />
      <path
        d="M-11 -30 C -4 -24 4 -24 11 -30"
        fill="none"
        stroke={red}
        strokeWidth={3}
        strokeLinecap="round"
      />
      {/* frilled collar */}
      <path
        d="M-46 -18 C -30 -34 30 -34 46 -18 C 34 -12 22 -18 12 -12 C 4 -18 -4 -18 -12 -12 C -22 -18 -34 -12 -46 -18 Z"
        fill={gold}
        stroke={ink}
        strokeWidth={1.2}
      />
      {/* harlequin diamond tunic */}
      <path
        d="M-42 -14 C -20 8 20 8 42 -14 L 34 70 C 12 82 -12 82 -34 70 Z"
        fill="#fdfbf4"
        stroke={ink}
        strokeWidth={1.5}
      />
      <path d="M0 -6 L20 24 L0 54 L-20 24 Z" fill={red} />
      <path d="M-32 12 L-16 30 L-30 52 L-40 34 Z" fill={green} />
      <path d="M32 12 L16 30 L30 52 L40 34 Z" fill={green} />
      <path d="M0 42 L14 60 L0 76 L-14 60 Z" fill={red} />
    </g>
  )
}

function JokerFace() {
  const gold = '#c9a24b'
  const red = '#b3402e'
  return (
    <>
      {/* decorative inner frame */}
      <rect
        x={16}
        y={16}
        width={208}
        height={304}
        rx={14}
        fill="none"
        stroke={gold}
        strokeWidth={2}
        opacity={0.7}
      />
      {/* corner jester heads */}
      {[false, true].map((flip) => (
        <g key={flip ? 'br' : 'tl'} transform={flip ? 'rotate(180 120 168)' : undefined}>
          <GiJesterHat x={16} y={32} width={38} height={38} color={red} aria-hidden />
        </g>
      ))}
      {/* soft radial spotlight behind the jester */}
      <circle cx={120} cy={150} r={92} fill={red} opacity={0.06} />
      <Jester x={120} y={148} size={200} />
      {/* nameplate */}
      <rect x={54} y={244} width={132} height={40} rx={20} fill={red} opacity={0.1} />
      <text
        x={120}
        y={271}
        textAnchor="middle"
        fontSize={26}
        fontWeight={700}
        letterSpacing={7}
        fill={red}
        style={{ fontFamily: 'var(--font-display)' }}
      >
        JOKER
      </text>
    </>
  )
}

interface BackTheme {
  base: string
  tile: string
  stripe: string
  accent: string
  motif: 'dot' | 'diamond'
}

// Shades derived from the design tokens (table green / terracotta accent).
const BACK_THEMES: Record<CardBackVariant, BackTheme> = {
  emerald: { base: '#33604f', tile: '#2c5545', stripe: '#264c3d', accent: '#c9a24b', motif: 'dot' },
  terracotta: {
    base: '#8f3d20',
    tile: '#a34527',
    stripe: '#7d3419',
    accent: '#c9a24b',
    motif: 'diamond',
  },
}

function CardBack({ patternId, theme }: { patternId: string; theme: BackTheme }) {
  return (
    <>
      <rect x={6} y={6} width={228} height={324} rx={16} fill={theme.base} />
      <rect
        x={18}
        y={18}
        width={204}
        height={300}
        rx={10}
        fill={`url(#${patternId})`}
        stroke={theme.accent}
        strokeWidth={2}
        opacity={0.9}
      />
      <circle cx={120} cy={168} r={26} fill={theme.base} stroke={theme.accent} strokeWidth={1.5} />
      <circle cx={120} cy={168} r={5} fill={theme.accent} />
    </>
  )
}

export function PlayingCard({
  rank,
  suit,
  joker = false,
  faceDown = false,
  backVariant = 'emerald',
  selected = false,
  disabled = false,
  onTap,
  className = '',
  label,
}: PlayingCardProps) {
  const patternId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const tap = useTap(onTap, disabled)
  const showFace = !faceDown && !joker && rank && suit
  const backTheme = BACK_THEMES[backVariant]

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
            <rect width={24} height={24} fill={backTheme.tile} />
            {backTheme.motif === 'dot' ? (
              <circle cx={12} cy={12} r={2} fill={backTheme.accent} opacity={0.55} />
            ) : (
              <rect
                x={9}
                y={9}
                width={6}
                height={6}
                fill={backTheme.accent}
                opacity={0.5}
                transform="rotate(45 12 12)"
              />
            )}
            <rect x={11} y={0} width={2} height={24} fill={backTheme.stripe} />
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
          <CardBack patternId={patternId} theme={backTheme} />
        ) : joker ? (
          <JokerFace />
        ) : showFace ? (
          <CardFace rank={rank} suit={suit} />
        ) : null}
      </svg>
    </button>
  )
}
