import { create } from 'zustand'
import type { PlayerInfo, RoomInfo } from './types'

export type ConnectionState = 'connecting' | 'live' | 'reconnecting'

/**
 * Client session state for the room the user is currently in. Populated
 * only by the sync layer (initial fetch + realtime); the UI treats it as
 * read-only truth from the server. Game-blind: `view` is opaque here.
 */
interface RoomSession {
  connection: ConnectionState
  /** True when the room exists but RLS shows us nothing — we're not seated. */
  notMember: boolean
  room: RoomInfo | null
  players: PlayerInfo[]
  myPlayerId: string | null
  /** My redacted view (engine-shaped, opaque to core). */
  view: unknown
  viewVersion: number
  /** playerIds currently on the realtime channel (presence). */
  presentPlayerIds: string[]
  moving: boolean

  setConnection: (c: ConnectionState) => void
  setNotMember: (v: boolean) => void
  setRoom: (room: RoomInfo | null) => void
  setPlayers: (players: PlayerInfo[], myPlayerId: string | null) => void
  /** Ignores stale versions — realtime events can race the initial fetch. */
  setView: (view: unknown, version: number) => void
  setPresent: (playerIds: string[]) => void
  setMoving: (v: boolean) => void
  reset: () => void
}

const initial = {
  connection: 'connecting' as ConnectionState,
  notMember: false,
  room: null,
  players: [],
  myPlayerId: null,
  view: undefined,
  viewVersion: 0,
  presentPlayerIds: [],
  moving: false,
}

export const useRoomStore = create<RoomSession>((set, get) => ({
  ...initial,
  setConnection: (connection) => set({ connection }),
  setNotMember: (notMember) => set({ notMember }),
  setRoom: (room) => set({ room }),
  setPlayers: (players, myPlayerId) => set({ players, myPlayerId }),
  setView: (view, version) => {
    if (version > get().viewVersion) set({ view, viewVersion: version })
  },
  setPresent: (presentPlayerIds) => set({ presentPlayerIds }),
  setMoving: (moving) => set({ moving }),
  reset: () => set({ ...initial }),
}))
