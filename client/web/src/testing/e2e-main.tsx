import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@recogito/react-text-annotator/react-text-annotator.css'
import '@recogito/text-annotator/text-annotator.css'
import '../index.css'
import { trpc } from '../trpc'
import { trpcHttpFetch } from '../trpcHttpFetch'
import { httpBatchLink } from '@trpc/client'
import { AnnotationE2EHarness } from './AnnotationE2EHarness'
import { MarkdownE2EHarness } from './MarkdownE2EHarness'

const e2eQueryClient = new QueryClient()

const fixtureParam = new URLSearchParams(window.location.search).get('fixture')

const e2eTrpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: '/trpc',
      // The app's fetch, so a 429 reads as RATE_LIMITED here too (A11e review H1).
      fetch: trpcHttpFetch,
    }),
  ],
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <trpc.Provider client={e2eTrpcClient} queryClient={e2eQueryClient}>
      <QueryClientProvider client={e2eQueryClient}>
        {fixtureParam === 'markdown' ? <MarkdownE2EHarness /> : <AnnotationE2EHarness />}
      </QueryClientProvider>
    </trpc.Provider>
  </StrictMode>,
)
