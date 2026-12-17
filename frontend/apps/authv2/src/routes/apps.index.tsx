import { createFileRoute } from '@tanstack/react-router'
import { appsHref } from '../lib/oauth'
import { appsRedirect } from '../lib/settings-route'

/** Your apps now lives on Settings → Apps; old links land there. */
export const Route = createFileRoute('/apps/')({
  beforeLoad: options => appsRedirect(options, appsHref),
})
