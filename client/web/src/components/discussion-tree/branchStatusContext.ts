import { createContext, useContext } from 'react'
import type { TreeStatus } from '../../types/tree'

/** The status of a node in the open workspace's tree; undefined when the tree does not have it. */
export type BranchStatusLookup = (nodeId: string) => TreeStatus | undefined

/**
 * Lets a highlight, deep inside the annotation layer, colour itself by the
 * status of the branch behind it. The tree owns the statuses, so a merge
 * recolours the highlight with the refetch that redraws the tree. Outside the
 * tree (the e2e harnesses) no status is known and highlights read as open.
 */
export const BranchStatusContext = createContext<BranchStatusLookup>(() => undefined)

export const useBranchStatus = (): BranchStatusLookup => useContext(BranchStatusContext)
