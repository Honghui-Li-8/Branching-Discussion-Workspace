import { expect, test, type Page, type Route } from '@playwright/test'

const ANNOTATION_FIXTURE_MESSAGE_ID = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890'
// The fixture's whole-reply section renders a full AssistantConversationMessage with this id.
const WHOLE_REPLY_MESSAGE_ID = 'b2c3d4e5-f6a7-4890-abcd-ef1234567891'
const QUOTE = 'Second ordered item for offset testing'

type PersistedAnnotation = {
  id: string
  messageId: string
  leadsToNodeId: string | null
  kind: 'branch' | 'suggestion' | 'suggestion-branch'
  quote: string
  startOffset?: number | null
  endOffset?: number | null
  selectorJson: {
    selector: Array<{
      quote: string
      start: number
      end: number
    }>
  }
  createdByUserId: string
  createdAt: string
  updatedAt: string
  deletedAt?: string | null
}

// Mirrors branchAndSendFollowupResultSchema in shared/src/router/schemas/annotations.ts.
type MockBranchFollowupResult = {
  branchNodeId: string
  annotationId: string
  branchEventMessageId: string | null
  userFollowupMessageId: string | null
  turnId: string
  status: 'pending' | 'processing' | 'completed' | 'failed'
}

// A11e: what the next branchAndSendFollowup answers instead of a branch. An error is a
// tRPC error body and creates nothing; 'rate-limited' is a 429, which the client's fetch
// turns into Error('RATE_LIMITED'); 'lost' creates the branch, then drops the response
// (route.abort() drops the whole batch, so callers assert the branch request was alone).
type MockBranchFailure =
  | { code: 'FORBIDDEN' | 'BAD_REQUEST' | 'PRECONDITION_FAILED' | 'CONFLICT' | 'INTERNAL_SERVER_ERROR'; httpStatus: number; message: string }
  | 'rate-limited'
  | 'lost'

type MockProcedureError = Exclude<MockBranchFailure, string>

const JSON_RPC_ERROR_CODES: Record<MockProcedureError['code'], number> = {
  FORBIDDEN: -32003,
  BAD_REQUEST: -32600,
  PRECONDITION_FAILED: -32012,
  CONFLICT: -32009,
  INTERNAL_SERVER_ERROR: -32603,
}

type MockBackendState = {
  annotationsByMessageId: Map<string, PersistedAnnotation[]>
  branchResultByIdempotencyKey: Map<string, MockBranchFollowupResult>
  nextAnnotationNumber: number
  nextBranchNodeNumber: number
  listRequests: number
  branchRequests: number
  // The follow-up `text` of every branchAndSendFollowup request, in order.
  branchTexts: string[]
  // The idempotency key of every branchAndSendFollowup request, in order (A11e).
  branchKeys: string[]
  // Answers for the next branchAndSendFollowup requests, first in first out (A11e).
  branchFailNext: MockBranchFailure[]
  // The procedures of every batch that carried branchAndSendFollowup (review L4).
  branchBatches: string[][]
  // A11e review M3: like the server's one-active-annotation-per-selection index, a new
  // key on a selection that already has a live annotation of that kind answers 409
  // SELECTION_ALREADY_BRANCHED. Opt-in, so cases that branch one selection twice keep
  // the mock's old behaviour.
  refuseDuplicateSelection: boolean
  // While set, every branchAndSendFollowup response waits on it: the in-flight window.
  branchGate: Promise<void> | null
  // messageSuggestFromSelection requests so far, and a gate its responses wait on.
  suggestRequests: number
  suggestGate: Promise<void> | null
  // messageAnnotationDelete requests so far (A11e: "Remove highlight").
  deleteRequests: number
  // Error answers for the next messageSuggestFromSelection / messageAnnotationDelete
  // requests, first in first out (A11e). Each writes nothing. Error bodies only: an
  // aborted route would drop the whole batch.
  suggestFailNext: MockProcedureError[]
  deleteFailNext: MockProcedureError[]
  // How long every messageAnnotationsByMessage response is held: a slow network.
  listDelayMs: number
  // messageAnnotationsByMessage responses delivered to the page so far.
  listAnswers: number
  // Any procedure the UI calls that this mock does not model. Asserted empty by every
  // test so a client-side procedure rename cannot silently rot the mock again.
  unhandledProcedures: string[]
}

const procedureError = (failure: MockProcedureError, path: string) => ({
  error: {
    message: failure.message,
    code: JSON_RPC_ERROR_CODES[failure.code],
    data: { code: failure.code, httpStatus: failure.httpStatus, path },
  },
})

const createMockBackendState = (): MockBackendState => ({
  annotationsByMessageId: new Map(),
  branchResultByIdempotencyKey: new Map(),
  nextAnnotationNumber: 1,
  nextBranchNodeNumber: 1,
  listRequests: 0,
  branchRequests: 0,
  branchTexts: [],
  branchKeys: [],
  branchFailNext: [],
  branchBatches: [],
  refuseDuplicateSelection: false,
  branchGate: null,
  suggestRequests: 0,
  suggestGate: null,
  deleteRequests: 0,
  suggestFailNext: [],
  deleteFailNext: [],
  listDelayMs: 0,
  listAnswers: 0,
  unhandledProcedures: [],
})

const toSortedBatchValues = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== 'object') return []
  return Object.entries(value)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([, entry]) => entry)
}

const unwrapInputValue = <T>(input: unknown): T => {
  if (input && typeof input === 'object' && 'json' in input) {
    return (input as { json: T }).json
  }
  return input as T
}

const parseRouteInputs = (route: Route, url: URL, isBatch: boolean): unknown[] => {
  if (route.request().method() === 'GET') {
    const rawInput = url.searchParams.get('input')
    if (!rawInput) return []
    const parsed = JSON.parse(rawInput) as unknown
    return isBatch ? toSortedBatchValues(parsed) : [parsed]
  }
  const rawBody = route.request().postData()
  if (!rawBody) return []
  const parsed = JSON.parse(rawBody) as unknown
  return isBatch ? toSortedBatchValues(parsed) : [parsed]
}

const installMockTrpcBackend = async (page: Page, state: MockBackendState) => {
  await page.route('**/trpc/**', async (route) => {
    const url = new URL(route.request().url())
    const marker = '/trpc/'
    const markerIndex = url.pathname.indexOf(marker)
    if (markerIndex < 0) {
      await route.fallback()
      return
    }

    const procedurePath = decodeURIComponent(url.pathname.slice(markerIndex + marker.length))
    const procedureNames = procedurePath.split(',').filter(Boolean)
    if (procedureNames.length === 0) {
      await route.fallback()
      return
    }

    const isBatch = url.searchParams.get('batch') === '1'
    const rawInputs = parseRouteInputs(route, url, isBatch)
    // A11e: set while answering a branch from the fail-next queue.
    let dropResponse = false
    let rateLimited = false
    if (procedureNames.includes('branchAndSendFollowup')) state.branchBatches.push(procedureNames)

    const responses = procedureNames.map((procedureName, index) => {
      const rawInput = rawInputs[index]

      if (procedureName === 'messageAnnotationsByMessage') {
        state.listRequests += 1
        const input = unwrapInputValue<{ messageId: string }>(rawInput)
        const annotations = state.annotationsByMessageId.get(input.messageId) ?? []
        return { result: { data: annotations } }
      }

      if (procedureName === 'branchAndSendFollowup') {
        state.branchRequests += 1
        const input = unwrapInputValue<{
          messageId: string
          idempotencyKey: string
          text: string
          model: string
          sourceAnnotationId?: string
          annotationKind?: 'branch' | 'suggestion-branch'
          selection: {
            quote: string
            startOffset?: number
            endOffset?: number
            selectorJson: {
              selector: Array<{ quote: string; start: number; end: number }>
            }
          }
        }>(rawInput)
        state.branchTexts.push(input.text)
        state.branchKeys.push(input.idempotencyKey)

        const failNext = state.branchFailNext.shift()
        if (failNext === 'rate-limited') {
          rateLimited = true
          return { result: { data: null } }
        }
        if (failNext === 'lost') dropResponse = true
        else if (failNext) {
          return {
            error: {
              message: failNext.message,
              code: JSON_RPC_ERROR_CODES[failNext.code],
              data: { code: failNext.code, httpStatus: failNext.httpStatus, path: procedureName },
            },
          }
        }

        const lookupKey = `${input.messageId}:${input.idempotencyKey}`
        const existing = state.branchResultByIdempotencyKey.get(lookupKey)
        if (existing) return { result: { data: existing } }

        const messageAnnotations = state.annotationsByMessageId.get(input.messageId) ?? []
        // As the server does (branchMessageFromSelection.ts): a source that is already a
        // branch's row answers with that branch, under any key, and adds no row; the
        // follow-up goes to that branch (A11e final review L2).
        const linkedSource = input.sourceAnnotationId
          ? messageAnnotations.find(
              (annotation) =>
                annotation.id === input.sourceAnnotationId &&
                (annotation.kind === 'branch' || annotation.kind === 'suggestion-branch') &&
                annotation.leadsToNodeId &&
                !annotation.deletedAt,
            )
          : undefined
        if (linkedSource?.leadsToNodeId) {
          const turnNumber = state.nextBranchNodeNumber
          state.nextBranchNodeNumber += 1
          const branchResult: MockBranchFollowupResult = {
            branchNodeId: linkedSource.leadsToNodeId,
            annotationId: linkedSource.id,
            branchEventMessageId: null,
            userFollowupMessageId: `mock-user-followup-${turnNumber}`,
            turnId: `mock-turn-${turnNumber}`,
            status: 'completed',
          }
          state.branchResultByIdempotencyKey.set(lookupKey, branchResult)
          return { result: { data: branchResult } }
        }

        // As the server does (branchMessageFromSelection.ts, "convert suggestion source"):
        // a branch from a saved suggestion turns that same row into the branch's
        // annotation, in place, rather than adding a row (A11e final review M1).
        const suggestionSource = input.sourceAnnotationId
          ? messageAnnotations.find(
              (annotation) =>
                annotation.id === input.sourceAnnotationId && annotation.kind === 'suggestion' && !annotation.deletedAt,
            )
          : undefined
        if (suggestionSource) {
          const branchNodeId = `mock-branch-node-${state.nextBranchNodeNumber}`
          const converted: PersistedAnnotation = {
            ...suggestionSource,
            kind: 'suggestion-branch',
            leadsToNodeId: branchNodeId,
            updatedAt: new Date().toISOString(),
          }
          const branchResult: MockBranchFollowupResult = {
            branchNodeId,
            annotationId: converted.id,
            branchEventMessageId: null,
            userFollowupMessageId: `mock-user-followup-${state.nextBranchNodeNumber}`,
            turnId: `mock-turn-${state.nextBranchNodeNumber}`,
            status: 'completed',
          }
          state.nextBranchNodeNumber += 1
          state.annotationsByMessageId.set(
            input.messageId,
            messageAnnotations.map((annotation) => (annotation.id === converted.id ? converted : annotation)),
          )
          state.branchResultByIdempotencyKey.set(lookupKey, branchResult)
          return { result: { data: branchResult } }
        }

        const kind = input.annotationKind === 'suggestion-branch' ? 'suggestion-branch' : 'branch'
        const duplicate =
          state.refuseDuplicateSelection &&
          (state.annotationsByMessageId.get(input.messageId) ?? []).some(
            (annotation) =>
              !annotation.deletedAt &&
              annotation.kind === kind &&
              annotation.quote === input.selection.quote &&
              JSON.stringify(annotation.selectorJson) === JSON.stringify(input.selection.selectorJson),
          )
        if (duplicate) {
          return {
            error: {
              message: 'SELECTION_ALREADY_BRANCHED',
              code: JSON_RPC_ERROR_CODES.CONFLICT,
              data: { code: 'CONFLICT', httpStatus: 409, path: procedureName },
            },
          }
        }

        const createdAt = new Date().toISOString()
        const annotation: PersistedAnnotation = {
          id: `mock-annotation-${state.nextAnnotationNumber}`,
          messageId: input.messageId,
          leadsToNodeId: `mock-branch-node-${state.nextBranchNodeNumber}`,
          kind: input.annotationKind === 'suggestion-branch' ? 'suggestion-branch' : 'branch',
          quote: input.selection.quote,
          startOffset: input.selection.startOffset ?? null,
          endOffset: input.selection.endOffset ?? null,
          selectorJson: input.selection.selectorJson,
          createdByUserId: 'mock-user',
          createdAt,
          updatedAt: createdAt,
          deletedAt: null,
        }
        const branchResult: MockBranchFollowupResult = {
          branchNodeId: annotation.leadsToNodeId ?? `mock-branch-node-${state.nextBranchNodeNumber}`,
          annotationId: annotation.id,
          branchEventMessageId: null,
          userFollowupMessageId: `mock-user-followup-${state.nextBranchNodeNumber}`,
          turnId: `mock-turn-${state.nextBranchNodeNumber}`,
          status: 'completed',
        }

        state.nextAnnotationNumber += 1
        state.nextBranchNodeNumber += 1
        const existing2 = state.annotationsByMessageId.get(input.messageId) ?? []
        state.annotationsByMessageId.set(input.messageId, [...existing2, annotation])
        state.branchResultByIdempotencyKey.set(lookupKey, branchResult)
        return { result: { data: branchResult } }
      }

      if (procedureName === 'messageSuggestFromSelection') {
        state.suggestRequests += 1
        const failNext = state.suggestFailNext.shift()
        if (failNext) return procedureError(failNext, procedureName)
        const input = unwrapInputValue<{
          messageId: string
          selection: {
            quote: string
            startOffset?: number
            endOffset?: number
            selectorJson: { selector: Array<{ quote: string; start: number; end: number }> }
          }
        }>(rawInput)
        const createdAt = new Date().toISOString()
        const annotation: PersistedAnnotation = {
          id: `mock-annotation-${state.nextAnnotationNumber}`,
          messageId: input.messageId,
          leadsToNodeId: null,
          kind: 'suggestion',
          quote: input.selection.quote,
          startOffset: input.selection.startOffset ?? null,
          endOffset: input.selection.endOffset ?? null,
          selectorJson: input.selection.selectorJson,
          createdByUserId: 'mock-user',
          createdAt,
          updatedAt: createdAt,
          deletedAt: null,
        }
        state.nextAnnotationNumber += 1
        const existing = state.annotationsByMessageId.get(input.messageId) ?? []
        state.annotationsByMessageId.set(input.messageId, [...existing, annotation])
        return { result: { data: annotation } }
      }

      if (procedureName === 'messageAnnotationDelete') {
        state.deleteRequests += 1
        const failNext = state.deleteFailNext.shift()
        if (failNext) return procedureError(failNext, procedureName)
        const input = unwrapInputValue<{ annotationId: string }>(rawInput)
        for (const [messageId, annotations] of state.annotationsByMessageId) {
          const removed = annotations.find((annotation) => annotation.id === input.annotationId)
          if (!removed) continue
          // The list answers only live annotations, as the server does.
          state.annotationsByMessageId.set(
            messageId,
            annotations.filter((annotation) => annotation.id !== input.annotationId),
          )
          return {
            result: {
              data: {
                annotationId: removed.id,
                deletedBranchNodeId: null,
                deletedNodeCount: 0,
                deletedMessageCount: 0,
              },
            },
          }
        }
        return {
          error: {
            message: 'Message annotation not found.',
            code: -32004,
            data: { code: 'NOT_FOUND', httpStatus: 404, path: procedureName },
          },
        }
      }

      state.unhandledProcedures.push(procedureName)
      return {
        error: {
          message: `Unhandled mock tRPC procedure: ${procedureName}`,
          code: -32603,
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: procedureName },
        },
      }
    })

    if (state.branchGate && procedureNames.includes('branchAndSendFollowup')) {
      await state.branchGate
    }
    if (state.suggestGate && procedureNames.includes('messageSuggestFromSelection')) {
      await state.suggestGate
    }
    const answersList = procedureNames.includes('messageAnnotationsByMessage')
    if (answersList && state.listDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.listDelayMs))
    }

    if (dropResponse) {
      await route.abort('connectionreset')
      return
    }
    if (rateLimited) {
      await route.fulfill({ status: 429, headers: { 'content-type': 'application/json' }, body: '{}' })
      return
    }
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(isBatch ? responses : responses[0]),
    })
    if (answersList) state.listAnswers += 1
  })
}

// Uses TreeWalker to locate the text node containing targetText inside the
// markdown annotation fixture section — needed because react-markdown splits
// content across multiple DOM nodes inside <li> / <p> elements.
const getMarkdownTextSelectionCoords = async (
  page: Page,
  targetText: string,
  sectionTestId = 'markdown-annotation-section',
) => {
  const coords = await page.evaluate(({ target, section }: { target: string; section: string }) => {
    const scope = document.querySelector(`[data-testid="${section}"] .model-markdown`)
    if (!scope) return null

    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
    let foundNode: Text | null = null

    while (walker.nextNode()) {
      const node = walker.currentNode as Text
      if ((node.textContent ?? '').includes(target)) {
        foundNode = node
        break
      }
    }

    if (!foundNode) return null

    const content = foundNode.textContent ?? ''
    const startOffset = content.indexOf(target)
    if (startOffset < 0) return null
    const endOffset = startOffset + target.length

    const startRange = document.createRange()
    startRange.setStart(foundNode, startOffset)
    startRange.setEnd(foundNode, startOffset + 1)
    const startRect = startRange.getBoundingClientRect()

    const endRange = document.createRange()
    endRange.setStart(foundNode, endOffset - 1)
    endRange.setEnd(foundNode, endOffset)
    const endRect = endRange.getBoundingClientRect()

    return {
      startX: startRect.left + 1,
      startY: startRect.top + startRect.height / 2,
      endX: endRect.right - 1,
      endY: endRect.top + endRect.height / 2,
    }
  }, { target: targetText, section: sectionTestId })

  if (!coords) throw new Error(`Cannot locate text node for: "${targetText}"`)
  return coords
}

// The Markdown fixture renders every Markdown case on one page, so the annotation target
// sits roughly 3,900px down — well below the 720px default viewport, and a reload resets
// scrollY to 0. Recogito paints only the highlights that intersect the viewport, so the
// section has to be scrolled into view before selecting text or asserting on a highlight.
const scrollAnnotationSectionIntoView = async (page: Page) => {
  await page.getByTestId('markdown-annotation-section').scrollIntoViewIfNeeded()
}

const dragSelectMarkdownText = async (page: Page, targetText: string) => {
  await scrollAnnotationSectionIntoView(page)
  const coords = await getMarkdownTextSelectionCoords(page, targetText)
  await page.mouse.move(coords.startX, coords.startY)
  await page.mouse.down()
  await page.mouse.move(coords.endX, coords.endY)
  await page.mouse.up()
}

// AssistantSelectionMenu renders no heading text, so its close button's aria-label is the
// only stable, unique handle for "the menu is open".
const getSelectionMenu = (page: Page) =>
  page.getByRole('button', { name: 'Close selection menu' })

const selectMarkdownTextAndWaitForMenu = async (page: Page, targetText: string) => {
  const selectionMenu = getSelectionMenu(page)

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await dragSelectMarkdownText(page, targetText)
    try {
      await expect(selectionMenu).toBeVisible({ timeout: 1500 })
      return
    } catch {
      await page.mouse.click(4, 4)
    }
  }

  throw new Error('Selection menu did not open after selecting markdown annotation text.')
}

// A drag inside the whole-reply section: the menu opens without taking focus into
// it. Retried like the drag above: a synthetic drag can land before the annotator
// has seen the pointer, and then opens nothing.
// `holdMs`: how long the button stays down, for a drag at a person's pace (longer than
// the annotator's 300 ms click threshold, which sends the release down another path).
const dragSelectInWholeReply = async (page: Page, targetText: string, { holdMs = 0 } = {}) => {
  const selectionMenu = getSelectionMenu(page)
  await page.getByTestId('whole-reply-section').scrollIntoViewIfNeeded()
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const coords = await getMarkdownTextSelectionCoords(page, targetText, 'whole-reply-section')
    await page.mouse.move(coords.startX, coords.startY)
    await page.mouse.down()
    await page.mouse.move(coords.endX, coords.endY, { steps: holdMs > 0 ? 8 : 1 })
    if (holdMs > 0) await page.waitForTimeout(holdMs)
    await page.mouse.up()
    try {
      await expect(selectionMenu).toBeVisible({ timeout: 1500 })
      return
    } catch {
      await page.mouse.click(4, 4)
    }
  }
  throw new Error('Selection menu did not open after a drag in the whole-reply section.')
}

// The menu's confirm button. `exact` keeps it apart from "Branch from this reply".
const getMenuBranchButton = (page: Page) =>
  page.getByRole('button', { name: 'Branch', exact: true })

// Branch now sends a follow-up question with the branch request: branchAndSendFollowup
// requires a non-empty `text`, and handleConfirmSelection returns early on empty input.
// The follow-up must therefore be typed before Branch does anything at all.
const branchWithFollowup = async (page: Page, followupText: string) => {
  await page.getByRole('textbox').fill(followupText)
  await getMenuBranchButton(page).click()
}

test.describe('assistant markdown annotation offset and rehydration', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
  })

  test('branch from markdown list item sends correct quote and consistent offsets', async ({
    page,
  }) => {
    await selectMarkdownTextAndWaitForMenu(page, QUOTE)
    await branchWithFollowup(page, 'Why does this matter?')

    await expect.poll(() => backendState.branchRequests).toBe(1)

    const annotations = backendState.annotationsByMessageId.get(ANNOTATION_FIXTURE_MESSAGE_ID) ?? []
    expect(annotations).toHaveLength(1)

    const annotation = annotations[0]!
    expect(annotation.quote).toBe(QUOTE)
    expect((annotation.endOffset ?? 0) - (annotation.startOffset ?? 0)).toBe(QUOTE.length)
    expect(annotation.selectorJson.selector[0]?.quote).toBe(QUOTE)

    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('persisted annotation rehydrates as highlight element after page reload', async ({
    page,
  }) => {
    await selectMarkdownTextAndWaitForMenu(page, QUOTE)
    await branchWithFollowup(page, 'Why does this matter?')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    await page.reload()
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await scrollAnnotationSectionIntoView(page)

    await expect(page.locator('.r6o-span-highlight-layer .r6o-annotation')).toBeVisible()

    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })
})

test.describe('whole-reply branch action', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })
  const persistedWholeReplyAnnotations = () =>
    backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID) ?? []

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await wholeReplySection(page).scrollIntoViewIfNeeded()
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('clicking it opens the follow-up menu over the whole reply, with no drag', async ({
    page,
  }) => {
    await expect(getSelectionMenu(page)).toHaveCount(0)

    await branchFromReplyButton(page).click()

    await expect(getSelectionMenu(page)).toBeVisible()
    // The menu's container: the close button's parent, which also holds the quoted selection.
    const menu = getSelectionMenu(page).locator('xpath=..')
    await expect(menu).toContainText('Bold lead. Two items:')
    await expect(menu).toContainText('Second item')
    await expect(menu).not.toContainText('**')
    expect(backendState.branchRequests).toBe(0)
  })

  test('confirming sends one branchAndSendFollowup over the rendered reply text', async ({
    page,
  }) => {
    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()
    await branchWithFollowup(page, 'What follows from this?')

    await expect.poll(() => backendState.branchRequests).toBe(1)

    const annotations = persistedWholeReplyAnnotations()
    expect(annotations).toHaveLength(1)
    const { quote, startOffset, endOffset } = annotations[0]!
    expect(quote.startsWith('Bold lead.')).toBe(true)
    expect(quote.endsWith('Second item')).toBe(true)
    expect(quote).not.toContain('**')
    expect((endOffset ?? 0) - (startOffset ?? 0)).toBe(quote.length)

    await expect(
      wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation').first(),
    ).toBeVisible()
    expect(backendState.branchRequests).toBe(1)
  })

  // A11e (review M1): rewritten for close-on-success. The menu no longer closes before
  // the request, so it cannot be reopened mid-flight; the guard is the same — one
  // request — met by the busy Branch in the menu that stays open.
  test('a second activation while the branch is in flight makes no second call', async ({
    page,
  }) => {
    let openGate = () => {}
    backendState.branchGate = new Promise<void>((resolve) => {
      openGate = resolve
    })

    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()
    await branchWithFollowup(page, 'First follow-up')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    // In flight: the menu stays open over its follow-up; Branch is busy (A13 item 16).
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue('First follow-up')
    const pendingBranchButton = getMenuBranchButton(page)
    await expect(pendingBranchButton).toHaveAttribute('aria-busy', 'true')
    await expect(pendingBranchButton).toHaveAttribute('aria-disabled', 'true')
    // Not natively disabled (focus would drop to <body>); Playwright reads aria-disabled
    // as disabled, so the press is forced past its actionability check.
    await expect(pendingBranchButton).not.toHaveAttribute('disabled')
    await pendingBranchButton.click({ force: true })
    expect(backendState.branchRequests).toBe(1)

    openGate()
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect.poll(() => persistedWholeReplyAnnotations().length).toBe(1)
    await expect(
      wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation').first(),
    ).toBeVisible()
    expect(backendState.branchRequests).toBe(1)
  })

  test('is keyboard-operable: Enter on the focused button opens the menu', async ({ page }) => {
    const button = branchFromReplyButton(page)
    await button.focus()
    await expect(button).toBeFocused()

    await page.keyboard.press('Enter')

    await expect(getSelectionMenu(page)).toBeVisible()
    expect(backendState.branchRequests).toBe(0)
  })

  // Keyboard only from here: Tab reaches the opener, Enter opens the menu with focus in the
  // follow-up input, Tab reaches the menu's Branch button.
  const tabToBranchFromReply = async (page: Page) => {
    // Start sequential navigation at the section label, just before the reply.
    await wholeReplySection(page).locator('p').first().click()
    const button = branchFromReplyButton(page)
    for (let presses = 0; presses < 10; presses += 1) {
      await page.keyboard.press('Tab')
      if (await button.evaluate((el) => el === document.activeElement)) return
    }
    throw new Error('Tab did not reach "Branch from this reply".')
  }

  const openMenuAndTypeFromKeyboard = async (page: Page, followupText: string) => {
    await tabToBranchFromReply(page)
    await page.keyboard.press('Enter')
    await expect(getSelectionMenu(page)).toBeVisible()
    const input = page.getByRole('textbox')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('')
    await page.keyboard.type(followupText)
  }

  const expectOneWholeReplyBranch = async (page: Page, followupText: string) => {
    await expect.poll(() => backendState.branchRequests).toBe(1)
    const annotations = persistedWholeReplyAnnotations()
    expect(annotations).toHaveLength(1)
    expect(annotations[0]!.quote.startsWith('Bold lead.')).toBe(true)
    expect(annotations[0]!.quote.endsWith('Second item')).toBe(true)
    await expect(
      wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation').first(),
    ).toBeVisible()
    expect(backendState.branchTexts).toEqual([followupText])
  }

  test('keyboard only: Enter opens the menu into its input, Tab then Enter branches once', async ({
    page,
  }) => {
    await openMenuAndTypeFromKeyboard(page, 'What follows from this?')

    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await page.keyboard.press('Enter')

    await expectOneWholeReplyBranch(page, 'What follows from this?')
  })

  test('keyboard only: Space on the menu Branch button also branches once', async ({ page }) => {
    await openMenuAndTypeFromKeyboard(page, 'And then?')

    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await page.keyboard.press('Space')

    await expectOneWholeReplyBranch(page, 'And then?')
  })

  test('a mouse click on the menu Branch button branches exactly once', async ({ page }) => {
    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()
    await branchWithFollowup(page, 'Clicked follow-up')

    await expectOneWholeReplyBranch(page, 'Clicked follow-up')
  })

  // A11e (review M1): rewritten for close-on-success — the menu stays open while the
  // branch is in flight, Branch keeps focus, and the keyboard cannot send a second one.
  test('keyboard activation while a branch is pending makes no second call', async ({ page }) => {
    let openGate = () => {}
    backendState.branchGate = new Promise<void>((resolve) => {
      openGate = resolve
    })

    await openMenuAndTypeFromKeyboard(page, 'First follow-up')
    await page.keyboard.press('Tab')
    const branch = getMenuBranchButton(page)
    await expect(branch).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    // A13 item 16: the busy Branch keeps its name "Branch" and focus, says it is busy,
    // and ignores Space and Enter.
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(branch).toHaveAttribute('aria-busy', 'true')
    await expect(branch).toBeFocused()
    await page.keyboard.press('Space')
    await page.keyboard.press('Enter')
    await expect(branch).toBeFocused()
    expect(backendState.branchRequests).toBe(1)

    openGate()
    await expect.poll(() => persistedWholeReplyAnnotations().length).toBe(1)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.branchRequests).toBe(1)
  })

  test('dismissing the menu with its close button returns focus to "Branch from this reply"', async ({
    page,
  }) => {
    await openMenuAndTypeFromKeyboard(page, 'Never sent')

    // Close button is first in the menu: textbox ← three suggestions ← close.
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(getSelectionMenu(page)).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(branchFromReplyButton(page)).toBeFocused()
    expect(backendState.branchRequests).toBe(0)
  })
})

// A11e (owner d-06 items 2, 3): Escape closes the follow-up menu, and the typed
// follow-up is kept per reply for the session — through ×, Escape and the
// library's Tab-out close — and restored when the menu reopens on that reply.
// Only a sent branch discards it.
// A11e (R-07): the long press on Branch is gone. Save as suggestion and Remove highlight
// are visible buttons, reached by Tab and pressed with Enter or Space, or tapped.
// Remove highlight is offered on a saved suggestion only: removing a branch's highlight
// deletes the branch itself (server messageAnnotationDelete), so it is never offered there.
test.describe('Save as suggestion and Remove highlight (A11e, R-07)', () => {
  const SUGGESTION_ID = 'mock-seeded-suggestion'
  const BRANCH_ID = 'mock-seeded-branch'
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })
  const saveButton = (page: Page) => page.getByRole('button', { name: 'Save as suggestion' })
  const removeButton = (page: Page) => page.getByRole('button', { name: 'Remove highlight' })
  const highlightOf = (page: Page, id: string) =>
    wholeReplySection(page).locator(`.r6o-annotation[data-annotation="${id}"]`).first()
  // A11e final review M2: the keyboard's way to a saved suggestion, one per suggestion.
  const suggestionOpeners = (page: Page) => wholeReplySection(page).getByRole('button', { name: /^Open suggestion/ })

  const seed = (annotations: Array<{ id: string; kind: 'branch' | 'suggestion'; quote: string; start: number }>) => {
    const createdAt = new Date().toISOString()
    backendState.annotationsByMessageId.set(
      WHOLE_REPLY_MESSAGE_ID,
      annotations.map(({ id, kind, quote, start }) => ({
        id,
        messageId: WHOLE_REPLY_MESSAGE_ID,
        leadsToNodeId: kind === 'branch' ? 'mock-seeded-branch-node' : null,
        kind,
        quote,
        startOffset: start,
        endOffset: start + quote.length,
        selectorJson: { selector: [{ quote, start, end: start + quote.length }] },
        createdByUserId: 'mock-user',
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
      })),
    )
  }

  const open = async (page: Page) => {
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await wholeReplySection(page).scrollIntoViewIfNeeded()
  }

  // By pointer: a click on the drawn highlight.
  const openMenuOnHighlight = async (page: Page, id: string) => {
    await expect(highlightOf(page, id)).toBeVisible()
    const box = await highlightOf(page, id).boundingBox()
    if (!box) throw new Error(`No box for highlight ${id}.`)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(getSelectionMenu(page)).toBeVisible()
  }

  const tabUntilFocused = async (page: Page, target: ReturnType<Page['getByRole']>) => {
    for (let presses = 0; presses < 12; presses += 1) {
      await page.keyboard.press('Tab')
      if (await target.evaluate((el) => el === document.activeElement)) return
    }
    throw new Error('Tab did not reach the control.')
  }

  const expectAtLeast24 = async (target: ReturnType<Page['getByRole']>) => {
    const box = await target.boundingBox()
    if (!box) throw new Error('No box for the control.')
    expect(box.width).toBeGreaterThanOrEqual(24)
    expect(box.height).toBeGreaterThanOrEqual(24)
  }

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('keyboard only: Tab to Save as suggestion, Enter saves one suggestion; focus goes back to the reply', async ({
    page,
  }) => {
    await open(page)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toBeFocused()
    // A new selection can be saved; nothing is saved yet, so nothing can be removed.
    await expect(removeButton(page)).toHaveCount(0)
    await expectAtLeast24(saveButton(page))
    // A reply with no suggestions adds no Tab stop for them.
    await expect(suggestionOpeners(page)).toHaveCount(0)

    await tabUntilFocused(page, saveButton(page))
    await page.keyboard.press('Enter')

    await expect.poll(() => backendState.suggestRequests).toBe(1)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    const saved = backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID) ?? []
    expect(saved.map((annotation) => annotation.kind)).toEqual(['suggestion'])
    await expect(wholeReplySection(page).locator('.r6o-annotation').first()).toBeVisible()
    // Not dropped on <body> when the menu closes.
    await expect(branchFromReplyButton(page)).toBeFocused()
    expect(backendState.branchRequests).toBe(0)
    // The saved suggestion is now reachable from the keyboard.
    await expect(suggestionOpeners(page)).toHaveCount(1)
  })

  // A11e final review M2 (WCAG 2.1.1): no pointer anywhere. A saved suggestion has its
  // own control, which opens the follow-up menu on it as "Branch from this reply" does.
  test('keyboard only: Remove highlight on a saved suggestion removes it with Space', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    await open(page)
    await expect(highlightOf(page, SUGGESTION_ID)).toBeVisible()
    const opener = wholeReplySection(page).getByRole('button', { name: 'Open suggestion “Bold lead.”', exact: true })
    await expect(suggestionOpeners(page)).toHaveCount(1)

    // It sits just before the reply's own branch control in the Tab order.
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Shift+Tab')
    await expect(opener).toBeFocused()
    await expect(opener).toBeVisible()
    await expectAtLeast24(opener)
    expect(await opener.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none')

    await page.keyboard.press('Enter')
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toBeFocused()
    // A saved suggestion is not saved again.
    await expect(saveButton(page)).toHaveCount(0)
    await expectAtLeast24(removeButton(page))

    await tabUntilFocused(page, removeButton(page))
    await page.keyboard.press('Space')

    await expect.poll(() => backendState.deleteRequests).toBe(1)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(highlightOf(page, SUGGESTION_ID)).toHaveCount(0)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)).toEqual([])
    await expect(suggestionOpeners(page)).toHaveCount(0)
    // Its control went with it: focus goes to the reply's branch control, not <body>.
    await expect(branchFromReplyButton(page)).toBeFocused()
    expect(backendState.branchRequests).toBe(0)
  })

  test('keyboard only: Escape in a menu opened from a suggestion returns focus to its control', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    await open(page)
    await expect(suggestionOpeners(page)).toHaveCount(1)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox')).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(suggestionOpeners(page)).toBeFocused()
    await expect(highlightOf(page, SUGGESTION_ID)).toBeVisible()
  })

  // A11e final review M1 (focus): the suggestion's control unmounts when the refetch
  // after a lost response shows the row is the branch's. Escape then focuses the
  // reply's own control, not the detached opener (which would leave <body>).
  test('Escape after the refetch took the suggestion control away focuses "Branch from this reply"', async ({
    page,
  }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = ['lost']
    await open(page)
    await expect(suggestionOpeners(page)).toHaveCount(1)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox')).toBeFocused()

    await page.keyboard.type('Lost from a suggestion')
    await tabUntilFocused(page, getMenuBranchButton(page))
    await page.keyboard.press('Enter')
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()
    // The refetch shows the row as the branch's: its control is gone.
    await expect(suggestionOpeners(page)).toHaveCount(0)
    await expect(getSelectionMenu(page)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(branchFromReplyButton(page)).toBeFocused()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
    expect(backendState.deleteRequests).toBe(0)
  })

  // A11e final review M1: the server branches from a saved suggestion by turning that
  // row into the branch's annotation. When the response is lost, the branch may exist,
  // and removing "the suggestion" would delete it, so Remove is not offered.
  test('after a lost branch response on a saved suggestion, Remove highlight is not offered', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = ['lost']
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    await expect(removeButton(page)).toBeVisible()

    await page.getByRole('textbox').fill('Lost from a suggestion')
    await getMenuBranchButton(page).click()

    await expect.poll(() => backendState.branchRequests).toBe(1)
    // route.abort() drops the whole batch: the branch request travelled alone.
    expect(backendState.branchBatches).toEqual([['branchAndSendFollowup']])
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()
    // The server has already turned the suggestion into the branch's annotation.
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)?.map((a) => a.kind)).toEqual([
      'suggestion-branch',
    ])
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)

    // Branch again replays the same request: the one branch, nothing deleted.
    await getMenuBranchButton(page).click()
    await expect.poll(() => backendState.branchRequests).toBe(2)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.branchKeys[1]).toBe(backendState.branchKeys[0])
    expect(backendState.deleteRequests).toBe(0)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)?.map((a) => a.id)).toEqual([SUGGESTION_ID])
  })

  // A11e final review H1: the guard is the server's own list, plus a flag only the
  // refetch after the failure clears. A later refusal (here a 429, which writes nothing)
  // must not bring Remove back while the row is already the branch's.
  test('a lost response, then a refused retry: Remove highlight stays away, nothing is deleted', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = ['lost', 'rate-limited']
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    await page.getByRole('textbox').fill('Lost from a suggestion')
    await getMenuBranchButton(page).click()
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)

    await getMenuBranchButton(page).click()
    await expect.poll(() => backendState.branchRequests).toBe(2)
    await expect(page.getByText('Too many requests', { exact: false })).toBeVisible()
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)
    // The menu re-renders as it is moved; Remove does not come back.
    await page.mouse.wheel(0, 40)
    await page.setViewportSize({ width: 1279, height: 799 })
    await expect(removeButton(page)).toHaveCount(0)

    expect(backendState.deleteRequests).toBe(0)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)?.map((a) => [a.id, a.kind])).toEqual([
      [SUGGESTION_ID, 'suggestion-branch'],
    ])
  })

  test('a lost response, then typing: Remove highlight stays away, nothing is deleted', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = ['lost']
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    await page.getByRole('textbox').fill('Lost from a suggestion')
    await getMenuBranchButton(page).click()
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)

    // A keystroke clears the shown failure; it must not clear the guard.
    await page.getByRole('textbox').press('End')
    await page.keyboard.type('!')
    await page.mouse.wheel(0, 40)
    await page.setViewportSize({ width: 1279, height: 799 })
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)

    expect(backendState.deleteRequests).toBe(0)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)?.map((a) => [a.id, a.kind])).toEqual([
      [SUGGESTION_ID, 'suggestion-branch'],
    ])
  })

  // A11e final review L1: a failure that may have written, where the refetch shows
  // nothing was (a 500 before the commit), does not hide Remove for good.
  test('a server error that wrote nothing: once the refetch lands, Remove highlight is back', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = [{ code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, message: 'boom' }]
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    const listsBefore = backendState.listAnswers
    await page.getByRole('textbox').fill('Before the commit')
    await getMenuBranchButton(page).click()
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()
    await expect.poll(() => backendState.listAnswers).toBeGreaterThan(listsBefore)
    await expect(removeButton(page)).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    await expect(removeButton(page)).toBeVisible()
    expect(backendState.deleteRequests).toBe(0)
  })

  // A11e final review L2: as the server does (branchMessageFromSelection.ts), a branch
  // request whose source is already a branch's row answers with that branch: the
  // edited retry after a lost response gets the existing branch, and no new row.
  test('a lost response, then an edited retry from the suggestion: the existing branch answers, no second row', async ({
    page,
  }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.branchFailNext = ['lost']
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    await page.getByRole('textbox').fill('First words')
    await getMenuBranchButton(page).click()
    await expect(page.getByText("Couldn't branch. Try again.", { exact: true })).toBeVisible()

    await page.getByRole('textbox').fill('Edited words')
    await getMenuBranchButton(page).click()
    await expect.poll(() => backendState.branchRequests).toBe(2)
    expect(backendState.branchKeys[1]).not.toBe(backendState.branchKeys[0])
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID)?.map((a) => [a.id, a.kind])).toEqual([
      [SUGGESTION_ID, 'suggestion-branch'],
    ])
    expect(backendState.deleteRequests).toBe(0)
  })

  // A11e final review L3: one named group for the controls, and a name per suggestion
  // even when the same words are saved at two places.
  test('suggestion controls sit in one named group; the same words saved twice get different names', async ({
    page,
  }) => {
    await open(page)
    const starts = await page.evaluate(() => {
      const scope = document.querySelector('[data-testid="whole-reply-section"] .assistant-annotation-scope')
      const text = scope?.textContent ?? ''
      const found: number[] = []
      for (let at = text.indexOf('item'); at >= 0; at = text.indexOf('item', at + 1)) found.push(at)
      return found
    })
    expect(starts.length).toBeGreaterThanOrEqual(2)
    backendState.annotationsByMessageId.clear()
    seed([
      { id: 'mock-item-1', kind: 'suggestion', quote: 'item', start: starts[0]! },
      { id: 'mock-item-2', kind: 'suggestion', quote: 'item', start: starts[1]! },
    ])
    await page.reload()

    const group = wholeReplySection(page).getByRole('group', { name: 'Saved suggestions' })
    await expect(group.getByRole('button')).toHaveCount(2)
    await expect(group.getByRole('button', { name: 'Open suggestion “item”', exact: true })).toHaveCount(1)
    await expect(group.getByRole('button', { name: 'Open suggestion “item” (2)', exact: true })).toHaveCount(1)
  })

  test("a branch's highlight offers no Remove highlight, and no Save as suggestion", async ({ page }) => {
    seed([{ id: BRANCH_ID, kind: 'branch', quote: 'Two items:', start: 11 }])
    await open(page)
    await openMenuOnHighlight(page, BRANCH_ID)

    await expect(getMenuBranchButton(page)).toBeVisible()
    await expect(removeButton(page)).toHaveCount(0)
    await expect(saveButton(page)).toHaveCount(0)
    expect(backendState.deleteRequests).toBe(0)
  })

  test('while a branch is pending, Save as suggestion keeps focus and does nothing', async ({ page }) => {
    let openGate = () => {}
    backendState.branchGate = new Promise<void>((resolve) => {
      openGate = resolve
    })
    await open(page)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Pending follow-up')
    await tabUntilFocused(page, getMenuBranchButton(page))
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    await tabUntilFocused(page, saveButton(page))
    await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await expect(saveButton(page)).toBeFocused()
    expect(backendState.suggestRequests).toBe(0)

    openGate()
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.suggestRequests).toBe(0)
  })

  // A11e final review L3: while a save runs, Branch says so and does nothing, as it
  // does while a branch runs.
  test('while Save as suggestion is pending, Branch is busy, says why and does nothing', async ({ page }) => {
    let openGate = () => {}
    backendState.suggestGate = new Promise<void>((resolve) => {
      openGate = resolve
    })
    await open(page)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Waiting follow-up')
    await tabUntilFocused(page, saveButton(page))
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.suggestRequests).toBe(1)

    await page.keyboard.press('Shift+Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await expect(getMenuBranchButton(page)).toHaveAttribute('aria-busy', 'true')
    await expect(getMenuBranchButton(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(getMenuBranchButton(page)).toHaveAccessibleDescription('Updating the highlight…')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    expect(backendState.branchRequests).toBe(0)

    openGate()
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.branchRequests).toBe(0)
  })

  // A11e: Save and Remove keep the menu open until the server answers; a failure is
  // said inline, politely, and the annotations are refetched.
  const SERVER_ERROR = { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, message: 'boom' } as const
  const politeLine = (page: Page, text: string) =>
    page.locator('[data-followup-menu] [aria-live="polite"]').getByText(text, { exact: true })

  test('a failed Save as suggestion keeps the menu and the follow-up, says so, and refetches; again saves', async ({
    page,
  }) => {
    backendState.suggestFailNext = [SERVER_ERROR]
    await open(page)
    await expect.poll(() => backendState.listAnswers).toBeGreaterThan(0)
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Kept follow-up')
    const listRequestsBefore = backendState.listRequests

    await tabUntilFocused(page, saveButton(page))
    await page.keyboard.press('Enter')

    await expect.poll(() => backendState.suggestRequests).toBe(1)
    await expect(politeLine(page, "Couldn't save the suggestion. Try again.")).toBeVisible()
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue('Kept follow-up')
    await expect(saveButton(page)).toBeFocused()
    await expect.poll(() => backendState.listRequests).toBeGreaterThan(listRequestsBefore)
    expect(backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID) ?? []).toEqual([])

    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.suggestRequests).toBe(2)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(wholeReplySection(page).locator('.r6o-annotation').first()).toBeVisible()
    await expect(branchFromReplyButton(page)).toBeFocused()
  })

  test('Save as suggestion on text that is already one says so (plan review L2)', async ({ page }) => {
    backendState.suggestFailNext = [{ code: 'CONFLICT', httpStatus: 409, message: 'SELECTION_ALREADY_SUGGESTED' }]
    await open(page)
    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()

    await saveButton(page).click()

    await expect(politeLine(page, "Couldn't save the suggestion. This text is already a suggestion.")).toBeVisible()
    await expect(getSelectionMenu(page)).toBeVisible()
  })

  test('a failed Remove highlight keeps the menu and the highlight, and says so', async ({ page }) => {
    seed([{ id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 }])
    backendState.deleteFailNext = [SERVER_ERROR]
    await open(page)
    await openMenuOnHighlight(page, SUGGESTION_ID)
    const listRequestsBefore = backendState.listRequests

    await tabUntilFocused(page, removeButton(page))
    await page.keyboard.press('Enter')

    await expect.poll(() => backendState.deleteRequests).toBe(1)
    await expect(politeLine(page, "Couldn't remove the highlight. Try again.")).toBeVisible()
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(removeButton(page)).toBeFocused()
    await expect.poll(() => backendState.listRequests).toBeGreaterThan(listRequestsBefore)

    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(highlightOf(page, SUGGESTION_ID)).toBeVisible()
  })

  // A11e (F7): highlights are painted from design tokens read at runtime, and differ
  // without colour: a branch is underlined solid, a suggestion not at all.
  test('highlights take their colours from the tokens, and differ by underline', async ({ page }) => {
    seed([
      { id: SUGGESTION_ID, kind: 'suggestion', quote: 'Bold lead.', start: 0 },
      { id: BRANCH_ID, kind: 'branch', quote: 'Two items:', start: 11 },
    ])
    await open(page)
    await expect(highlightOf(page, SUGGESTION_ID)).toBeVisible()
    await expect(highlightOf(page, BRANCH_ID)).toBeVisible()

    const painted = await page.evaluate(
      ({ suggestionId, branchId }) => {
        const toRgb = (hex: string) => {
          const value = hex.trim().replace('#', '')
          return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)).join(', ')
        }
        const root = getComputedStyle(document.documentElement)
        const span = (id: string) =>
          getComputedStyle(
            document.querySelector(`[data-testid="whole-reply-section"] .r6o-annotation[data-annotation="${id}"]`)!,
          )
        return {
          branchToken: toRgb(root.getPropertyValue('--color-warning-default')),
          washToken: toRgb(root.getPropertyValue('--color-warning-wash')),
          branchFill: span(branchId).backgroundColor,
          // The library draws the underline as a bottom border (style solid, width 0 by default).
          branchUnderline: `${span(branchId).borderBottomStyle} ${span(branchId).borderBottomWidth}`,
          suggestionFill: span(suggestionId).backgroundColor,
          suggestionUnderline: span(suggestionId).borderBottomWidth,
        }
      },
      { suggestionId: SUGGESTION_ID, branchId: BRANCH_ID },
    )

    expect(painted.branchFill).toBe(`rgba(${painted.branchToken}, 0.1)`)
    expect(painted.suggestionFill).toBe(`rgba(${painted.washToken}, 0.25)`)
    expect(painted.branchUnderline).toBe('solid 1px')
    expect(painted.suggestionUnderline).toBe('0px')
  })

  // P4: a branch from the whole reply is one block; its lines are unpainted, but still take the click.
  test('a whole-reply branch is drawn as one block, a phrase is not', async ({ page }) => {
    seed([
      { id: BRANCH_ID, kind: 'branch', quote: 'Bold lead. Two items:\n\nFirst item\nSecond item', start: 0 },
      { id: SUGGESTION_ID, kind: 'branch', quote: 'Two items', start: 11 },
    ])
    await open(page)
    const blocks = wholeReplySection(page).locator('[data-block-highlight]')
    await expect(blocks).toHaveCount(1)
    await expect(blocks).toHaveAttribute('data-block-highlight', BRANCH_ID)

    const block = (await blocks.boundingBox())!
    for (const text of ['Bold lead.', 'Second item']) {
      const line = (await wholeReplySection(page).getByText(text, { exact: true }).boundingBox())!
      expect(line.y).toBeGreaterThanOrEqual(block.y)
      expect(line.y + line.height).toBeLessThanOrEqual(block.y + block.height)
    }

    const styleOf = (id: string) =>
      highlightOf(page, id).evaluate((span) => {
        const { backgroundColor, borderBottomWidth } = getComputedStyle(span)
        return { backgroundColor, borderBottomWidth }
      })
    expect(await styleOf(BRANCH_ID)).toEqual({ backgroundColor: 'rgba(0, 128, 255, 0)', borderBottomWidth: '0px' })
    expect((await styleOf(SUGGESTION_ID)).borderBottomWidth).toBe('1px')

    await openMenuOnHighlight(page, BRANCH_ID)
  })

  // The whole-reply branch marks the reply as branched, which renders it again after its
  // highlights are drawn: a highlight over two paragraphs must keep both.
  test('a highlight over two paragraphs keeps both when the reply renders again', async ({ page }) => {
    seed([
      { id: BRANCH_ID, kind: 'branch', quote: 'Bold lead. Two items:\n\nFirst item\nSecond item', start: 0 },
      { id: SUGGESTION_ID, kind: 'branch', quote: 'Two items:\n\nFirst item', start: 11 },
    ])
    await open(page)
    await expect(wholeReplySection(page).getByText('This reply already has a branch.')).toBeAttached()
    // Lays the highlights out again, from the ranges they hold by now.
    await page.setViewportSize({ width: 1000, height: 700 })
    await page.waitForTimeout(300)

    const lines = await wholeReplySection(page)
      .locator(`.r6o-annotation[data-annotation="${SUGGESTION_ID}"]`)
      .evaluateAll((spans) => spans.map((span) => span.getBoundingClientRect().top))
    expect(lines).toHaveLength(2)
    const lastLine = (await wholeReplySection(page).getByText('First item', { exact: true }).boundingBox())!
    expect(Math.abs(Math.max(...lines) - lastLine.y)).toBeLessThan(lastLine.height)
  })

  test.describe('by touch', () => {
    test.use({
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
    })

    test('at 390px, a tap on Save as suggestion saves one suggestion', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await open(page)
      await branchFromReplyButton(page).tap()
      await expect(getSelectionMenu(page)).toBeVisible()
      await expectAtLeast24(saveButton(page))

      await saveButton(page).tap()

      await expect.poll(() => backendState.suggestRequests).toBe(1)
      await expect(getSelectionMenu(page)).toHaveCount(0)
      expect(backendState.branchRequests).toBe(0)
    })
  })
})

test.describe('follow-up draft is kept; Escape closes (A11e)', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })

  const openFromReply = async (page: Page) => {
    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()
  }

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await wholeReplySection(page).scrollIntoViewIfNeeded()
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('Escape closes the menu, focus returns to the opener, and reopening restores the follow-up', async ({
    page,
  }) => {
    await openFromReply(page)
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Kept through Escape')

    await page.keyboard.press('Escape')

    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(branchFromReplyButton(page)).toBeFocused()

    await openFromReply(page)
    await expect(page.getByRole('textbox')).toHaveValue('Kept through Escape')
    expect(backendState.branchRequests).toBe(0)
  })

  // Review M2: a drag-opened menu closes on Escape and focus never lands on <body>.
  // Since A11e the drag moves focus into the follow-up box, so the press comes from
  // there; Escape with focus left on the page is pinned in the unit tests.
  test('Escape closes a drag-opened menu from the box the drag focused (review M2)', async ({ page }) => {
    await dragSelectInWholeReply(page, 'Second item')
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Kept through a drag and Escape')

    await page.keyboard.press('Escape')

    await expect(getSelectionMenu(page)).toHaveCount(0)
    // Not left on <body>: the reply's own branch control takes it.
    await expect(branchFromReplyButton(page)).toBeFocused()
    await dragSelectInWholeReply(page, 'Second item')
    await expect(page.getByRole('textbox')).toHaveValue('Kept through a drag and Escape')
  })

  // A11e (story 7): a drag selection moves focus into the follow-up box, so the user
  // can type at once, and the menu stays open (the annotator does not drop the drag).
  for (const pace of [{ name: 'quick', holdMs: 0 }, { name: 'slow', holdMs: 500 }] as const) {
  test(`a ${pace.name} drag selection opens the menu with focus in the follow-up box, and it stays open`, async ({ page }) => {
    await dragSelectInWholeReply(page, 'Second item', { holdMs: pace.holdMs })

    await expect(page.getByRole('textbox')).toBeFocused()
    await page.waitForTimeout(1000)
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toBeFocused()
    await expect(wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation').first()).toBeVisible()

    await page.keyboard.type('Typed straight after the drag')
    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await page.keyboard.press('Enter')

    await expect.poll(() => backendState.branchRequests).toBe(1)
    expect(backendState.branchTexts).toEqual(['Typed straight after the drag'])
    const annotations = backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID) ?? []
    expect(annotations.map((annotation) => annotation.quote)).toEqual(['Second item'])
    await expect(getSelectionMenu(page)).toHaveCount(0)
  })
  }

  for (const close of ['the close button', 'Escape'] as const) {
    test(`closing a drag-opened menu with ${close} lets the same text be dragged again`, async ({ page }) => {
      await dragSelectInWholeReply(page, 'Second item')
      if (close === 'Escape') await page.keyboard.press('Escape')
      else await getSelectionMenu(page).click()
      await expect(getSelectionMenu(page)).toHaveCount(0)
      await expect(wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation')).toHaveCount(0)
      // Nothing is left selected: a press inside a live selection drags the text
      // instead of selecting it, so the next drag over it opened nothing.
      expect(await page.evaluate(() => document.getSelection()?.isCollapsed ?? true)).toBe(true)

      // One drag, not the retrying helper: its recovery click would clear the selection.
      const coords = await getMarkdownTextSelectionCoords(page, 'Second item', 'whole-reply-section')
      await page.mouse.move(coords.startX, coords.startY)
      await page.mouse.down()
      await page.mouse.move(coords.endX, coords.endY)
      await page.mouse.up()
      await expect(getSelectionMenu(page)).toBeVisible()
    })
  }

  // A11e final review L2: a selection made with the keyboard (Shift+Arrow) keeps focus
  // and the selection where they are, so it can still be extended; only a mouse drag
  // moves focus into the follow-up box.
  test('a keyboard selection opens the menu without taking focus or collapsing the selection', async ({ page }) => {
    await page.evaluate(() => {
      const scope = document.querySelector('[data-testid="whole-reply-section"] .model-markdown')!
      // Where caret browsing leaves focus: the reply text (the annotator makes it
      // focusable, tabindex -1), which is where the annotator listens for keyup.
      scope.closest<HTMLElement>('.r6o-annotatable')!.focus()
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        const at = (node.textContent ?? '').indexOf('Second item')
        if (at >= 0) {
          // A caret cannot be moved in static text without caret browsing; a selected
          // first letter can be extended, as caret browsing's Shift+Arrow does.
          document.getSelection()!.setBaseAndExtent(node, at, node, at + 1)
          return
        }
      }
      throw new Error('No "Second item" text in the whole-reply section.')
    })
    await page.keyboard.down('Shift')
    for (let i = 1; i < 'Second item'.length; i += 1) await page.keyboard.press('ArrowRight')
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('Second item')
    // Shift is let go after the selection settles, as a person's is: the annotator reads
    // it 10 ms after the last selectionchange, and opens the menu on the release.
    await page.waitForTimeout(100)
    await page.keyboard.up('Shift')

    await expect(getSelectionMenu(page)).toBeVisible()
    await page.waitForTimeout(500)
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).not.toBeFocused()
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('Second item')
  })

  test('a draft typed after a drag comes back when the same reply is opened again', async ({
    page,
  }) => {
    await dragSelectInWholeReply(page, 'Second item')
    await page.getByRole('textbox').fill('Kept from a drag')
    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)

    await dragSelectInWholeReply(page, 'First item')
    await expect(page.getByRole('textbox')).toHaveValue('Kept from a drag')
  })

  test('the close button keeps the follow-up too', async ({ page }) => {
    await openFromReply(page)
    await page.getByRole('textbox').fill('Kept through close')

    await getSelectionMenu(page).click()
    await expect(getSelectionMenu(page)).toHaveCount(0)

    await openFromReply(page)
    await expect(page.getByRole('textbox')).toHaveValue('Kept through close')
  })

  test('Tab out of the menu (the library closes it) keeps the follow-up too', async ({ page }) => {
    await openFromReply(page)
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Kept through Tab')
    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()

    // Past Branch, the popup's end focus guard hands focus back and closes it.
    for (let presses = 0; presses < 4 && (await getSelectionMenu(page).count()) > 0; presses += 1) {
      await page.keyboard.press('Tab')
    }
    await expect(getSelectionMenu(page)).toHaveCount(0)

    await openFromReply(page)
    await expect(page.getByRole('textbox')).toHaveValue('Kept through Tab')
  })

  // A13 B-09: the start guard hands focus back without closing the popup (only
  // floating-ui's end guard reports a focus-out), which left the menu open with
  // focus outside it. Focus settling outside now closes it.
  test('Shift+Tab out of the menu closes it, lands on the previous control and keeps the follow-up', async ({
    page,
  }) => {
    await openFromReply(page)
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type('Kept through Shift+Tab')
    // The control before the menu in tab order, read before leaving it.
    await page.evaluate(() => {
      const portal = document.querySelector('[data-floating-ui-portal]')!
      const tabbables = Array.from(
        document.querySelectorAll<HTMLElement>('a[href], button, input, textarea, select, [tabindex]'),
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.closest('[data-floating-ui-portal]') &&
          element.getClientRects().length > 0 &&
          !!(element.compareDocumentPosition(portal) & Node.DOCUMENT_POSITION_FOLLOWING),
      )
      tabbables.at(-1)?.setAttribute('data-e2e-before-menu', '')
    })
    const previous = page.locator('[data-e2e-before-menu]')
    await expect(previous).toHaveCount(1)

    // textbox ← three suggestions ← close ← start guard → out: press until focus
    // is outside the popup, never on body on the way.
    const focusInPopup = () =>
      page.evaluate(() => !!document.activeElement?.closest('[data-floating-ui-portal]'))
    for (let presses = 0; presses < 8 && (await focusInPopup()); presses += 1) {
      await page.keyboard.press('Shift+Tab')
      expect(await page.evaluate(() => document.activeElement === document.body), 'focus is never on body').toBe(false)
    }
    expect(await focusInPopup()).toBe(false)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(previous).toBeFocused()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)

    await openFromReply(page)
    await expect(page.getByRole('textbox')).toHaveValue('Kept through Shift+Tab')
  })

  test('a sent branch discards the draft', async ({ page }) => {
    await openFromReply(page)
    await branchWithFollowup(page, 'Sent follow-up')
    await expect.poll(() => backendState.branchRequests).toBe(1)
    await expect(getSelectionMenu(page)).toHaveCount(0)

    // FA-17: the whole reply now has a branch, so its button says so instead of
    // opening; part of the reply still opens the menu, with no draft in it.
    await expect(branchFromReplyButton(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(wholeReplySection(page).getByText('This reply already has a branch.')).toBeAttached()
    await dragSelectInWholeReply(page, 'Second item')
    await expect(page.getByRole('textbox')).toHaveValue('')
  })

  test('drafts are per reply: another reply opens empty', async ({ page }) => {
    await openFromReply(page)
    await page.getByRole('textbox').fill('Only for the first reply')
    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)

    const tallSection = page.getByTestId('tall-reply-section')
    await tallSection.scrollIntoViewIfNeeded()
    await tallSection.getByRole('button', { name: 'Branch from this reply' }).click()
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue('')
  })
})

// A11e (owner d-06 item 1): a refused or failed branch keeps the menu open over the
// typed follow-up, says why in the menu's polite region, keeps focus on Branch, and
// leaves no highlight once the menu is closed. A retry sends the same idempotency key,
// so a lost response is replayed as one branch.
test.describe('a refused branch keeps the menu, the text and a reason (A11e)', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })
  const persistedWholeReplyAnnotations = () =>
    backendState.annotationsByMessageId.get(WHOLE_REPLY_MESSAGE_ID) ?? []
  const wholeReplyHighlights = (page: Page) =>
    wholeReplySection(page).locator('.r6o-span-highlight-layer .r6o-annotation')

  /** Keyboard only: open from the reply, type, Tab to Branch and press Enter. */
  const branchFromKeyboard = async (page: Page, followupText: string) => {
    await branchFromReplyButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type(followupText)
    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await page.keyboard.press('Enter')
  }

  /**
   * The list request count once the page's hydration requests have all landed: the
   * same on two reads 300 ms apart (review L). A snapshot taken earlier could count
   * a late hydration request as a refetch, or miss one.
   */
  const settledListRequests = async () => {
    let previous = -1
    await expect
      .poll(
        () => {
          const current = backendState.listRequests
          const settled = current > 0 && current === previous
          previous = current
          return settled
        },
        { intervals: [300], timeout: 10_000 },
      )
      .toBe(true)
    return backendState.listRequests
  }

  const expectRefusalShown = async (page: Page, followupText: string, reason: string) => {
    const line = page.getByText(reason, { exact: true })
    await expect(line).toBeVisible()
    // Announced politely: inside the menu's polite region.
    await expect(page.locator('[aria-live="polite"]').getByText(reason, { exact: true })).toHaveCount(1)
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue(followupText)
    await expect(getMenuBranchButton(page)).toBeFocused()
    await expect(getMenuBranchButton(page)).not.toHaveAttribute('aria-busy')
    await expect(getMenuBranchButton(page)).toHaveAccessibleDescription(reason)
  }

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await wholeReplySection(page).scrollIntoViewIfNeeded()
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  const REFUSALS = [
    {
      label: '403 credits',
      failure: { code: 'FORBIDDEN', httpStatus: 403, message: 'INSUFFICIENT_CREDITS' },
      reason: "Couldn't branch. You've used your token allowance. Contact us to request more.",
    },
    {
      label: '400 unsupported model',
      failure: { code: 'BAD_REQUEST', httpStatus: 400, message: 'Unsupported model "gpt-5". Allowed models: placeholder' },
      reason: "Couldn't branch. This conversation's model isn't available on this server.",
    },
    {
      label: '412 missing key',
      failure: { code: 'PRECONDITION_FAILED', httpStatus: 412, message: 'OPENAI_API_KEY is required for model "gpt-5".' },
      reason: "Couldn't branch. This server isn't set up for this model yet.",
    },
    {
      label: '409 reply already branched',
      failure: { code: 'CONFLICT', httpStatus: 409, message: 'SELECTION_ALREADY_BRANCHED' },
      reason: "Couldn't branch. This reply already has a branch.",
    },
  ] as const

  for (const { label, failure, reason } of REFUSALS) {
    test(`${label}: the menu, the follow-up and a reason stay, focus on Branch; closing leaves no highlight`, async ({
      page,
    }) => {
      backendState.branchFailNext = [failure]
      const listRequestsBefore = await settledListRequests()

      await branchFromKeyboard(page, 'Refused follow-up')
      await expect.poll(() => backendState.branchRequests).toBe(1)

      await expectRefusalShown(page, 'Refused follow-up', reason)
      expect(persistedWholeReplyAnnotations()).toHaveLength(0)
      // A refusal writes nothing, so nothing is refetched (review M3).
      expect(backendState.listRequests).toBe(listRequestsBefore)

      // The next keystroke clears the reason.
      await page.getByRole('textbox').press('End')
      await page.keyboard.type('!')
      await expect(page.getByText(reason, { exact: true })).toHaveCount(0)

      await page.keyboard.press('Escape')
      await expect(getSelectionMenu(page)).toHaveCount(0)
      await expect(wholeReplyHighlights(page)).toHaveCount(0)
      expect(backendState.branchRequests).toBe(1)
    })
  }

  test('409 on a drag selection names the text, not the reply (review M5)', async ({ page }) => {
    backendState.branchFailNext = [{ code: 'CONFLICT', httpStatus: 409, message: 'SELECTION_ALREADY_BRANCHED' }]
    await selectMarkdownTextAndWaitForMenu(page, QUOTE)
    await branchWithFollowup(page, 'Dragged follow-up')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    const reason = "Couldn't branch. This text already has a branch. Select different text."
    await expect(page.getByText(reason, { exact: true })).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue('Dragged follow-up')
    // A mouse press on Branch never takes focus (its mouse-down default is prevented),
    // so a mouse user stays in the follow-up box, ready to edit (review H2).
    await expect(page.getByRole('textbox')).toBeFocused()
  })

  test('a lost response: Branch again sends the same key, and one branch exists', async ({ page }) => {
    backendState.branchFailNext = ['lost']

    await branchFromKeyboard(page, 'Lost follow-up')
    await expect.poll(() => backendState.branchRequests).toBe(1)
    // route.abort() drops the whole batch: the branch request travelled alone (review L4).
    expect(backendState.branchBatches).toEqual([['branchAndSendFollowup']])
    await expectRefusalShown(page, 'Lost follow-up', "Couldn't branch. Try again.")

    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(2)
    await expect(getSelectionMenu(page)).toHaveCount(0)

    expect(backendState.branchKeys[1]).toBe(backendState.branchKeys[0])
    expect(persistedWholeReplyAnnotations()).toHaveLength(1)
    await expect(wholeReplyHighlights(page).first()).toBeVisible()
  })

  test('a lost response, then an edited retry: refused as a duplicate, the branch shown, the edit kept (review M3)', async ({
    page,
  }) => {
    backendState.branchFailNext = ['lost']
    backendState.refuseDuplicateSelection = true
    const listRequestsBefore = await settledListRequests()

    await branchFromKeyboard(page, 'First text')
    await expect.poll(() => backendState.branchRequests).toBe(1)
    await expectRefusalShown(page, 'First text', "Couldn't branch. Try again.")
    // The server wrote the branch before the response was lost; the refetch finds it.
    await expect.poll(() => backendState.listRequests).toBeGreaterThan(listRequestsBefore)
    expect(persistedWholeReplyAnnotations()).toHaveLength(1)

    // Edit the follow-up, then Branch again.
    await page.keyboard.press('Shift+Tab')
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.press('End')
    await page.keyboard.type(' (edited)')
    await page.keyboard.press('Tab')
    await expect(getMenuBranchButton(page)).toBeFocused()
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(2)

    // A fresh key: not replayed as a success with the first text, but refused.
    expect(backendState.branchKeys[1]).not.toBe(backendState.branchKeys[0])
    expect(backendState.branchTexts).toEqual(['First text', 'First text (edited)'])
    await expectRefusalShown(page, 'First text (edited)', "Couldn't branch. This reply already has a branch.")
    expect(persistedWholeReplyAnnotations()).toHaveLength(1)

    // Closed: the branch the server holds is the one highlighted.
    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)
    await expect(wholeReplyHighlights(page).first()).toBeVisible()
  })

  test('a server error refetches the reply (the branch may exist) and keeps the menu (review M3)', async ({ page }) => {
    backendState.branchFailNext = [{ code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, message: 'boom' }]
    const listRequestsBefore = await settledListRequests()

    await branchFromKeyboard(page, 'Server error follow-up')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    await expectRefusalShown(page, 'Server error follow-up', "Couldn't branch. Try again.")
    await expect.poll(() => backendState.listRequests).toBeGreaterThan(listRequestsBefore)
  })

  test('rate limited: says so, and a retry sends the same key', async ({ page }) => {
    backendState.branchFailNext = ['rate-limited']

    await branchFromKeyboard(page, 'Too fast')
    await expect.poll(() => backendState.branchRequests).toBe(1)
    await expectRefusalShown(page, 'Too fast', "Couldn't branch. Too many requests — please slow down. Try again.")

    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(2)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.branchKeys[1]).toBe(backendState.branchKeys[0])
    expect(persistedWholeReplyAnnotations()).toHaveLength(1)
  })

  test('an unknown conflict: the retry sends a fresh key, once (review M6)', async ({ page }) => {
    const unknownConflict = { code: 'CONFLICT', httpStatus: 409, message: 'Idempotency record exists without a branch node link.' } as const
    backendState.branchFailNext = [unknownConflict, unknownConflict]

    await branchFromKeyboard(page, 'Conflicted')
    await expect.poll(() => backendState.branchRequests).toBe(1)
    await expectRefusalShown(page, 'Conflicted', "Couldn't branch. Try again.")

    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(2)
    // The one renewal is spent: the line no longer says "Try again." (review L), but
    // Branch still works and keeps the renewed key.
    await expect(page.getByText("Couldn't branch.", { exact: true })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(3)
    await expect(getSelectionMenu(page)).toHaveCount(0)

    const [first, second, third] = backendState.branchKeys
    expect(second).not.toBe(first)
    expect(third).toBe(second)
  })

  test('a stored failure shows again only over the selection it came from (review M4)', async ({ page }) => {
    const reason = "Couldn't branch. This reply already has a branch."
    backendState.branchFailNext = [{ code: 'CONFLICT', httpStatus: 409, message: 'SELECTION_ALREADY_BRANCHED' }]

    await branchFromKeyboard(page, 'Kept with its failure')
    await expect(page.getByText(reason, { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)

    // Another selection on the same reply: the text comes back, the failure does not.
    await dragSelectInWholeReply(page, 'Second item')
    await expect(page.getByRole('textbox')).toHaveValue('Kept with its failure')
    await expect(page.getByText(reason, { exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(getSelectionMenu(page)).toHaveCount(0)

    // The same selection (the whole reply) again: its failure is shown with the text.
    await branchFromReplyButton(page).click()
    await expect(page.getByRole('textbox')).toHaveValue('Kept with its failure')
    await expect(page.getByText(reason, { exact: true })).toBeVisible()
  })
})

// A11d (P5.1–P5.3; A12a C7): the follow-up menu sizes itself from the space it
// is given, with no pinned width and no mouse-up clamp to rescue it, so it fits
// at 390, after the window shrinks with the menu open, at 200% zoom, and when
// it is opened by touch (which never fired the old clamp). In the conversation
// panel the message list is its size container; this fixture has none, so the
// menu sizes from the viewport, and "fits" means inside the viewport with no
// page-level horizontal scroll. The panel case is the reflow harness's.
const expectMenuFits = async (page: Page, label: string) => {
  const menu = getSelectionMenu(page).locator('xpath=..')
  await expect(menu).toBeVisible()
  // floating-ui places the popup a frame or two after it mounts or the window resizes.
  await expect
    .poll(
      () =>
        menu.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return rect.left >= 0 && rect.right <= document.documentElement.clientWidth
        }),
      { message: `${label}: the menu box is inside the viewport` },
    )
    .toBe(true)
  const pageOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(pageOverflow, `${label}: page-level horizontal overflow (px)`).toBeLessThanOrEqual(0)
}

test.describe('follow-up menu fits the space it is given (A11d)', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })

  const openAt = async (page: Page, width: number) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    await wholeReplySection(page).scrollIntoViewIfNeeded()
  }

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('at 390px the open menu is inside the viewport, with no page overflow', async ({ page }) => {
    await openAt(page, 390)
    await branchFromReplyButton(page).click()

    await expectMenuFits(page, '390px')
    // Its input and Branch stay reachable.
    await expect(page.getByRole('textbox')).toBeInViewport()
    await expect(getMenuBranchButton(page)).toBeInViewport()
  })

  test('opened at 1440px, the menu still fits after the window shrinks to 390px', async ({ page }) => {
    await openAt(page, 1440)
    await branchFromReplyButton(page).click()
    await expectMenuFits(page, '1440px')
    // A click inside the open menu: the mouse-up the old clamp listened for.
    await page.getByRole('textbox').click()

    await page.setViewportSize({ width: 390, height: 900 })

    await expectMenuFits(page, '1440px → 390px')
    await expect(getMenuBranchButton(page)).toBeInViewport()
  })

  test('at 200% zoom (1440px at 200% is 720 CSS px) the menu fits', async ({ page }) => {
    await openAt(page, 720)
    await branchFromReplyButton(page).click()

    await expectMenuFits(page, '200% zoom')
  })

  test.describe('opened by touch', () => {
    test.use({
      hasTouch: true,
      isMobile: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
    })

    test('a tap on "Branch from this reply" at 390px opens a menu that fits', async ({ page }) => {
      await openAt(page, 390)
      await branchFromReplyButton(page).tap()

      await expectMenuFits(page, 'touch at 390px')
      await expect(getMenuBranchButton(page)).toBeInViewport()
    })
  })
})

// A11a review: the follow-up input takes focus when "Branch from this reply" opens the menu.
// On a reply taller than the viewport, focusing it before the popup is positioned would scroll
// the page to where the popup first mounts (the top of the reply), and the popup would then move
// to its real place below the reply — off screen, with focus inside it.
test.describe('whole-reply branch action on a reply taller than the viewport', () => {
  let backendState: MockBackendState
  let pageErrors: Error[]

  const tallReplySection = (page: Page) => page.getByTestId('tall-reply-section')
  const branchFromReplyButton = (page: Page) =>
    tallReplySection(page).getByRole('button', { name: 'Branch from this reply' })

  // The popup is placed asynchronously (floating-ui, plus Recogito's throttled bounds), so
  // wait until the input has stopped moving before asserting where it ended up.
  const waitUntilStill = async (page: Page, selector: string) => {
    let previous = ''
    let stableFor = 0
    for (let tries = 0; tries < 40 && stableFor < 4; tries += 1) {
      const box = await page.evaluate((sel) => {
        const rect = document.querySelector(sel)?.getBoundingClientRect()
        return rect ? `${Math.round(rect.top)}:${Math.round(rect.left)}:${window.scrollY}` : ''
      }, selector)
      stableFor = box !== '' && box === previous ? stableFor + 1 : 0
      previous = box
      await page.waitForTimeout(100)
    }
  }

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  // The fixture self-check: the case below means nothing if the reply fits on screen.
  test('the reply is more than two viewports tall', async ({ page }) => {
    const viewport = page.viewportSize()
    const box = await tallReplySection(page).boundingBox()
    expect(viewport).not.toBeNull()
    expect(box?.height ?? 0).toBeGreaterThan((viewport?.height ?? 0) * 2)
  })

  test('Enter on "Branch from this reply" leaves the focused follow-up input on screen', async ({
    page,
  }) => {
    const button = branchFromReplyButton(page)
    await button.scrollIntoViewIfNeeded()
    await expect(button).toBeInViewport()
    await button.focus()

    await page.keyboard.press('Enter')

    await expect(getSelectionMenu(page)).toBeVisible()
    const input = page.getByRole('textbox')
    await expect(input).toBeFocused()
    await waitUntilStill(page, 'textarea')

    await expect(input).toBeFocused()
    await expect(input).toBeInViewport()
    // The page was not scrolled away from where the user activated the button.
    await expect(button).toBeInViewport()
    expect(backendState.branchRequests).toBe(0)
  })
})

// A12a M2: "Branch from this reply", like the end of a drag, adds a client annotation and
// selects it, and the menu belongs to that selection. When the reply's annotations answer
// landed after that, hydration replaced everything the annotator held, the selection went with
// it, and the menu closed (or never opened). Each case holds that answer 800 ms, opens the menu
// before it lands, and checks the menu outlives it; the answer is still drawn once it closes.
test.describe('a late annotations answer leaves the follow-up menu open (A12a M2)', () => {
  const LIST_DELAY_MS = 800
  const FOLLOWUP = 'Still here after the answer?'
  const SEEDED_ID = 'mock-seeded-1'
  let backendState: MockBackendState
  let pageErrors: Error[]

  const wholeReplySection = (page: Page) => page.getByTestId('whole-reply-section')
  const branchFromReplyButton = (page: Page) =>
    wholeReplySection(page).getByRole('button', { name: 'Branch from this reply' })

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    backendState.listDelayMs = LIST_DELAY_MS
    // A server annotation on the whole reply, so the late answer carries something to draw.
    const createdAt = new Date().toISOString()
    backendState.annotationsByMessageId.set(WHOLE_REPLY_MESSAGE_ID, [
      {
        id: SEEDED_ID,
        messageId: WHOLE_REPLY_MESSAGE_ID,
        leadsToNodeId: null,
        kind: 'branch',
        quote: 'Bold lead.',
        startOffset: 0,
        endOffset: 10,
        selectorJson: { selector: [{ quote: 'Bold lead.', start: 0, end: 10 }] },
        createdByUserId: 'mock-user',
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
      },
    ])
    await installMockTrpcBackend(page, backendState)
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  const openAt = async (page: Page, width: number) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
  }

  const expectMenuOutlivesTheAnswer = async (page: Page) => {
    // The answer had not landed when the menu opened: the race this case is about.
    expect(backendState.listAnswers).toBe(0)
    await page.getByRole('textbox').fill(FOLLOWUP)
    await expect.poll(() => backendState.listAnswers).toBeGreaterThan(0)
    // Time for the client to take the answer and hydrate (a few frames is enough).
    await page.waitForTimeout(500)
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveValue(FOLLOWUP)
  }

  for (const width of [1440, 390]) {
    test(`at ${width}px, "Branch from this reply" keeps its menu when the answer lands after the press`, async ({
      page,
    }) => {
      await openAt(page, width)
      await wholeReplySection(page).scrollIntoViewIfNeeded()
      await branchFromReplyButton(page).click()
      await expect(getSelectionMenu(page)).toBeVisible()

      await expectMenuOutlivesTheAnswer(page)

      // Closing the menu lets the held answer in: the server's annotation is drawn.
      await getSelectionMenu(page).click()
      await expect(getSelectionMenu(page)).toHaveCount(0)
      await expect(
        wholeReplySection(page).locator(`.r6o-annotation[data-annotation="${SEEDED_ID}"]`).first(),
      ).toBeVisible()
      expect(backendState.branchRequests).toBe(0)
    })
  }

  test('at 1440px, a drag selection keeps its menu when the answer lands after the drag', async ({
    page,
  }) => {
    await openAt(page, 1440)
    await selectMarkdownTextAndWaitForMenu(page, QUOTE)

    await expectMenuOutlivesTheAnswer(page)

    await getMenuBranchButton(page).click()
    await expect.poll(() => backendState.branchRequests).toBe(1)
    expect(backendState.branchTexts).toEqual([FOLLOWUP])
  })
})

// Review F3: the Suggest path (a long press until A11e's R-07; the visible Save as
// suggestion button since) re-kinds its annotation and clears the selection before the
// server answers. The hydration hold (A12a M2) must not replace the annotator's
// store on that clear, or the provisional highlight blinks out until the answer lands.
test.describe('Save as suggestion keeps its highlight while the server answers', () => {
  const SUGGEST_HOLD_MS = 1200
  let backendState: MockBackendState
  let pageErrors: Error[]

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('at 1440px, the suggestion stays highlighted through a held answer', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
    // Hydration has run: nothing is held back for the selection to release.
    await expect.poll(() => backendState.listAnswers).toBeGreaterThan(0)

    await selectMarkdownTextAndWaitForMenu(page, QUOTE)
    const highlights = page.locator('[data-testid="markdown-annotation-section"] .r6o-annotation')
    await expect(highlights.first()).toBeVisible()

    let releaseSuggest = () => {}
    backendState.suggestGate = new Promise<void>((resolve) => {
      releaseSuggest = resolve
    })
    await page.getByRole('button', { name: 'Save as suggestion' }).click()
    await expect.poll(() => backendState.suggestRequests).toBe(1)

    // While the answer is held, the provisional highlight never goes.
    const samples: number[] = []
    for (let elapsed = 0; elapsed < SUGGEST_HOLD_MS; elapsed += 100) {
      samples.push(await highlights.count())
      await page.waitForTimeout(100)
    }
    expect(samples.every((count) => count > 0), `highlights while held: ${samples.join(',')}`).toBe(true)

    releaseSuggest()
    // N3 (A11e): nor after the answer, when the menu closes and the held list lands.
    await expect.poll(() => backendState.suggestRequests).toBe(1)
    const after: number[] = []
    for (let elapsed = 0; elapsed < SUGGEST_HOLD_MS; elapsed += 100) {
      after.push(await highlights.count())
      await page.waitForTimeout(100)
    }
    expect(after.every((count) => count > 0), `highlights after the answer: ${after.join(',')}`).toBe(true)
    await expect(getSelectionMenu(page)).toHaveCount(0)
    expect(backendState.branchRequests).toBe(0)
  })
})

// A11e final review L2: on a coarse pointer (a phone), a drag selection does not move
// focus into the follow-up box: that would open the soft keyboard and drop the native
// selection handles. The menu opens, the selection stays.
test.describe('a drag selection on a coarse pointer keeps the selection (A11e final review L2)', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36',
  })
  let backendState: MockBackendState
  let pageErrors: Error[]

  test.beforeEach(async ({ page }) => {
    pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))
    backendState = createMockBackendState()
    await installMockTrpcBackend(page, backendState)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/e2e.html?fixture=markdown')
    await expect(page.getByTestId('e2e-page-title')).toBeVisible()
  })

  test.afterEach(() => {
    expect(backendState.unhandledProcedures).toEqual([])
    expect(pageErrors).toHaveLength(0)
  })

  test('the menu opens, focus stays out of the follow-up box, and the selection is kept', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the emulated pointer is coarse').toBe(true)
    await dragSelectInWholeReply(page, 'Second item')

    await page.waitForTimeout(500)
    await expect(getSelectionMenu(page)).toBeVisible()
    await expect(page.getByRole('textbox')).not.toBeFocused()
    expect(await page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(false)
  })
})
