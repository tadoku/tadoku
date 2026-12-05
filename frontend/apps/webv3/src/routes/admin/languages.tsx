import { createFileRoute } from '@tanstack/react-router'
import { AdminLanguages } from '../../components/AdminLanguages'
import { languagesQuery } from '../../lib/admin-languages'
import { z } from '../../lib/zod'

/** The language list, kept beside an open language; its search stays in the address of every language page. */
export const Route = createFileRoute('/admin/languages')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: z.object({ q: z.coerce.string().optional().catch(undefined) }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(languagesQuery()),
  component: AdminLanguages,
})
