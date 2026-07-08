/**
 * Card model for Cabo: ONE standard 52-card deck, no jokers. A card is fully
 * described by its id "<rank><suit>" (e.g. "AS", "10H", "KD"); ids are unique
 * within the deck, so game state stores only ids.
 */

export const SUITS = ['S', 'H', 'D', 'C'] as const
export type CaboSuit = (typeof SUITS)[number]

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
export type CaboRank = (typeof RANKS)[number]

export interface DecodedCaboCard {
  rank: CaboRank
  suit: CaboSuit
}

export function decodeCard(id: string): DecodedCaboCard {
  const rank = id.slice(0, -1) as CaboRank
  const suit = id.slice(-1) as CaboSuit
  if (!RANKS.includes(rank) || !SUITS.includes(suit)) {
    throw new Error(`Malformed card id: ${id}`)
  }
  return { rank, suit }
}

/** All 52 card ids. */
export function buildDeck(): string[] {
  const ids: string[] = []
  for (const suit of SUITS) {
    for (const rank of RANKS) ids.push(`${rank}${suit}`)
  }
  return ids
}

/** Kaboo scoring: Ace 1 (lowest), pips face value, J 11, Q 12, K 13. */
export function cardValue(id: string): number {
  return RANKS.indexOf(decodeCard(id).rank) + 1
}

export type CaboPower = 'peekOwn' | 'peekOther' | 'blindSwap' | 'king'

/**
 * The power a rank triggers when a card drawn FROM THE STOCK is discarded
 * unused. Powers never fire when a card is swapped into a hand, and never
 * when the (already public) top discard is taken and thrown straight back —
 * otherwise one Jack on the pile would grant an endless swap loop.
 */
export function powerOf(id: string): CaboPower | null {
  switch (decodeCard(id).rank) {
    case '7':
    case '8':
      return 'peekOwn'
    case '9':
    case '10':
      return 'peekOther'
    case 'J':
    case 'Q':
      return 'blindSwap'
    case 'K':
      return 'king'
    default:
      return null
  }
}
