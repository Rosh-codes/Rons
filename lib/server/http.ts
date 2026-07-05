import 'server-only'
import { ZodError } from 'zod'
import { ApiError } from '@/lib/core/errors'

/** Uniform error mapping for route handlers. */
export async function handleApi(fn: () => Promise<unknown>): Promise<Response> {
  try {
    const data = await fn()
    return Response.json(data ?? { ok: true })
  } catch (err) {
    if (err instanceof ApiError) {
      return Response.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof ZodError) {
      return Response.json({ error: 'Invalid request body' }, { status: 400 })
    }
    console.error('[api] unhandled error', err)
    return Response.json({ error: 'Internal error' }, { status: 500 })
  }
}
