import type { ReactNode } from "react";
import { touchTarget } from "../../foundations/recipes";
import { tv } from "../../foundations/variants";
import { renderNavigationLink, type NavigationLinkRenderer } from "../navigation/navigation";

export interface SiteFooterLink {
  readonly label: string;
  readonly href: string;
  readonly icon: ReactNode;
}

export interface SiteFooterGroup {
  readonly title: string;
  readonly links: readonly { readonly label: string; readonly href: string }[];
}

export interface SiteFooterProps {
  /** The brand lockup's images, linked to `brandHref` and named by `brandLabel`. */
  readonly brand: ReactNode;
  readonly brandHref: string;
  readonly brandLabel: string;
  readonly renderLink?: NavigationLinkRenderer;
  readonly credit?: ReactNode;
  /** Icon-only community links; each label names its destination. */
  readonly social?: readonly SiteFooterLink[];
  readonly socialLabel?: string;
  readonly groups: readonly SiteFooterGroup[];
  readonly label?: string;
}

const siteFooter = tv({
  slots: {
    root: [
      "paper-site-footer border-t border-rule bg-canvas px-gutter pb-10 pt-8 text-ink max-tablet:pb-7 max-tablet:pt-6",
      "[&_a]:text-inherit [&_a]:no-underline [&_a]:hover:text-link-hover [&_a]:hover:underline",
      "[&_a]:hover:decoration-hover [&_a]:hover:underline-offset-link [&_:focus-visible]:outline-link-hover",
      "[&_p_a]:text-ink [&_p_a]:underline [&_p_a]:decoration-link [&_p_a]:underline-offset-link",
      "[&_p_a]:hover:text-ink",
    ],
    inner: [
      "mx-auto grid max-w-content grid-cols-content-end gap-x-16 gap-y-7 max-lg:grid-cols-single",
    ],
    brand: "grid content-start justify-items-start gap-4",
    lockup: ["inline-flex items-center gap-2.5 hover:no-underline", touchTarget()],
    credit: "m-0 text-sm text-muted",
    social: "m-0 flex list-none gap-2 p-0",
    socialLink: [
      "grid size-10 place-items-center border border-rule text-ink pointer-coarse:size-target [&_svg]:size-icon",
      "hover:border-link hover:bg-tab-hover hover:text-link-hover",
      "active:border-link active:bg-tab-hover active:text-link-hover",
    ],
    links: [
      "grid grid-cols-footer-links gap-x-10 gap-y-8",
      "max-tablet:grid-cols-halves max-tablet:gap-x-6 max-tablet:gap-y-5",
    ],
    groupTitle: "mb-3.5 mt-0 font-body text-xs leading-140 font-semibold tracking-caps text-muted uppercase",
    groupList: "m-0 grid list-none gap-1.5 p-0 text-sm leading-150 text-ink pointer-coarse:gap-0",
    link: "pointer-coarse:inline-flex pointer-coarse:min-h-target pointer-coarse:min-w-target pointer-coarse:items-center",
  },
});

const slots = siteFooter();

/** The site's closing band: the brand, a credit line and community links beside grouped page links. */
export function SiteFooter({
  brand,
  brandHref,
  brandLabel,
  renderLink,
  credit,
  social = [],
  socialLabel = "Community",
  groups,
  label = "Footer",
}: SiteFooterProps) {
  return (
    <footer className={slots.root()}>
      <div className={slots.inner()}>
        <div className={slots.brand()}>
          {renderNavigationLink(renderLink, {
            href: brandHref,
            className: slots.lockup(),
            "aria-label": brandLabel,
            children: brand,
          })}
          {credit ? <p className={slots.credit()}>{credit}</p> : null}
          {social.length ? (
            <ul className={slots.social()} aria-label={socialLabel}>
              {social.map((link) => (
                <li key={link.href}>
                  <a className={slots.socialLink()} href={link.href} aria-label={link.label}>{link.icon}</a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <nav className={slots.links()} aria-label={label}>
          {groups.map((group) => (
            <div key={group.title}>
              <h2 className={slots.groupTitle()}>{group.title}</h2>
              <ul className={slots.groupList()}>
                {group.links.map((link) => (
                  <li key={link.href}>{renderNavigationLink(renderLink, { href: link.href, className: slots.link(), children: link.label })}</li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </footer>
  );
}
