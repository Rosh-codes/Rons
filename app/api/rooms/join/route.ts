import { z } from 'zod'
import { requireUser } from '@/lib/server/auth'
import { handleApi } from '@/lib/server/http'
import { joinRoom } from '@/lib/server/rooms'

const bodySchema = z.object({
  code: z.string().trim().min(4).max(8),
  displayName: z.string().trim().min(1).max(24),
})

export async function POST(req: Request): Promise<Response> {
  return handleApi(async () => {
    const { userId } = await requireUser(req)
    const body = bodySchema.parse(await req.json())
    return joinRoom({ userId, ...body })
  })
}
