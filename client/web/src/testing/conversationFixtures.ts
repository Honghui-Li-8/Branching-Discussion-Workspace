import { STRUCTURAL_MESSAGE_TYPES } from '@branching/shared'

import type { BranchFollowupBootstrap } from '../components/discussion-tree/hooks/useDiscussionTreeUiState'
import type { HeldResponse, MergeBackend, MergeFixture, MessageRow } from './mergeFixtures'
import { ROOT_ID } from './mergeFixtures'
import { nodeRow } from './treeFixtures'
import type { Handlers } from './trpcFetch'

// A11d — the conversation-flow seam's server. It sits over A11b's merge
// backend (`createMergeBackend`, imported read-only: its `state` is
// documented as editable) and replaces the two procedures that seam does not
// answer: `conversationSend`, which emulates the server's idempotency-key
// replay, and `branchFollowupStatus`, which answers from a script. The fake
// `EventSource` below is the turn stream for the turns this backend creates.
// Every other procedure is the merge backend's own.

/** The server's answer to a same-key retry whose turn exists without its message. */
export const KEY_SPENT_MESSAGE = 'A turn already exists for this idempotency key.'

export type FollowupStatus = BranchFollowupBootstrap['status']

/** One `branchFollowupStatus` answer. Omitted fields default to the turn's saved follow-up and no error. */
export type FollowupStatusStep = {
  status: FollowupStatus
  userFollowupMessageId?: string | null
  error?: string | null
}

/** Every `conversationSend` call, recorded when it arrives and completed when it is answered. */
export type SendRecord = {
  nodeId: string
  text: string
  idempotencyKey: string
  /** The turn the answer named; null until answered, and for a failed or refused call. */
  turnId: string | null
  /** `pending` while held; `conflict` is the `CONFLICT` answer of a key without its message. */
  outcome: 'pending' | 'created' | 'replayed' | 'conflict' | 'failed'
}

export type StatusScript = {
  /** Appends steps; each poll takes the next one, and the last one repeats. */
  push: (...steps: Array<FollowupStatus | FollowupStatusStep>) => void
  /** How many times the client has asked for this turn's status. */
  polls: () => number
}

export type SeededBranch = {
  nodeId: string
  title: string
  turnId: string
  /** The saved follow-up's id, or null when the server saved none. */
  followupMessageId: string | null
  /** What the annotation layer hands the tree on a confirmed branch. */
  bootstrap: BranchFollowupBootstrap
}

export type SeedBranchOptions = {
  title: string
  followup: string
  /** Whether the server saved the follow-up before answering (the usual case). Default true. */
  saved?: boolean
  /** The bootstrap's own status, as `branchAndSendFollowup` returned it. Default `pending`. */
  status?: FollowupStatus
}

export type ConversationBackend = {
  /** Pass to `trpcFetch`: the merge backend's handlers with the two replaced. */
  handlers: Handlers
  /** The merge backend's live data, which these handlers write too. */
  state: MergeFixture
  /** Every `conversationSend` call in order. */
  sends: SendRecord[]
  /** Holds the next call to `procedure`; the merge backend's procedures go to its own `hold`. */
  hold: (procedure: string) => HeldResponse
  /** Fails the next call to `procedure` with `message`, changing nothing; others as `hold`. */
  failNext: (procedure: string, message: string) => void
  /**
   * The server state a same-key retry cannot recover from: a turn exists for
   * `key` but its user message was never saved. A send with that key answers
   * `CONFLICT` with `KEY_SPENT_MESSAGE` (server `recoverIdempotentConversationTurnReplay`).
   */
  keyWithoutMessage: (key: string) => void
  /** Replaces a turn's status script: `pending` → `processing` → `completed` | `failed`. */
  scriptStatus: (turnId: string, steps: Array<FollowupStatus | FollowupStatusStep>) => StatusScript
  /**
   * Adds a branch of the root as `branchAndSendFollowup` leaves it: the node,
   * its branch-event row and, when `saved`, the follow-up. Its status script
   * starts at the bootstrap's status. Pass the result to the seam's `createBranch`.
   */
  seedBranch: (options: SeedBranchOptions) => SeededBranch
}

const AUTHOR = 'user-1'
/** Persisted ids are UUIDs (the client offers some controls only on those); this range is clear of the merge backend's. */
const messageId = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`
const timestamp = (n: number) => new Date(Date.UTC(2026, 0, 3) + n * 60_000).toISOString()

// ---------------------------------------------------------------------------
// Turn registry: which node a turn's reply lands on. Module-level so the fake
// `EventSource` the hook constructs can reach the backend that made the turn;
// `FakeEventSource.install()` clears it per test.
// ---------------------------------------------------------------------------

type StreamTurn = { nodeId: string; state: MergeFixture }
const streamTurns = new Map<string, StreamTurn>()
let nextRow = 0

const nextMessageId = () => {
  nextRow += 1
  return { id: messageId(nextRow), createdAt: timestamp(nextRow) }
}

const appendRow = (state: MergeFixture, row: Omit<MessageRow, 'id' | 'createdAt' | 'authorUserId'>) => {
  const created: MessageRow = { ...nextMessageId(), authorUserId: AUTHOR, ...row }
  ;(state.messagesByNode[row.nodeId] ??= []).push(created)
  return created
}

export const createConversationBackend = (merge: MergeBackend): ConversationBackend => {
  const { state } = merge
  const sends: SendRecord[] = []
  const turnsByKey = new Map<string, { turnId: string; saved: MessageRow | null }>()
  const scripts = new Map<string, { steps: FollowupStatusStep[]; polls: number }>()
  const savedFollowups = new Map<string, string | null>()
  const holds = new Map<string, Array<Promise<{ ok: true } | { ok: false; message: string }>>>()
  const failures = new Map<string, string[]>()
  let nextTurn = 0

  const newTurn = (nodeId: string, prefix: string) => {
    nextTurn += 1
    const turnId = `${prefix}-${nextTurn}`
    streamTurns.set(turnId, { nodeId, state })
    return turnId
  }

  const asStep = (step: FollowupStatus | FollowupStatusStep): FollowupStatusStep =>
    typeof step === 'string' ? { status: step } : step

  const scriptStatus = (turnId: string, steps: Array<FollowupStatus | FollowupStatusStep>): StatusScript => {
    const script = { steps: steps.map(asStep), polls: 0 }
    scripts.set(turnId, script)
    return {
      push: (...more) => {
        script.steps.push(...more.map(asStep))
      },
      polls: () => script.polls,
    }
  }

  const conversationSend = (record: SendRecord) => {
    const known = turnsByKey.get(record.idempotencyKey)
    if (known && !known.saved) {
      record.outcome = 'conflict'
      throw Object.assign(new Error(KEY_SPENT_MESSAGE), { trpcCode: 'CONFLICT' })
    }
    if (known?.saved) {
      record.turnId = known.turnId
      record.outcome = 'replayed'
      return { turnId: known.turnId, status: 'processing', userMessage: known.saved, assistantMessage: null, error: null }
    }
    const turnId = newTurn(record.nodeId, 'turn-send')
    const saved = appendRow(state, { nodeId: record.nodeId, turnId, role: 'user', content: record.text })
    turnsByKey.set(record.idempotencyKey, { turnId, saved })
    record.turnId = turnId
    record.outcome = 'created'
    return { turnId, status: 'processing', userMessage: saved, assistantMessage: null, error: null }
  }

  const branchFollowupStatus = ({ turnId }: { turnId: string }) => {
    const script = scripts.get(turnId)
    if (!script || script.steps.length === 0) throw new Error(`No status is scripted for turn ${turnId}.`)
    script.polls += 1
    const step = script.steps.length > 1 ? script.steps.shift()! : script.steps[0]
    return {
      turnId,
      status: step.status,
      userFollowupMessageId:
        step.userFollowupMessageId === undefined ? (savedFollowups.get(turnId) ?? null) : step.userFollowupMessageId,
      error: step.error ?? null,
    }
  }

  /** Gates and failures for the two procedures this backend answers, as the merge backend does for its own. */
  const own: Record<string, (input: never) => unknown> = {
    conversationSend: (input: { nodeId: string; text: string; idempotencyKey: string }) => {
      const record: SendRecord = {
        nodeId: input.nodeId,
        text: input.text,
        idempotencyKey: input.idempotencyKey,
        turnId: null,
        outcome: 'pending',
      }
      sends.push(record)
      const answer = () => {
        const failure = failures.get('conversationSend')?.shift()
        if (failure !== undefined) {
          record.outcome = 'failed'
          throw new Error(failure)
        }
        return conversationSend(record)
      }
      const gate = holds.get('conversationSend')?.shift()
      if (!gate) return answer()
      return gate.then((outcome) => {
        if (!outcome.ok) {
          record.outcome = 'failed'
          throw new Error(outcome.message)
        }
        return answer()
      })
    },
    branchFollowupStatus: (input: { turnId: string }) => {
      const answer = () => {
        const failure = failures.get('branchFollowupStatus')?.shift()
        if (failure !== undefined) throw new Error(failure)
        return branchFollowupStatus(input)
      }
      const gate = holds.get('branchFollowupStatus')?.shift()
      if (!gate) return answer()
      return gate.then((outcome) => {
        if (!outcome.ok) throw new Error(outcome.message)
        return answer()
      })
    },
  }

  const isOwn = (procedure: string) => procedure in own

  return {
    handlers: { ...merge.handlers, ...(own as Handlers) },
    state,
    sends,
    hold: (procedure) => {
      if (!isOwn(procedure)) return merge.hold(procedure)
      let release: (outcome: { ok: true } | { ok: false; message: string }) => void = () => {}
      const gate = new Promise<{ ok: true } | { ok: false; message: string }>((resolve) => {
        release = resolve
      })
      holds.set(procedure, [...(holds.get(procedure) ?? []), gate])
      return {
        resolve: () => release({ ok: true }),
        reject: (message = 'Assistant generation failed.') => release({ ok: false, message }),
      }
    },
    failNext: (procedure, message) => {
      if (!isOwn(procedure)) {
        merge.failNext(procedure, message)
        return
      }
      failures.set(procedure, [...(failures.get(procedure) ?? []), message])
    },
    keyWithoutMessage: (key) => {
      const nodeId = sends.find((send) => send.idempotencyKey === key)?.nodeId ?? ROOT_ID
      turnsByKey.set(key, { turnId: turnsByKey.get(key)?.turnId ?? newTurn(nodeId, 'turn-send'), saved: null })
    },
    scriptStatus,
    seedBranch: ({ title, followup, saved = true, status = 'pending' }) => {
      const nodeId = `cf-branch-${state.nodes.length + 1}`
      const root = state.nodes.find((node) => node.id === ROOT_ID)
      const source = [...(state.messagesByNode[ROOT_ID] ?? [])]
        .reverse()
        .find((row) => row.role === 'assistant' && !row.metadata?.eventType)
      if (!root || !source) throw new Error('seedBranch needs the root and a root reply to branch from.')
      state.nodes.push(nodeRow({ id: nodeId, parent: ROOT_ID, depth: 1, title, at: state.nodes.length + 10 }))
      appendRow(state, {
        nodeId,
        turnId: null,
        role: 'user',
        content: `Branched from: ${source.content}`,
        metadata: {
          eventType: STRUCTURAL_MESSAGE_TYPES.branchEvent,
          sourceNodeId: ROOT_ID,
          sourceMessageId: source.id,
          sourceContext: source.content,
          branchNodeId: nodeId,
        },
      })
      const turnId = newTurn(nodeId, 'turn-branch')
      const followupMessageId = saved
        ? appendRow(state, { nodeId, turnId, role: 'user', content: followup }).id
        : null
      savedFollowups.set(turnId, followupMessageId)
      scriptStatus(turnId, [status])
      return {
        nodeId,
        title,
        turnId,
        followupMessageId,
        bootstrap: { turnId, userFollowupMessageId: followupMessageId, text: followup, status },
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Fake EventSource
// ---------------------------------------------------------------------------

/** The stream event types the server sends (`server/src/chat/stream/events.ts`). */
export type StreamEventType =
  | 'turn.started'
  | 'turn.status'
  | 'token.delta'
  | 'message.completed'
  | 'turn.error'
  | 'summary.completed'
  | 'summary.failed'

const sequenceByTurn = new Map<string, number>()
let instances: FakeEventSource[] = []

/**
 * The browser's `EventSource` for jsdom, which has none. Contract:
 * - `install()` puts it on `globalThis` for one test and returns `restore()`;
 *   it also clears the turn registry and every turn's sequence.
 * - The hook constructs it with the turn's stream URL; each instance records
 *   `url`, `withCredentials` and `turnId`, starts `OPEN`, and `closed` turns
 *   true only when the client calls `close()`.
 * - `emit(type, payload)` sends one server event: the data is the whole event
 *   envelope, as `writeSseEvent` sends it — `{ type, turnId, seq, eventId, ts,
 *   payload }` — with `seq` and `eventId` auto-incremented per turn from 1
 *   (shared by every instance of the turn, as on the server, so a reconnect is
 *   not read as stale). It is dispatched as `new MessageEvent(type, { data })`.
 *   Call it inside `act`.
 * - `message.completed` is also the server saving the reply: it appends the
 *   assistant row to the backend's `messagesByNode`, so the refetch the
 *   client makes on completion keeps the reply. A turn this module's backend
 *   did not create throws.
 * - A closed source delivers nothing, but the server-side effect of
 *   `message.completed` still happens (the server finished regardless).
 * - `fail()` is the stream lost for good: `readyState` becomes `CLOSED` and an
 *   `error` event is dispatched. `reconnecting()` is the transient kind:
 *   `readyState` `CONNECTING`, then `error`.
 * - `FakeEventSource.latest(turnId)` is the newest instance for a turn;
 *   `FakeEventSource.all(turnId)` lists them in construction order.
 * Listeners are added with `addEventListener` only, as the hook does.
 */
export class FakeEventSource extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2

  readonly url: string
  readonly withCredentials: boolean
  readonly turnId: string
  readyState: number = FakeEventSource.OPEN
  closed = false

  constructor(url: string | URL, init?: EventSourceInit) {
    super()
    this.url = String(url)
    this.withCredentials = Boolean(init?.withCredentials)
    const match = /\/chat\/turns\/([^/]+)\/stream$/.exec(this.url)
    this.turnId = match ? decodeURIComponent(match[1]) : ''
    instances.push(this)
  }

  close() {
    this.closed = true
    this.readyState = FakeEventSource.CLOSED
  }

  /** Sends one server event; returns whether a listener could receive it (the source is not closed). */
  emit(type: StreamEventType, payload: Record<string, unknown>): boolean {
    const seq = (sequenceByTurn.get(this.turnId) ?? 0) + 1
    sequenceByTurn.set(this.turnId, seq)
    const envelope = { type, turnId: this.turnId, seq, eventId: seq, ts: timestamp(1000 + seq), payload }
    if (type === 'message.completed') this.saveReply(envelope.ts, payload)
    if (this.readyState === FakeEventSource.CLOSED) return false
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(envelope) }))
    return true
  }

  /** The stream is lost for good, as after a non-2xx response. */
  fail() {
    this.readyState = FakeEventSource.CLOSED
    this.dispatchEvent(new Event('error'))
  }

  /** A transient drop the browser retries by itself. */
  reconnecting() {
    this.readyState = FakeEventSource.CONNECTING
    this.dispatchEvent(new Event('error'))
  }

  private saveReply(ts: string, payload: Record<string, unknown>) {
    const turn = streamTurns.get(this.turnId)
    if (!turn) throw new Error(`FakeEventSource: no backend created turn ${this.turnId}.`)
    const rows = (turn.state.messagesByNode[turn.nodeId] ??= [])
    const id = String(payload.messageId)
    if (rows.some((row) => row.id === id)) return
    rows.push({
      id,
      authorUserId: AUTHOR,
      nodeId: turn.nodeId,
      turnId: this.turnId,
      role: 'assistant',
      content: String(payload.content),
      createdAt: ts,
    })
  }

  static install(): () => void {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
    instances = []
    sequenceByTurn.clear()
    streamTurns.clear()
    nextRow = 0
    Object.defineProperty(globalThis, 'EventSource', { value: FakeEventSource, configurable: true, writable: true })
    return () => {
      if (descriptor) Object.defineProperty(globalThis, 'EventSource', descriptor)
      else Reflect.deleteProperty(globalThis, 'EventSource')
    }
  }

  static all(turnId?: string): FakeEventSource[] {
    return turnId === undefined ? [...instances] : instances.filter((source) => source.turnId === turnId)
  }

  static latest(turnId: string): FakeEventSource {
    const sources = FakeEventSource.all(turnId)
    const found = sources[sources.length - 1]
    if (!found) throw new Error(`FakeEventSource: no stream was opened for turn ${turnId}.`)
    return found
  }

  /** A UUID for a reply's `messageId`, from the same range as the backend's rows. */
  static replyId(): string {
    return nextMessageId().id
  }
}
