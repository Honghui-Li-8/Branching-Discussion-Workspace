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

type MockBackendState = {
  annotationsByMessageId: Map<string, PersistedAnnotation[]>
  branchResultByIdempotencyKey: Map<string, MockBranchFollowupResult>
  nextAnnotationNumber: number
  nextBranchNodeNumber: number
  listRequests: number
  branchRequests: number
  // The follow-up `text` of every branchAndSendFollowup request, in order.
  branchTexts: string[]
  // While set, every branchAndSendFollowup response waits on it: the in-flight window.
  branchGate: Promise<void> | null
  // messageSuggestFromSelection requests so far, and a gate its responses wait on.
  suggestRequests: number
  suggestGate: Promise<void> | null
  // How long every messageAnnotationsByMessage response is held: a slow network.
  listDelayMs: number
  // messageAnnotationsByMessage responses delivered to the page so far.
  listAnswers: number
  // Any procedure the UI calls that this mock does not model. Asserted empty by every
  // test so a client-side procedure rename cannot silently rot the mock again.
  unhandledProcedures: string[]
}

const createMockBackendState = (): MockBackendState => ({
  annotationsByMessageId: new Map(),
  branchResultByIdempotencyKey: new Map(),
  nextAnnotationNumber: 1,
  nextBranchNodeNumber: 1,
  listRequests: 0,
  branchRequests: 0,
  branchTexts: [],
  branchGate: null,
  suggestRequests: 0,
  suggestGate: null,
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

        const lookupKey = `${input.messageId}:${input.idempotencyKey}`
        const existing = state.branchResultByIdempotencyKey.get(lookupKey)
        if (existing) return { result: { data: existing } }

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
const getMarkdownTextSelectionCoords = async (page: Page, targetText: string) => {
  const coords = await page.evaluate((target: string) => {
    const scope = document.querySelector(
      '[data-testid="markdown-annotation-section"] .model-markdown',
    )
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
  }, targetText)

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

    await branchFromReplyButton(page).click()
    await expect(getSelectionMenu(page)).toBeVisible()
    await page.getByRole('textbox').fill('Second follow-up')
    const pendingBranchButton = page.getByRole('button', { name: /^Branch(ing…)?$/ })
    await expect(pendingBranchButton).toBeDisabled()

    openGate()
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

  test('keyboard activation while a branch is pending makes no second call', async ({ page }) => {
    let openGate = () => {}
    backendState.branchGate = new Promise<void>((resolve) => {
      openGate = resolve
    })

    await openMenuAndTypeFromKeyboard(page, 'First follow-up')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect.poll(() => backendState.branchRequests).toBe(1)

    await openMenuAndTypeFromKeyboard(page, 'Second follow-up')
    const pendingBranchButton = page.getByRole('button', { name: 'Branching…' })
    await expect(pendingBranchButton).toBeDisabled()
    // Disabled: Tab passes it by, and nothing the keyboard does from there branches.
    await page.keyboard.press('Tab')
    await expect(pendingBranchButton).not.toBeFocused()
    await page.keyboard.press('Space')
    await page.keyboard.press('Enter')
    expect(backendState.branchRequests).toBe(1)

    openGate()
    await expect.poll(() => persistedWholeReplyAnnotations().length).toBe(1)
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

// Review F3: the long-press Suggest path re-kinds its annotation and clears the selection
// before the server answers. The hydration hold (A12a M2) must not replace the annotator's
// store on that clear, or the provisional highlight blinks out until the answer lands.
test.describe('a long-press Suggest keeps its highlight while the server answers', () => {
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
    const branch = getMenuBranchButton(page)
    const box = await branch.boundingBox()
    if (!box) throw new Error('No box for the menu Branch button.')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(2300)
    await page.mouse.up()
    await expect.poll(() => backendState.suggestRequests).toBe(1)

    // While the answer is held, the provisional highlight never goes.
    const samples: number[] = []
    for (let elapsed = 0; elapsed < SUGGEST_HOLD_MS; elapsed += 100) {
      samples.push(await highlights.count())
      await page.waitForTimeout(100)
    }
    expect(samples.every((count) => count > 0), `highlights while held: ${samples.join(',')}`).toBe(true)

    releaseSuggest()
    await expect(highlights.first()).toBeVisible()
    expect(backendState.branchRequests).toBe(0)
  })
})
