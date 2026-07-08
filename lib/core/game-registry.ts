import type { ComponentType } from 'react'
import type { AnyGameEngine, GameEngine, MoveEnvelope, PlayerViewBase } from './types'
import type { BoardProps } from './board-props'
import { caboEngine } from '@/lib/games/cabo/engine'
import { dummyEngine } from '@/lib/games/dummy/engine'
import { rummyEngine } from '@/lib/games/rummy/engine'

/**
 * THE ONLY FILE that maps a game type to its implementation.
 *
 * Adding a game = implement GameEngine + a Board component, then add one
 * entry here. Nothing else in /lib/core, /app, or /components may branch
 * on a game type.
 *
 * `loadBoard` is a lazy dynamic import on purpose: server route handlers
 * import this registry for engines, and we don't want React board code
 * pulled into the API bundles (and boards stay code-split per game on the
 * client).
 */

export interface GameDefinition {
  engine: AnyGameEngine
  displayName: string
  tagline: string
  loadBoard: () => Promise<{ default: ComponentType<BoardProps> }>
}

/**
 * Erases an engine's concrete State/Move/View types for the plumbing,
 * which treats them as opaque JSON. Safe because every value crossing this
 * boundary re-enters the engine through deserializeState/applyMove, both of
 * which Zod-validate at runtime.
 */
function erase<S, M extends MoveEnvelope, V extends PlayerViewBase>(
  engine: GameEngine<S, M, V>,
): AnyGameEngine {
  return engine as unknown as AnyGameEngine
}

const registry: Record<string, GameDefinition> = {
  [rummyEngine.gameType]: {
    engine: erase(rummyEngine),
    displayName: 'Indian Rummy',
    tagline: '13 cards, two sequences (one pure), first valid show wins.',
    loadBoard: () => import('@/lib/games/rummy/RummyBoard'),
  },
  [caboEngine.gameType]: {
    engine: erase(caboEngine),
    displayName: 'Cabo',
    tagline: 'Four face-down cards, sharp memory — lowest hand wins the Kaboo.',
    loadBoard: () => import('@/lib/games/cabo/CaboBoard'),
  },
  [dummyEngine.gameType]: {
    engine: erase(dummyEngine),
    displayName: 'Tap Race',
    tagline: 'A silly sprint to 10 taps — with one secret boost card.',
    loadBoard: () => import('@/lib/games/dummy/DummyBoard'),
  },
}

export function getGameDefinition(gameType: string): GameDefinition {
  const def = registry[gameType]
  if (!def) throw new Error(`Unknown game type: ${gameType}`)
  return def
}

export function listGames(): Array<
  { gameType: string } & Omit<GameDefinition, 'engine' | 'loadBoard'> & {
      minPlayers: number
      maxPlayers: number
    }
> {
  return Object.entries(registry).map(([gameType, def]) => ({
    gameType,
    displayName: def.displayName,
    tagline: def.tagline,
    minPlayers: def.engine.minPlayers,
    maxPlayers: def.engine.maxPlayers,
  }))
}
