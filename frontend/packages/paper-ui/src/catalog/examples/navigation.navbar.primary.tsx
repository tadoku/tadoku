import { useState } from 'react'
import { Navbar, navbarStyles, stack } from 'paper-ui'

const navbarNavigation = [
  { type: 'link', id: 'home', label: 'Home', href: '#home' },
  { type: 'link', id: 'contests', label: 'Contests', href: '#contests' },
] as const

export default function NavbarExample() {
  const [path, setPath] = useState('#home')
  return (
    <div className={stack()}>
      <Navbar
        brand="Tadoku"
        brandHref="#home"
        currentPath={path}
        navigation={navbarNavigation}
        mobileFooter={closeMenu => (
          <a
            className={navbarStyles().mobileLink()}
            href="#profile"
            aria-current={path === '#profile' ? 'page' : undefined}
            onClick={event => {
              event.preventDefault()
              setPath('#profile')
              closeMenu()
            }}
          >
            Your profile
          </a>
        )}
        renderLink={props => (
          <a
            {...props}
            onClick={event => {
              props.onClick?.(event)
              if (!event.defaultPrevented) setPath(props.href)
            }}
          />
        )}
      />
      <h3>Route loading</h3>
      <Navbar
        brand="Tadoku"
        brandHref="#home"
        navigation={[]}
        mobileNavigation={false}
        isLoading
      />
    </div>
  )
}
