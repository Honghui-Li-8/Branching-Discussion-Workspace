// A13 — a11y fixtures for ui/disclosure (registry: testing/uiFixtures.ts).
// Three primitives share this module, so each is an opened primitive with
// its own fixture and its own absent-before/present-after guard. All three
// open inline: nothing here portals.
import type { UiModuleFixtures } from '../../testing/uiFixtures'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from './disclosure'

const fixtures: UiModuleFixtures = {
  module: 'disclosure',
  render: 'trigger',
  openPrimitives: ['Accordion', 'Collapsible', 'Tabs'],
  fixtures: [
    {
      name: 'accordion, item opened',
      audits: 'open',
      primitive: 'Accordion',
      where: 'inline',
      // The named section is the consumer's (an FAQ block); Radix's Accordion
      // root has no role, and the keyboard contract needs a container.
      render: () => (
        <section aria-label="Questions">
          <Accordion type="single" collapsible>
            <AccordionItem value="branch">
              <AccordionTrigger>What is a branch?</AccordionTrigger>
              <AccordionContent>A focused child discussion split off a specific span.</AccordionContent>
            </AccordionItem>
            <AccordionItem value="merge">
              <AccordionTrigger>What happens on merge?</AccordionTrigger>
              <AccordionContent>The conclusion returns to the parent conversation.</AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'What is a branch?' }))
      },
      proof: { role: 'region', name: 'What is a branch?' },
    },
    {
      // Radix does not render closed Collapsible content, so the text is absent before.
      name: 'collapsible, opened',
      audits: 'open',
      primitive: 'Collapsible',
      where: 'inline',
      render: () => (
        <Collapsible>
          <CollapsibleTrigger>Show details</CollapsibleTrigger>
          <CollapsibleContent>
            <p>Collapsible body</p>
          </CollapsibleContent>
        </Collapsible>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.click(screen.getByRole('button', { name: 'Show details' }))
      },
      proof: { text: 'Collapsible body' },
    },
    {
      // Radix Tabs activate on mousedown, not click. The inactive panel is
      // rendered `hidden` and empty, so its role is absent until it activates.
      name: 'tabs, second tab activated',
      audits: 'open',
      primitive: 'Tabs',
      where: 'inline',
      render: () => (
        <Tabs defaultValue="messages">
          <TabsList aria-label="Sidebar view">
            <TabsTrigger value="messages">Messages</TabsTrigger>
            <TabsTrigger value="outline">Outline</TabsTrigger>
          </TabsList>
          <TabsContent value="messages">The conversation, message by message.</TabsContent>
          <TabsContent value="outline">The folder-path outline view.</TabsContent>
        </Tabs>
      ),
      open: ({ screen, fireEvent }) => {
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Outline' }))
      },
      proof: { role: 'tabpanel', name: 'Outline' },
    },
  ],
  keyboard: [
    {
      kind: 'composite',
      fixture: 'accordion, item opened',
      source: 'radix',
      container: { role: 'region', name: 'Questions' },
      item: { role: 'button' },
      keys: ['ArrowDown', 'ArrowUp', 'Home', 'End'],
    },
    {
      kind: 'composite',
      fixture: 'tabs, second tab activated',
      source: 'radix',
      container: { role: 'tablist', name: 'Sidebar view' },
      item: { role: 'tab' },
      keys: ['ArrowRight', 'ArrowLeft', 'Home', 'End'],
    },
    {
      kind: 'native',
      note: 'Accordion and Collapsible triggers are buttons: Enter and Space toggle them.',
    },
  ],
}

export default fixtures
