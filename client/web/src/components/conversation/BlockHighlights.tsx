import { useEffect, useMemo, useState } from 'react'
import { useAnnotations, useAnnotator } from '@annotorious/react'
import type {
  HighlightStyle,
  RecogitoTextAnnotator,
  TextAnnotation,
  W3CTextAnnotation,
} from '@recogito/react-text-annotator'
import { BLOCK_LOOK } from './annotationHighlightStyle'
import { buildRangeFromOffsets } from './annotationRange'
import { verticalExtent, type VerticalExtent } from './blockHighlight'

type BlockHighlightsProps = {
  isBlock: (annotation: TextAnnotation) => boolean
  styleOf: (annotation: TextAnnotation) => HighlightStyle
}

/**
 * One soft block with a bar at its left for each highlight too large to
 * underline line by line (P4). Decoration only: the annotator still lays its
 * own lines over the text, unpainted, and they take the clicks.
 *
 * Measured from the saved offsets, not the annotator's live ranges, which would
 * lose their last paragraph if the reply's Markdown were rendered again.
 */
export const BlockHighlights = ({ isBlock, styleOf }: BlockHighlightsProps) => {
  const annotator = useAnnotator<RecogitoTextAnnotator<TextAnnotation, W3CTextAnnotation> | undefined>()
  const annotations = useAnnotations<TextAnnotation>()
  const blocks = useMemo(() => annotations.filter(isBlock), [annotations, isBlock])
  const [extents, setExtents] = useState<ReadonlyMap<string, VerticalExtent>>(new Map())

  useEffect(() => {
    if (!annotator || blocks.length === 0) {
      return
    }
    const element = annotator.element
    // Observing reports once at the start, then on every reflow.
    const observer = new ResizeObserver(() => {
      const originTop = element.getBoundingClientRect().top
      const next = new Map<string, VerticalExtent>()
      for (const { id, target } of blocks) {
        const rects = target.selector.flatMap(({ start, end }) =>
          Array.from(buildRangeFromOffsets(element, start, end)?.getClientRects() ?? []),
        )
        const extent = verticalExtent(rects, originTop)
        if (extent) next.set(id, extent)
      }
      setExtents(next)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [annotator, blocks])

  return blocks.map((annotation) => {
    const extent = extents.get(annotation.id)
    if (!extent) {
      return null
    }
    const { fill, underlineStyle } = styleOf(annotation)
    return (
      <div
        key={annotation.id}
        data-block-highlight={annotation.id}
        aria-hidden="true"
        className="pointer-events-none absolute -left-2.5 -right-2 -my-1 box-content rounded-r-md py-1 mix-blend-multiply"
        style={{
          ...extent,
          backgroundColor: fill && `color-mix(in srgb, ${fill} ${BLOCK_LOOK.fillOpacity * 100}%, transparent)`,
          borderLeft: `${BLOCK_LOOK.barWidth}px ${underlineStyle ?? 'solid'} ${fill ?? 'currentColor'}`,
        }}
      />
    )
  })
}
