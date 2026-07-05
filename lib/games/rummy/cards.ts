/**
 * Card model for Indian Rummy. A card is fully described by its id string,
 * so game state stores only ids:
 *
 *   natural: "<rank><suit>.<copy>"  e.g. "AS.0", "10H.1"  (two decks -> copy 0/1)
 *   printed joker: "JOK.<n>"        (two per deck -> 4 total)
 */

export const SUITS = ['S', 'H', 'D', 'C'] as const
export type RummySuit = (typeof SUITS)[number]

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
export type RummyRank = (typeof RANKS)[number]

export interface DecodedCard {
  printed: boolean
  rank: RummyRank | null // null for printed jokers
  suit: RummySuit | null
}

const NUM_DECKS = 2
const PRINTED_JOKERS_PER_DECK = 2

export function decodeCard(id: string): DecodedCard {
  if (id.startsWith('JOK.')) return { printed: true, rank: null, suit: null }
  const dot = id.indexOf('.')
  const face = dot === -1 ? id : id.slice(0, dot)
  const rank = face.slice(0, -1) as RummyRank
  const suit = face.slice(-1) as RummySuit
  if (!RANKS.includes(rank) || !SUITS.includes(suit)) {
    throw new Error(`Malformed card id: ${id}`)
  }
  return { printed: false, rank, suit }
}

/** All 108 card ids: 2 full decks + 4 printed jokers. */
export function buildDeck(): string[] {
  const ids: string[] = []
  for (let copy = 0; copy < NUM_DECKS; copy++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) ids.push(`${rank}${suit}.${copy}`)
    }
  }
  for (let j = 0; j < NUM_DECKS * PRINTED_JOKERS_PER_DECK; j++) ids.push(`JOK.${j}`)
  return ids
}

/** A=1 (low). Ace-high (14) is handled where sequences are checked. */
export function rankValue(rank: RummyRank): number {
  return RANKS.indexOf(rank) + 1
}

/** Jokers count 0; face cards and aces 10; pips their number. */
export function cardPoints(id: string, wildRank: RummyRank | null): number {
  const c = decodeCard(id)
  if (c.printed || c.rank === wildRank) return 0
  if (c.rank === 'A' || c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') return 10
  return rankValue(c.rank!)
}

/** Printed jokers and every card of the wild rank act as jokers. */
export function isJokerish(id: string, wildRank: RummyRank | null): boolean {
  const c = decodeCard(id)
  return c.printed || (wildRank !== null && c.rank === wildRank)
}
