import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Bars3Icon, XMarkIcon, iconClassName } from "../../icons";
import {
  disabledLinkClick,
  linkIsCurrent,
  renderNavigationLink,
  type NavigationItem,
  type NavigationLinkRenderer,
} from "./navigation";
import { navbar, type NavbarSlot } from "./styles";


function noSubscription() {
  return () => {};
}

export interface NavigationDirectLink extends NavigationItem {
  readonly icon?: never;
  readonly type: "link";
}

export type NavbarItem = NavigationDirectLink;

export interface NavbarProps {
  readonly navigation: readonly NavbarItem[];
  readonly brand: ReactNode;
  readonly brandHref: string;
  /** Optional controls or account utilities rendered at the end of the bar. */
  readonly actions?: ReactNode;
  /** Narrow-only account or utility content; call closeMenu after activating an action. */
  readonly mobileFooter?: (closeMenu: () => void) => ReactNode;
  /** Set to false when the application provides its own narrow navigation pattern. */
  readonly mobileNavigation?: boolean;
  readonly currentPath?: string;
  readonly renderLink?: NavigationLinkRenderer;
  readonly label?: string;
  readonly menuLabel?: string;
  readonly isLoading?: boolean;
  readonly className?: string;
  /** Sits inside an application frame's header band, within the frame width and gutter. */
  readonly contained?: boolean;
  /** Classes merged over a part's own, for the application shell's layout. */
  readonly classNames?: Partial<Record<NavbarSlot, string>>;
}

export function Navbar({
  navigation,
  brand,
  brandHref,
  actions,
  mobileFooter,
  mobileNavigation = true,
  currentPath,
  renderLink,
  label = "Main navigation",
  menuLabel = "Menu",
  isLoading = false,
  className,
  contained = false,
  classNames = {},
}: NavbarProps) {
  const slots = navbar({ contained });
  const menuId = `paper-navbar-${useId().replace(/:/gu, "")}`;
  const [mobileOpen, setMobileOpen] = useState(false);
  // False in server HTML and while hydrating it, where React would drop the trigger's clicks and a link opens the panel
  // instead; true for client renders.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);

  const closeMobile = () => setMobileOpen(false);
  const onMobileClick = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as Element).closest("a[href]");
    if (link && event.currentTarget.contains(link) && link.getAttribute("aria-disabled") !== "true") closeMobile();
  };
  const onMobileKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    setMobileOpen(false);
    mobileTriggerRef.current?.focus();
  };
  const onMobileBlur = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (next && !event.currentTarget.contains(next)) closeMobile();
  };

  return (
    <nav
      className={slots.root({ className: [classNames.root, className] })}
      aria-label={label}
      onKeyDown={mobileNavigation && mobileOpen ? onMobileKeyDown : undefined}
      onClick={mobileNavigation && mobileOpen ? onMobileClick : undefined}
      onBlur={mobileNavigation && mobileOpen ? onMobileBlur : undefined}
    >
      <div className={slots.inner({ className: classNames.inner })}>
        <div className={slots.brand({ className: classNames.brand })}>
          {renderNavigationLink(renderLink, {
            href: brandHref,
            className: slots.brandLink({ className: classNames.brandLink }),
            children: brand,
          })}
        </div>
        {navigation.length > 0 ? (
          <div className={slots.links({ className: classNames.links })}>
            {navigation.map((item) => {
              const current = linkIsCurrent(item, currentPath);
              return renderNavigationLink(renderLink, {
                href: item.href,
                className: slots.link({ className: classNames.link }),
                "aria-current": current ? "page" : undefined,
                "aria-disabled": item.disabled || undefined,
                tabIndex: item.disabled ? -1 : undefined,
                onClick: item.disabled ? disabledLinkClick : () => item.onSelect?.(),
                children: item.label,
              }, item.id);
            })}
          </div>
        ) : null}
        {actions ? (
          <div className={navbar({ contained, alone: navigation.length === 0 }).actions({ className: classNames.actions })}>{actions}</div>
        ) : null}
        {mobileNavigation && !hydrated ? (
          <a
            href={`#${menuId}`}
            className={slots.mobileFallback({ className: classNames.mobileTrigger })}
            aria-label={`Open ${menuLabel.toLocaleLowerCase()}`}
          >
            <Bars3Icon className={iconClassName("prominent")} aria-hidden="true" />
          </a>
        ) : null}
        {mobileNavigation && hydrated ? (
          <button
            ref={mobileTriggerRef}
            type="button"
            className={slots.mobileTrigger({ className: classNames.mobileTrigger })}
            aria-controls={menuId}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? `Close ${menuLabel.toLocaleLowerCase()}` : `Open ${menuLabel.toLocaleLowerCase()}`}
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? (
              <XMarkIcon className={iconClassName("prominent")} aria-hidden="true" />
            ) : (
              <Bars3Icon className={iconClassName("prominent")} aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>
      {mobileNavigation ? (
        <div
          id={menuId}
          className={navbar({ contained, open: mobileOpen, fallback: !hydrated }).panel({ className: classNames.panel })}
          data-open={mobileOpen ? "true" : "false"}
          // Paper hides [hidden] with !important, so the server panel relies on its classes, which :target overrides.
          hidden={hydrated ? !mobileOpen : undefined}
        >
          {navigation.map((item) => (
            <div key={item.id}>
              {renderNavigationLink(renderLink, {
                href: item.href,
                className: slots.mobileLink({ className: classNames.mobileLink }),
                "aria-current": linkIsCurrent(item, currentPath) ? "page" : undefined,
                "aria-disabled": item.disabled || undefined,
                tabIndex: item.disabled ? -1 : undefined,
                onClick: item.disabled ? disabledLinkClick : () => {
                  item.onSelect?.();
                  closeMobile();
                },
                children: item.label,
              })}
            </div>
          ))}
          {mobileFooter?.(closeMobile)}
        </div>
      ) : null}
      {isLoading ? <div className={slots.loading({ className: classNames.loading })} role="status"><span className="sr-only">Loading navigation</span></div> : null}
    </nav>
  );
}
