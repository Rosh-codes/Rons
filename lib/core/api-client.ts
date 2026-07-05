import { ensureSession } from './session'

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiClientError'
  }
}

async function authedPost<T>(path: string, body?: unknown): Promise<T> {
  const session = await ensureSession()
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify(body ?? {}),
  })
  const json: unknown = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message =
      typeof json === 'object' && json !== null && 'error' in json
        ? String((json as { error: unknown }).error)
        : `Request failed (${res.status})`
    throw new ApiClientError(res.status, message)
  }
  return json as T
}

export function createRoom(input: { gameType: string; displayName: string }) {
  return authedPost<{ roomId: string; code: string }>('/api/rooms', input)
}

export function joinRoom(input: { code: string; displayName: string }) {
  return authedPost<{ roomId: string; rejoined: boolean }>('/api/rooms/join', input)
}

export function startGame(roomId: string) {
  return authedPost<{ ok: true }>(`/api/rooms/${roomId}/start`)
}

export function submitMove(roomId: string, move: Record<string, unknown>) {
  // The server returns the caller's fresh redacted view so the UI can apply
  // it immediately instead of waiting for the realtime echo.
  return authedPost<{ view?: unknown; version?: number }>(`/api/rooms/${roomId}/move`, { move })
}

export function requestRematch(roomId: string) {
  return authedPost<{ started: boolean; ready: number; total: number }>(
    `/api/rooms/${roomId}/rematch`,
  )
}

export function requestEndGame(roomId: string) {
  return authedPost<{ ok: true }>(`/api/rooms/${roomId}/end`)
}
