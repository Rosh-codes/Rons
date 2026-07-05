/**
 * Hand-written Supabase schema types (kept deliberately small; regenerate
 * with `supabase gen types` later if the schema grows). Must stay in sync
 * with /supabase/migrations.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export interface Database {
  public: {
    Tables: {
      rooms: {
        Row: {
          id: string
          code: string
          game_type: string
          status: string
          current_turn: number | null
          result: Json | null
          created_at: string
        }
        Insert: {
          id?: string
          code: string
          game_type: string
          status?: string
          current_turn?: number | null
          result?: Json | null
          created_at?: string
        }
        Update: {
          id?: string
          code?: string
          game_type?: string
          status?: string
          current_turn?: number | null
          result?: Json | null
          created_at?: string
        }
        Relationships: []
      }
      players: {
        Row: {
          id: string
          room_id: string
          user_id: string
          display_name: string
          seat: number
          connected: boolean
          wants_rematch: boolean
          last_seen: string
          created_at: string
        }
        Insert: {
          id?: string
          room_id: string
          user_id: string
          display_name: string
          seat: number
          connected?: boolean
          wants_rematch?: boolean
          last_seen?: string
          created_at?: string
        }
        Update: {
          id?: string
          room_id?: string
          user_id?: string
          display_name?: string
          seat?: number
          connected?: boolean
          wants_rematch?: boolean
          last_seen?: string
          created_at?: string
        }
        Relationships: []
      }
      game_states: {
        Row: {
          room_id: string
          state: Json
          seed: string
          version: number
          updated_at: string
        }
        Insert: {
          room_id: string
          state: Json
          seed: string
          version?: number
          updated_at?: string
        }
        Update: {
          room_id?: string
          state?: Json
          seed?: string
          version?: number
          updated_at?: string
        }
        Relationships: []
      }
      player_states: {
        Row: {
          room_id: string
          player_id: string
          user_id: string
          view: Json
          version: number
          updated_at: string
        }
        Insert: {
          room_id: string
          player_id: string
          user_id: string
          view: Json
          version: number
          updated_at?: string
        }
        Update: {
          room_id?: string
          player_id?: string
          user_id?: string
          view?: Json
          version?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: {
      is_room_member: {
        Args: { p_room_id: string }
        Returns: boolean
      }
      commit_move: {
        Args: {
          p_room_id: string
          p_expected_version: number | null
          p_state: Json
          p_seed: string
          p_views: Json
          p_current_turn: number | null
          p_status: string
          p_result: Json | null
        }
        Returns: number | null
      }
    }
    Enums: Record<string, never>
    CompositeTypes: Record<string, never>
  }
}
