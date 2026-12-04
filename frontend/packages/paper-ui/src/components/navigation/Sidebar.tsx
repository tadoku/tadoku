import { Tooltip } from "@base-ui/react/tooltip";
import { ChevronDoubleLeftIcon, ChevronDoubleRightIcon } from "@heroicons/react/24/outline";
import { useId, useState, type ReactElement, type ReactNode } from "react";
import { motion } from "../../foundations/recipes";
import { cn } from "../../foundations/variants";
import {
  disabledLinkClick,
  linkIsCurrent,
  renderNavigationLink,
  type NavigationItem,
  type NavigationLinkProps,
  type NavigationLinkRenderer,
} from "./navigation";
import { sidebar } from "./styles";

export interface SidebarSection {
  readonly id: string;
  readonly title: string;
  readonly links: readonly NavigationItem[];
}

/**
 * Lets a sidebar collapse to its icons. Give every link an `icon`; the caller owns the state and remembers it. Without
 * `onCollapsedChange` the rail stays as `collapsed` says and shows no Collapse control.
 */
export interface SidebarRail {
  readonly collapsed: boolean;
  readonly onCollapsedChange?: (collapsed: boolean) => void;
}

export interface SidebarProps {
  readonly sections: readonly SidebarSection[];
  readonly currentPath?: string;
  readonly renderLink?: NavigationLinkRenderer;
  readonly label?: string;
  readonly rail?: SidebarRail;
}

function sidebarSectionHeadingId(sidebarId: string, sectionId: string) {
  const suffix = sectionId.replace(/[^a-zA-Z0-9_-]+/gu, "-").replace(/^-+|-+$/gu, "") || "section";
  return `${sidebarId}-${suffix}`;
}

/** Names a collapsed rail's icon beside it, on hover after a short delay and at once on keyboard focus. */
function RailTip({
  label,
  enabled,
  container,
  className,
  render,
  triggerProps,
}: {
  readonly label: string;
  readonly enabled: boolean;
  readonly container: HTMLElement | null;
  readonly className: string;
  readonly render: ReactElement;
  readonly triggerProps?: Tooltip.Trigger.Props;
}) {
  return (
    <Tooltip.Root disabled={!enabled}>
      <Tooltip.Trigger {...triggerProps} delay={150} closeDelay={0} render={render} />
      <Tooltip.Portal container={container}>
        <Tooltip.Positioner side="inline-end" sideOffset={8} className="z-popover">
          {/* The link or button already carries the name; the tooltip shows it beside the icon. */}
          <Tooltip.Popup className={cn(motion({ enter: "fade" }), className)} role="tooltip">
            {label}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Sidebar({
  sections,
  currentPath,
  renderLink,
  label = "Section navigation",
  rail,
}: SidebarProps) {
  const sidebarId = `paper-sidebar-${useId().replace(/:/gu, "")}`;
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const collapsed = rail?.collapsed ?? false;
  const slots = sidebar({ rail: Boolean(rail), collapsed });

  const linkContent = (link: NavigationItem): ReactNode => (
    <>
      {link.icon ? <span className={slots.icon()} aria-hidden="true">{link.icon}</span> : null}
      <span className={slots.label()}>{link.label}</span>
    </>
  );

  return (
    <nav
      className={slots.root()}
      aria-label={label}
      ref={rail ? (node: HTMLElement | null) => {
        if (node && node.ownerDocument.body !== portalContainer) setPortalContainer(node.ownerDocument.body);
      } : undefined}
    >
      {sections.map((section, index) => (
        <section key={section.id} className={slots.section()} aria-labelledby={sidebarSectionHeadingId(sidebarId, section.id)}>
          {/* The first section has nothing above it to divide from. */}
          <h2 id={sidebarSectionHeadingId(sidebarId, section.id)} className={slots.title({ class: index === 0 ? "after:hidden" : undefined })}>
            <span className={slots.titleText()}>{section.title}</span>
          </h2>
          <ul className={slots.list()}>
            {section.links.map((link) => {
              const linkProps: NavigationLinkProps = {
                href: link.href,
                className: slots.link(),
                "aria-current": linkIsCurrent(link, currentPath) ? "page" : undefined,
                "aria-disabled": link.disabled || undefined,
                tabIndex: link.disabled ? -1 : undefined,
                onClick: link.disabled ? disabledLinkClick : () => link.onSelect?.(),
                children: linkContent(link),
              };
              return (
                <li key={link.id}>
                  {rail ? (
                    <RailTip
                      label={link.label}
                      enabled={collapsed}
                      container={portalContainer}
                      className={slots.tip()}
                      render={renderNavigationLink(renderLink, linkProps)}
                    />
                  ) : renderNavigationLink(renderLink, linkProps)}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {rail?.onCollapsedChange ? (
        <RailTip
          label="Expand sidebar"
          enabled={collapsed}
          container={portalContainer}
          className={slots.tip()}
          render={<button type="button" />}
          triggerProps={{
            className: slots.toggle(),
            "aria-expanded": !collapsed,
            "aria-label": collapsed ? "Expand sidebar" : "Collapse sidebar",
            onClick: () => rail.onCollapsedChange?.(!collapsed),
            children: (
              <>
                <span className={slots.icon()} aria-hidden="true">
                  {collapsed ? <ChevronDoubleRightIcon /> : <ChevronDoubleLeftIcon />}
                </span>
                <span className={slots.label()}>Collapse</span>
              </>
            ),
          }}
        />
      ) : null}
    </nav>
  );
}
