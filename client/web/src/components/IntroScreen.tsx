import { Button } from './ui/button'
import { Cluster, Container, Stack } from './ui/layout'
import { GUIDED_EXAMPLE_KEY, useGuidedExampleEntry } from './guidance/useGuidedExampleEntry'

/**
 * The first-run slot (A10): the no-workspaces state of the main region. It
 * carries the same create actions as the sidebar, through the same hook, so
 * the screen never tells the user to do something it does not let them do.
 * A09: Try guided example leads, New blank workspace is secondary, and the
 * other examples sit quieter below; a guided create opens its main topic and
 * hands focus to the guide. The heading is the reflow harness's anchor for
 * the empty signed-in state and stays as it is.
 */
export const IntroScreen = () => {
  const { examples, createBlank, createFromExample, tryGuidedExample, pendingKey, error, isAvailable } =
    useGuidedExampleEntry()
  const otherPending = (key: string) => pendingKey !== null && pendingKey !== key
  const otherExamples = examples.filter(({ key }) => key !== GUIDED_EXAMPLE_KEY)

  return (
    <section
      aria-labelledby="intro-heading"
      className="flex min-h-96 flex-1 flex-col items-center justify-center bg-bg-default px-6 py-8 text-center"
    >
      <Container width="prose">
        <Stack gap="4" align="center">
          <p className="m-0 text-caption font-medium uppercase tracking-wide text-text-muted">Trellis</p>
          <h1 id="intro-heading" className="m-0 text-display font-medium text-text-default">
            Start by opening or creating a workspace
          </h1>
          <p className="m-0 text-body text-text-muted">
            New here? The guided example walks you through one branch in about three minutes.
          </p>
          <Cluster gap="2" justify="center">
            <Button
              onClick={tryGuidedExample}
              pending={pendingKey === GUIDED_EXAMPLE_KEY}
              disabled={!isAvailable || otherPending(GUIDED_EXAMPLE_KEY)}
            >
              Try guided example
            </Button>
            <Button
              variant="secondary"
              onClick={createBlank}
              pending={pendingKey === 'blank'}
              disabled={!isAvailable || otherPending('blank')}
            >
              New blank workspace
            </Button>
          </Cluster>
          {error ? (
            <p role="alert" className="m-0 text-caption text-error-default">
              {error}
            </p>
          ) : null}
          <Stack gap="1" align="center">
            <p className="m-0 text-caption text-text-muted">Or start from another example</p>
            <Cluster gap="1" justify="center">
              {/* No title attribute: the visible label is the accessible name. The
                  descriptions live in the sidebar popover. */}
              {otherExamples.map(({ key, title }) => (
                <Button
                  key={key}
                  variant="ghost"
                  size="sm"
                  onClick={() => createFromExample(key)}
                  pending={pendingKey === key}
                  disabled={!isAvailable || otherPending(key)}
                >
                  {title}
                </Button>
              ))}
            </Cluster>
          </Stack>
        </Stack>
      </Container>
    </section>
  )
}
