import { hashKey, notifyManager, useQueryClient } from '@tanstack/react-query'
import { getQueryKey } from '@trpc/react-query'
import { useEffect } from 'react'
import { trpc } from '../../trpc'
import { confirmBranchSource, latestUnconfirmedToken } from './followupDrafts'

/**
 * Confirms this reply's unconfirmed branch sources (A11e final review H1) when
 * any load of its annotations lands, not only the refetch right after the
 * failure: with the network down that refetch fails too, and the list comes
 * back on a later one.
 *
 * A load confirms only the failures it started after. The cache's own events
 * say when each load started, which a landed list does not; a list written to
 * the cache by hand (`manual`) is not the server's word and confirms nothing.
 *
 * `onConfirmed` must be stable. It runs when a source was confirmed, since the
 * list itself may not have changed.
 */
export const useConfirmBranchSources = (messageId: string, onConfirmed: () => void): void => {
  const queryClient = useQueryClient()

  useEffect(() => {
    const queryHash = hashKey(getQueryKey(trpc.messageAnnotationsByMessage, { messageId }, 'query'))
    // Null until a load is seen to start: one already running may predate a failure.
    let tokenAtStart: number | null = null

    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.query.queryHash !== queryHash) return
      if (event.action.type === 'fetch') {
        tokenAtStart = latestUnconfirmedToken()
        return
      }
      if (event.action.type !== 'success' || event.action.manual || tokenAtStart === null) return

      const token = tokenAtStart
      const annotations = event.query.state.data as ReadonlyArray<{ id: string }>
      // Queued behind the list's own delivery to React: confirmed any sooner, a row
      // the branch took would be drawn removable until the new list is.
      notifyManager.schedule(() => {
        const confirmed = annotations.filter(({ id }) => confirmBranchSource(id, token))
        if (confirmed.length > 0) onConfirmed()
      })
    })
  }, [queryClient, messageId, onConfirmed])
}
