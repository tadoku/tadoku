import { useEffect, useRef } from "react";
import { useEdgeFade } from "../edge-fade";
import {
  disabledLinkClick,
  linkIsCurrent,
  renderNavigationLink,
  type NavigationItem,
  type NavigationLinkRenderer,
} from "./navigation";
import { navigationIcon, tabbar, type TabbarSlot } from "./styles";

export interface TabbarItem extends NavigationItem {
  readonly href: string;
}

export interface TabbarProps {
  readonly links: readonly TabbarItem[];
  readonly currentPath?: string;
  readonly renderLink?: NavigationLinkRenderer;
  readonly label?: string;
  readonly className?: string;
  /** Classes merged over a part's own, for a screen's layout needs. */
  readonly classNames?: Partial<Record<TabbarSlot, string>>;
}

// Always-visible focus indicators can also match a pointer press. Keep its target under the pointer.
const keyboardFocus = ":focus-visible:not(:active)";

function TabbarList({
  links,
  currentPath,
  renderLink,
  orientation,
  classNames,
}: TabbarProps & { readonly orientation: "horizontal" | "vertical" }) {
  const slots = tabbar({ orientation });
  const listRef = useRef<HTMLUListElement>(null);
  const fade = useEdgeFade(listRef, links.map((link) => link.id).join());
  const currentId = links.find((link) => linkIsCurrent(link, currentPath))?.id;
  // oxlint-disable-next-line paper/no-effect -- Keep the active tab visible as the DOM resizes; cleanup disconnects ResizeObserver.
  useEffect(() => {
    const list = listRef.current;
    if (!list || orientation !== "horizontal" || !currentId) return;
    const revealTab = () => {
      const tab = list.querySelector(keyboardFocus) ?? list.querySelector('[aria-current="page"]');
      if (!tab) return;
      const viewport = list.getBoundingClientRect();
      const destination = tab.getBoundingClientRect();
      // Clear of the fade over an edge that hides more tabs; the list's own end stops the scroll where there are none.
      const style = getComputedStyle(list);
      const inset = parseFloat(style.scrollPaddingLeft) || 0;
      // A tab wider than the clear area cannot satisfy both edges. Keep its start visible on every resize.
      if (destination.width > viewport.width - 2 * inset) {
        list.scrollLeft += style.direction === "rtl" ? destination.right - viewport.right + inset : destination.left - viewport.left - inset;
        return;
      }
      if (destination.left < viewport.left + inset) list.scrollLeft += destination.left - viewport.left - inset;
      else if (destination.right > viewport.right - inset) list.scrollLeft += destination.right - viewport.right + inset;
    };
    revealTab();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealTab);
    observer.observe(list);
    return () => observer.disconnect();
  }, [currentId, orientation]);

  return (
    <ul
      ref={orientation === "horizontal" ? listRef : undefined}
      className={slots.list({ className: [orientation === "horizontal" && fade.className, classNames?.list] })}
      // A browser may leave a tab that is partly scrolled out where it is when Tab reaches it; bring it clear of the fade.
      onFocus={(event) => {
        if (orientation === "horizontal" && event.target.matches(keyboardFocus)) {
          event.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }
      }}
    >
      {links.map((link) => {
        const current = linkIsCurrent(link, currentPath);
        return (
          <li key={link.id}>
            {renderNavigationLink(renderLink, {
              href: link.href,
              className: slots.link({ className: classNames?.link }),
              "aria-current": current ? "page" : undefined,
              "aria-disabled": link.disabled || undefined,
              tabIndex: link.disabled ? -1 : undefined,
              onClick: link.disabled ? disabledLinkClick : () => link.onSelect?.(),
              children: (
                <>
                  {link.icon ? <span className={navigationIcon} aria-hidden="true">{link.icon}</span> : null}
                  <span>{link.label}</span>
                </>
              ),
            })}
          </li>
        );
      })}
    </ul>
  );
}

export function Tabbar({ label = "Page sections", ...props }: TabbarProps) {
  return (
    <nav className={tabbar({ orientation: "horizontal" }).root({ className: [props.classNames?.root, props.className] })} aria-label={label}>
      <TabbarList {...props} label={label} orientation="horizontal" />
    </nav>
  );
}

export function VerticalTabbar({ label = "Page sections", ...props }: TabbarProps) {
  return (
    <nav className={tabbar({ orientation: "vertical" }).root({ className: [props.classNames?.root, props.className] })} aria-label={label}>
      <TabbarList {...props} label={label} orientation="vertical" />
    </nav>
  );
}
