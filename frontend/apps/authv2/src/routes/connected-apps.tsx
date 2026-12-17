import { createFileRoute } from '@tanstack/react-router'
import { appSearch, appsHref } from '../lib/oauth'
import { appsRedirect } from '../lib/settings-route'

/** Connected apps now lives on Settings → Apps; old links, including a removal's confirmation, land there. */
export const Route = createFileRoute('/connected-apps')({
  validateSearch: appSearch,
  beforeLoad: options => appsRedirect(options, options.search.remove ? `${appsHref}&remove=${options.search.remove}` : appsHref),
})
