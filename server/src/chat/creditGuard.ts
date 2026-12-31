import { TRPCError } from '@trpc/server'
import { getCreditBalance } from '../db/index.js'

/**
 * The chat turn's credit guard: a user with no credit left is refused with
 * 403 `INSUFFICIENT_CREDITS`. Every caller runs it before its first write, so
 * a refused turn leaves nothing behind — no turn record on a send, and no
 * branch node, annotation or branch event on a branch follow-up.
 */
export const assertChatTurnCreditsOrThrow = async (userId: string): Promise<void> => {
  const balance = await getCreditBalance(userId)
  if (balance <= 0) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'INSUFFICIENT_CREDITS' })
  }
}
