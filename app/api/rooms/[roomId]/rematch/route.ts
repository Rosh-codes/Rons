import { requireUser } from '@/lib/server/auth'
import { handleApi } from '@/lib/server/http'
import { rematch } from '@/lib/server/rooms'

export async function POST(
  req: Request,
  ctx: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  return handleApi(async () => {
    const { userId } = await requireUser(req)
    const { roomId } = await ctx.params
    return rematch({ userId, roomId })
  })
}
