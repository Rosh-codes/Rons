import { z } from 'zod'
import { requireUser } from '@/lib/server/auth'
import { handleApi } from '@/lib/server/http'
import { applyPlayerMove } from '@/lib/server/rooms'

// The move payload is opaque to core — the engine Zod-validates it. We only
// require "some JSON object" here so we can stamp the caller's playerId.
const bodySchema = z.object({
  move: z.record(z.unknown()),
})

export async function POST(
  req: Request,
  ctx: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  return handleApi(async () => {
    const { userId } = await requireUser(req)
    const { roomId } = await ctx.params
    const body = bodySchema.parse(await req.json())
    return applyPlayerMove({ userId, roomId, move: body.move })
  })
}
