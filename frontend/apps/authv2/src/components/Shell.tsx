import { Button, Navbar, SkipLink, Wordmark, appFrame } from 'paper-ui'
import type { ReactNode } from 'react'
import type { Identity } from '../lib/session'
const frame = appFrame()

export function Shell({ identity, children }: { readonly identity: Identity; readonly children: ReactNode }) {
  const account = identity.status === 'ready' ? identity.session.account : null
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink href="#main">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar
          contained
          brand={<>
            <Wordmark />
            <span className="ms-2 border-s border-rule ps-3 text-sm leading-metadata font-semibold text-muted max-sm:hidden">
              Account
            </span>
          </>}
          brandHref={identity.webUrl}
          navigation={[]}
          mobileNavigation={false}
          actions={account ? (
            <form className="flex min-w-0 items-center gap-3" method="post" action="/actions/logout">
              <span className="min-w-0 max-w-account-label truncate text-ink">{account.display_name}</span>
              <Button variant="ghost" type="submit" className="shrink-0 whitespace-nowrap">Log out</Button>
            </form>
          ) : undefined}
          classNames={{ brand: 'shrink-0', actions: 'min-w-0' }}
        />
      </header>
      <main
        id="main"
        className="w-full flex-1 px-gutter-account pb-18 pt-main-top-account focus:outline-none"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  )
}
