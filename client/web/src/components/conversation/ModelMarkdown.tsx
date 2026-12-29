import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { memo, type ReactNode } from 'react'
import { TOP_REPLY_HEADING_LEVEL, markdownHeadingLevels, type HeadingLevel } from './markdownHeadingLevels'

type ModelMarkdownProps = {
  content: string
}

// Primary URL safety layer for anchor hrefs fed through react-markdown urlTransform.
// Allows http, https, and mailto. Returns null for relative URLs and all other protocols,
// which causes react-markdown to omit the href attribute from the rendered anchor.
// Image src safety is delegated to the custom img component so it can read the original
// URL for the safe/unsafe display policy without it having been nulled out first.
const markdownUrlTransform = (url: string, key: string): string | null => {
  if (key !== 'href') return url
  const trimmed = url.trim()
  return /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed) ? trimmed : null
}

// Secondary guard reused in a and img component renderers.
const toSafeHref = (href: string): string | null => {
  const trimmed = href.trim()
  return /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed) ? trimmed : null
}

// A11d (P3.1): the type scale by rank under the panel title, not by level.
const HEADING_SIZE_BY_RANK = ['text-heading', 'text-body', 'text-label', 'text-label'] as const

const ModelHeading = ({ level, children }: { level: HeadingLevel; children: ReactNode }) => {
  const Tag = `h${level}` as const
  const size = HEADING_SIZE_BY_RANK[level - TOP_REPLY_HEADING_LEVEL] ?? 'text-label'
  return <Tag className={`m-0 ${size} font-semibold leading-tight text-text-default`}>{children}</Tag>
}

const LINK_CLASS = 'text-text-link underline underline-offset-2'

/**
 * Rendered again only when the content changes. The component overrides below are
 * new functions each time, so a second render replaces every element, and the
 * annotator's highlights lose the text they were drawn over.
 */
export const ModelMarkdown = memo(({ content }: ModelMarkdownProps) => {
  // A reply's own heading levels, demoted under the panel's title (A11d, P3.1).
  const headingLevels = markdownHeadingLevels(content)
  return (
    <div className="model-markdown flex flex-col gap-2.5" style={{ overflowWrap: 'anywhere' }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        urlTransform={markdownUrlTransform}
        components={{
          h1: ({ children }) => <ModelHeading level={headingLevels[1]}>{children}</ModelHeading>,
          h2: ({ children }) => <ModelHeading level={headingLevels[2]}>{children}</ModelHeading>,
          h3: ({ children }) => <ModelHeading level={headingLevels[3]}>{children}</ModelHeading>,
          h4: ({ children }) => <ModelHeading level={headingLevels[4]}>{children}</ModelHeading>,
          h5: ({ children }) => <ModelHeading level={headingLevels[5]}>{children}</ModelHeading>,
          h6: ({ children }) => <ModelHeading level={headingLevels[6]}>{children}</ModelHeading>,
          p: ({ children }) => <p className="m-0 whitespace-pre-wrap">{children}</p>,
          ul: ({ children, ...props }) => <ul {...props} className="m-0 list-disc pl-5">{children}</ul>,
          ol: ({ children, ...props }) => <ol {...props} className="m-0 list-decimal pl-5">{children}</ol>,
          li: ({ children, ...props }) => <li {...props} className="my-1">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="m-0 border-l-2 border-border-strong pl-3 text-text-secondary">{children}</blockquote>
          ),

          // pre wraps all fenced code blocks (both highlighted and plain).
          // Provides overflow containment; the inner code element handles font and color.
          pre: ({ children }) => (
            <pre className="m-0 overflow-x-auto rounded-md border border-border-default bg-bg-subtle p-2.5">
              {children}
            </pre>
          ),

          // code handles fenced code (inside pre) and inline code.
          // rehype-highlight adds "hljs" to className for all fenced code blocks — known languages
          // get highlighted span children, unknown languages get plain-text children but still carry
          // the "hljs" class. Inline code and no-language fences both have empty className; the
          // newline check safely distinguishes them because rehype-highlight never produces span
          // children for those cases (so String(children) is always a plain string there).
          code: ({ className, children }) => {
            const isFenced = typeof className === 'string' && className.includes('hljs')

            if (isFenced) {
              return (
                <code className={`font-mono text-label ${className}`}>
                  {children}
                </code>
              )
            }

            if (String(children).includes('\n')) {
              return (
                <code className="font-mono text-label text-text-default">
                  {children}
                </code>
              )
            }

            return (
              <code className="rounded-sm bg-bg-subtle px-1 py-0.5 font-mono text-label text-text-default">
                {children}
              </code>
            )
          },

          // a: urlTransform is the primary guard (nulls out unsafe hrefs before this runs).
          // toSafeHref is a secondary check; a null href renders as a non-clickable span.
          a: ({ href, children }) => {
            const safeHref = typeof href === 'string' ? toSafeHref(href) : null
            if (!safeHref) {
              return <span>{children}</span>
            }
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noreferrer noopener"
                className={LINK_CLASS}
              >
                {children}
              </a>
            )
          },

          // img: never renders an <img> element. Converts to an anchor (safe URL) or plain text
          // (unsafe URL). urlTransform is not used for src so the original URL is available here
          // for the safe/unsafe display decision.
          //
          // Policy:
          //   safe URL + alt  → <a>Image: {alt}</a>
          //   safe URL no alt → <a>Image</a>
          //   unsafe + alt    → <span>Image: {alt}</span>
          //   unsafe no alt   → null (omitted)
          img: ({ src, alt }) => {
            const safeHref = typeof src === 'string' ? toSafeHref(src) : null
            const label = alt ? `Image: ${alt}` : 'Image'

            if (safeHref) {
              return (
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={LINK_CLASS}
                >
                  {label}
                </a>
              )
            }

            if (alt) {
              return <span>{`Image: ${alt}`}</span>
            }

            return null
          },

          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-label">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border border-border-default bg-bg-subtle px-2 py-1 text-left font-semibold">{children}</th>
          ),
          td: ({ children }) => <td className="border border-border-default px-2 py-1 align-top">{children}</td>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
ModelMarkdown.displayName = 'ModelMarkdown'
