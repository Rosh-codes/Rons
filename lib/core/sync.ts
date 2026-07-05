'use client'

import { useEffect } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { z } from 'zod'
import { getSupabaseBrowser } from '@/lib/db/supabase-browser'
import { ensureSession } from './session'
import { useRoomStore } from './store'
import type { GameResult, PlayerInfo, RoomInfo, RoomStatus } from './types'

/**
 * Realtime sync for a room. Transport decision (why postgres_changes, not
 * broadcast): the server materializes a per-player REDACTED view row in
 * player_states, and Realtime applies RLS per subscriber — so each client
 * can only ever receive its own view. A broadcast channel would send one
 * payload to everyone, forcing redaction onto the client, which is exactly
 * the leak we must prevent.
 *
 * Reconnect strategy: realtime events are treated as pokes with payloads,
 * but the source of truth is always a fresh RLS-guarded SELECT. On every
 * (re)subscribe, tab-foreground, or network-online we refetch everything,
 * so missed events while a phone was asleep can never leave us stale.
 */

const resultSchema = z
  .union([z.object({ winnerId: z.string() }), z.object({ draw: z.literal(true) })])
  .nullable()

const roomRowSchema = z.object({
  id: z.string(),
  code: z.string(),
  game_type: z.string(),
  status: z.enum(['lobby', 'playing', 'finished']),
  current_turn: z.number().nullable(),
  result: z.unknown(),
})

const playerRowSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  display_name: z.string(),
  seat: z.number(),
  connected: z.boolean(),
  wants_rematch: z.boolean(),
})

const viewRowSchema = z.object({
  user_id: z.string(),
  view: z.unknown(),
  version: z.number(),
})

function toRoomInfo(row: z.infer<typeof roomRowSchema>): RoomInfo {
  const parsedResult = resultSchema.safeParse(row.result)
  return {
    id: row.id,
    code: row.code,
    gameType: row.game_type,
    status: row.status as RoomStatus,
    currentTurn: row.current_turn,
    result: (parsedResult.success ? parsedResult.data : null) as GameResult | null,
  }
}

function toPlayerInfo(row: z.infer<typeof playerRowSchema>): PlayerInfo {
  return {
    id: row.id,
    displayName: row.display_name,
    seat: row.seat,
    connected: row.connected,
    wantsRematch: row.wants_rematch,
  }
}

export function useRoomSync(roomId: string): void {
  useEffect(() => {
    const sb = getSupabaseBrowser()
    const store = useRoomStore.getState()
    store.reset()

    let disposed = false
    let channel: RealtimeChannel | null = null
    let uid: string | null = null

    async function fetchAll(): Promise<void> {
      if (!uid) return
      const [roomRes, playersRes, viewRes] = await Promise.all([
        sb.from('rooms').select('*').eq('id', roomId).maybeSingle(),
        sb.from('players').select('*').eq('room_id', roomId).order('seat'),
        sb
          .from('player_states')
          .select('user_id, view, version')
          .eq('room_id', roomId)
          .eq('user_id', uid)
          .maybeSingle(),
      ])
      if (disposed) return

      // RLS returns nothing (not an error) when we're not a member.
      const roomRow = roomRes.data ? roomRowSchema.safeParse(roomRes.data) : null
      if (!roomRow?.success) {
        store.setNotMember(true)
        return
      }
      store.setNotMember(false)
      store.setRoom(toRoomInfo(roomRow.data))

      const players = (playersRes.data ?? [])
        .map((r) => playerRowSchema.safeParse(r))
        .flatMap((p) => (p.success ? [p.data] : []))
      const mine = players.find((p) => p.user_id === uid)
      store.setPlayers(players.map(toPlayerInfo), mine?.id ?? null)

      if (viewRes.data) {
        const parsed = viewRowSchema.safeParse(viewRes.data)
        if (parsed.success) store.setView(parsed.data.view, parsed.data.version)
      }
    }

    function handleViewPayload(record: unknown): void {
      const parsed = viewRowSchema.safeParse(record)
      if (!parsed.success) return
      // RLS guarantees we only receive our own rows; if this ever fires the
      // security model is broken — surface it loudly instead of hiding it.
      if (parsed.data.user_id !== uid) {
        console.error('[sync] SECURITY: received a player_states row for another user')
        return
      }
      store.setView(parsed.data.view, parsed.data.version)
    }

    function subscribe(): void {
      if (disposed) return
      channel = sb
        .channel(`room:${roomId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
          (payload) => {
            const parsed = roomRowSchema.safeParse(payload.new)
            if (parsed.success) store.setRoom(toRoomInfo(parsed.data))
          },
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` },
          () => {
            // Roster changes are rare; a full refetch keeps ordering and
            // membership handling in one place.
            void fetchAll()
          },
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'player_states', filter: `room_id=eq.${roomId}` },
          (payload) => handleViewPayload(payload.new),
        )
        .on('presence', { event: 'sync' }, () => {
          if (!channel) return
          const present = Object.values(channel.presenceState())
            .flat()
            .map((meta) => (meta as { playerId?: string }).playerId)
            .filter((id): id is string => typeof id === 'string')
          store.setPresent([...new Set(present)])
        })
        .subscribe((status) => {
          if (disposed) return
          if (status === 'SUBSCRIBED') {
            store.setConnection('live')
            // Close the gap between fetch and subscribe (and after any
            // reconnect): refetch, then announce presence.
            void fetchAll().then(() => {
              const meId = useRoomStore.getState().myPlayerId
              if (meId && channel) void channel.track({ playerId: meId })
            })
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            store.setConnection('reconnecting')
          }
        })
    }

    async function init(): Promise<void> {
      const session = await ensureSession()
      if (disposed) return
      uid = session.user.id
      // Realtime needs the user's JWT so postgres_changes RLS checks run as
      // this user (and not as an anonymous connection that sees nothing).
      await sb.realtime.setAuth(session.access_token)
      await fetchAll()
      subscribe()
    }

    // Keep realtime's JWT fresh across token refreshes.
    const { data: authSub } = sb.auth.onAuthStateChange((_event, session) => {
      if (session) void sb.realtime.setAuth(session.access_token)
    })

    const revive = () => {
      if (disposed) return
      void fetchAll()
      // Mobile browsers kill sockets in background tabs. supabase-js rejoins
      // on its own, but if the channel died for good, rebuild it.
      if (channel && channel.state !== 'joined' && channel.state !== 'joining') {
        void sb.removeChannel(channel)
        channel = null
        store.setConnection('reconnecting')
        subscribe()
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') revive()
    }

    window.addEventListener('online', revive)
    document.addEventListener('visibilitychange', onVisibility)

    void init().catch((err) => {
      if (!disposed) {
        console.error('[sync] init failed', err)
        store.setConnection('reconnecting')
      }
    })

    return () => {
      disposed = true
      authSub.subscription.unsubscribe()
      window.removeEventListener('online', revive)
      document.removeEventListener('visibilitychange', onVisibility)
      if (channel) void sb.removeChannel(channel)
    }
  }, [roomId])
}
