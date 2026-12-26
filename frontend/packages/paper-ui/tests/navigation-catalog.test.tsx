import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  Breadcrumb,
  Navbar,
  Pagination,
  Sidebar,
  Tabbar,
  VerticalTabbar,
  type NavigationLinkRenderer,
} from "../src/components/navigation";
import {
  navigationDocuments,
  navigationFixtures,
} from "../src/catalog/navigation";
import { REQUIRED_COMPONENT_SECTION_KEYS } from "../src/catalog/schema";

const renderRouterLink: NavigationLinkRenderer = (props) => (
  <a data-router-link="true" {...props} />
);

const navbarItems = [
  { type: "link", id: "home", label: "Home", href: "/", current: true },
  { type: "link", id: "contests", label: "Contests", href: "/contests" },
  {
    type: "dropdown",
    id: "account",
    label: "Account",
    links: [
      { id: "profile", label: "Profile", href: "/profile" },
      { id: "settings", label: "Settings", href: "/settings" },
    ],
  },
] as const;

describe("router-neutral navigation", () => {
  it("returns the Navbar example to Home when its brand is selected", async () => {
    const user = userEvent.setup();
    render(<>{navigationFixtures.find((fixture) => fixture.id === "navigation.navbar.primary")!.render()}</>);
    await user.click(screen.getAllByRole("link", { name: "Contests" })[0]);
    expect(screen.getAllByRole("link", { name: "Contests" })[0]).toHaveAttribute("aria-current", "page");
    await user.click(screen.getAllByRole("link", { name: "Tadoku" })[0]);
    expect(screen.getAllByRole("link", { name: "Home" })[0]).toHaveAttribute("aria-current", "page");
  });

  it("renders Navbar links through the consumer adapter and restores mobile trigger focus on Escape", async () => {
    const user = userEvent.setup();
    render(
      <Navbar
        brand={<span>Tadoku</span>}
        brandHref="/"
        navigation={navbarItems}
        renderLink={renderRouterLink}
      />,
    );

    expect(screen.getByRole("link", { name: "Tadoku" })).toHaveAttribute("data-router-link", "true");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    const trigger = screen.getByRole("button", { name: "Open menu" });
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Profile" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("closes mobile navigation from brand and same-route action links without closing for disabled links or commands", async () => {
    const user = userEvent.setup();
    render(<Navbar brand={<span>Tadoku</span>} brandHref="/" currentPath="/logs/new"
      navigation={[{ type: "link", id: "disabled", label: "Unavailable", href: "/unavailable", disabled: true }]}
      actions={<><a href="/logs/new" onClick={(event) => event.preventDefault()}><span>Log activity</span></a><button type="button">Search</button></>}
      renderLink={(props) => <a {...props} onClick={(event) => { event.preventDefault(); props.onClick?.(event); }} />}
    />);
    const trigger = screen.getByRole("button", { name: "Open menu" });
    await user.click(trigger);
    await user.click(screen.getAllByRole("link", { name: "Unavailable" })[1]);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("link", { name: "Log activity" }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    await user.click(screen.getByRole("link", { name: "Tadoku" }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("closes mobile account actions and restores trigger focus on Escape from the footer", async () => {
    const user = userEvent.setup();
    const signOut = vi.fn();
    render(
      <Navbar brand="Tadoku" brandHref="/" navigation={navbarItems.slice(0, 2)}
        mobileFooter={(closeMenu) => <>
          <a href="/profile" onClick={(event) => { event.preventDefault(); closeMenu(); }}>My profile</a>
          <button type="button" onClick={() => { signOut(); closeMenu(); }}>Log out</button>
        </>}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Open menu" });
    expect(screen.queryByRole("link", { name: "My profile" })).not.toBeInTheDocument();
    await user.click(trigger);
    await user.click(screen.getByRole("link", { name: "My profile" }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    screen.getByRole("button", { name: "Log out" }).focus();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(signOut).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("composes end actions in the Navbar and can leave narrow navigation to an application shell", () => {
    render(
      <Navbar
        brand="Tadoku Paper"
        brandHref="/"
        navigation={[]}
        actions={<button type="button">Search Paper</button>}
        mobileNavigation={false}
      />,
    );

    const navigation = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(navigation).getByRole("button", { name: "Search Paper" })).toBeInTheDocument();
    expect(navigation.querySelector(".paper-navbar__actions")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Open menu" })).not.toBeInTheDocument();
    expect(navigation.querySelector(".paper-navbar__mobile-panel")).toBeNull();
  });

  it("uses Base UI keyboard behavior for the Navbar account dropdown", async () => {
    const user = userEvent.setup();
    render(<Navbar brand="Tadoku" brandHref="/" navigation={navbarItems} />);

    const trigger = screen.getByRole("button", { name: "Account" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const profile = await screen.findByRole("menuitem", { name: "Profile" });
    expect(profile).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("keeps Navbar dropdown portals in the trigger owner document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const user = userEvent.setup({ document: frameDocument });
    const { unmount } = render(
      <Navbar brand="Tadoku" brandHref="/" navigation={navbarItems} />,
      { container, baseElement: frameDocument.body },
    );

    await user.click(within(frameDocument.body).getByRole("button", { name: "Account" }));
    expect(await within(frameDocument.body).findByRole("menu")).toBeInTheDocument();
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    unmount();
    frame.remove();
  });

  it("marks Sidebar current state and removes disabled links from keyboard activation", async () => {
    const user = userEvent.setup();
    const disabledSelect = vi.fn();
    render(
      <Sidebar
        currentPath="/admin/logs"
        sections={[{
          id: "admin",
          title: "Admin",
          links: [
            { id: "logs", label: "Logs", href: "/admin/logs" },
            { id: "imports", label: "Imports", href: "/admin/imports", disabled: true, onSelect: disabledSelect },
          ],
        }]}
      />,
    );

    expect(screen.getByRole("link", { name: "Logs" })).toHaveAttribute("aria-current", "page");
    const disabled = screen.getByRole("link", { name: "Imports" });
    expect(disabled).toHaveAttribute("aria-disabled", "true");
    expect(disabled).toHaveAttribute("tabindex", "-1");
    await user.click(disabled);
    expect(disabledSelect).not.toHaveBeenCalled();
  });

  it("scopes Sidebar section heading ids to each component instance", () => {
    const sections = [{
      id: "admin tools",
      title: "Admin",
      links: [{ id: "logs", label: "Logs", href: "/admin/logs" }],
    }];
    const { container } = render(
      <>
        <Sidebar label="Desktop navigation" sections={sections} />
        <Sidebar label="Mobile navigation" sections={sections} />
      </>,
    );

    const headings = Array.from(container.querySelectorAll<HTMLHeadingElement>(".paper-sidebar__title"));
    const headingIds = headings.map((heading) => heading.id);
    expect(new Set(headingIds)).toHaveProperty("size", headingIds.length);
    for (const headingId of headingIds) {
      expect(headingId).toMatch(/^[a-zA-Z][a-zA-Z0-9_-]*$/u);
    }

    for (const section of container.querySelectorAll<HTMLElement>(".paper-sidebar__section")) {
      const labelledBy = section.getAttribute("aria-labelledby");
      expect(labelledBy).toBeTruthy();
      expect(container.querySelectorAll(`[id="${labelledBy}"]`)).toHaveLength(1);
      expect(section.querySelector("h2")).toHaveAttribute("id", labelledBy);
    }
  });

  it("uses ordered Breadcrumb semantics with a non-link current page", () => {
    render(
      <Breadcrumb items={[
        { id: "home", label: "Home", href: "/" },
        { id: "contests", label: "Contests", href: "/contests" },
        { id: "round", label: "August Japanese" },
      ]} />,
    );

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(breadcrumb).getAllByRole("listitem")).toHaveLength(3);
    expect(within(breadcrumb).getByText("August Japanese").closest(".paper-breadcrumb__current")).toHaveAttribute("aria-current", "page");
    expect(within(breadcrumb).queryByRole("link", { name: "August Japanese" })).not.toBeInTheDocument();
  });

  it("keeps horizontal and vertical tab bars as linked navigation", () => {
    const links = [
      { id: "entries", label: "Entries", href: "/profile/entries" },
      { id: "stats", label: "Statistics", href: "/profile/stats", current: true },
    ];
    render(
      <>
        <Tabbar links={links} label="Profile views" renderLink={renderRouterLink} />
        <VerticalTabbar links={links} label="Profile views vertical" renderLink={renderRouterLink} />
      </>,
    );

    for (const navigation of screen.getAllByRole("navigation")) {
      const current = within(navigation).getByRole("link", { name: "Statistics" });
      expect(current).toHaveAttribute("aria-current", "page");
      expect(current).toHaveAttribute("data-router-link", "true");
    }
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("reveals the current horizontal destination without scrolling again on unrelated renders", () => {
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const list = this.classList.contains("paper-tabbar__list");
      const statistics = this.getAttribute("href") === "/stats";
      return { left: list ? 0 : statistics ? 240 : -160, right: list ? 200 : statistics ? 360 : -60 } as DOMRect;
    });
    try {
      const links = [{ id: "entries", label: "Entries", href: "/entries" }, { id: "stats", label: "Statistics", href: "/stats" }];
      const { rerender } = render(<Tabbar links={links} currentPath="/stats" />);
      const list = screen.getByRole("list");
      expect(list.scrollLeft).toBe(160);
      rerender(<Tabbar links={[...links]} currentPath="/stats" label="Renamed navigation" />);
      expect(list.scrollLeft).toBe(160);
      rerender(<Tabbar links={links} currentPath="/entries" />);
      expect(list.scrollLeft).toBe(0);
    } finally {
      measure.mockRestore();
    }
  });

  it("fades the end once a tab added later no longer fits, and keeps the current tab clear of the fade", () => {
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const list = this.classList.contains("paper-tabbar__list");
      const entries = this.getAttribute("href") === "/entries";
      return { left: list || entries ? 0 : 240, right: list ? 200 : entries ? 100 : 360 } as DOMRect;
    });
    try {
      const entries = { id: "entries", label: "Entries", href: "/entries" };
      const links = [entries, { id: "stats", label: "Statistics", href: "/stats" }];
      const { rerender } = render(<Tabbar links={[entries]} currentPath="/entries" />);
      const list = screen.getByRole("list");
      const endFade = "[mask-image:var(--effect-edge-fade-right)]";
      expect(list).not.toHaveClass(endFade);

      Object.defineProperty(list, "clientWidth", { configurable: true, value: 200 });
      Object.defineProperty(list, "scrollWidth", { configurable: true, value: 360 });
      rerender(<Tabbar links={links} currentPath="/entries" />);
      expect(list).toHaveClass(endFade);

      list.style.scrollPaddingLeft = "24px";
      rerender(<Tabbar links={links} currentPath="/stats" />);
      expect(list.scrollLeft).toBe(184);
    } finally {
      measure.mockRestore();
    }
  });

  it("paginates with callbacks and disables unavailable edge controls", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    const { rerender } = render(
      <Pagination totalPages={12} currentPage={5} onPageChange={onPageChange} siblingCount={1} />,
    );

    expect(document.querySelectorAll(".paper-pagination__gap").length).toBeGreaterThan(0);
    expect(screen.getByText("5")).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenCalledWith(6);

    rerender(<Pagination totalPages={12} currentPage={1} onPageChange={onPageChange} />);
    expect(screen.queryByRole("button", { name: "Previous page" })).not.toBeInTheDocument();
    expect(screen.getByText("Previous").closest(".paper-pagination__control")).toHaveAttribute("aria-disabled", "true");
  });

  it("renders pagination hrefs through the router adapter and intercepts only when requested", async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(
      <Pagination
        totalPages={3}
        currentPage={2}
        getHref={(page) => `/entries?page=${page}`}
        onPageChange={onPageChange}
        renderLink={renderRouterLink}
      />,
    );

    const next = screen.getByRole("link", { name: "Next page" });
    expect(next).toHaveAttribute("href", "/entries?page=3");
    expect(next).toHaveAttribute("data-router-link", "true");
    await user.click(screen.getByRole("link", { name: "Page 1" }));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it.each(["ctrlKey", "metaKey", "shiftKey", "altKey"])("preserves modified pagination navigation for %s", (modifier) => {
    const onPageChange = vi.fn();
    render(<Pagination totalPages={3} currentPage={2} getHref={(page) => `#page-${page}`} onPageChange={onPageChange} />);
    const allowed = fireEvent.click(screen.getByRole("link", { name: "Next page" }), { [modifier]: true });
    expect(onPageChange).not.toHaveBeenCalled();
    expect(allowed).toBe(true);
  });

  it("ships complete Stable catalog records and deterministic fixtures", () => {
    expect(navigationDocuments).toHaveLength(6);
    expect(navigationFixtures).toHaveLength(6);
    expect(navigationDocuments.map(({ route }) => route)).toEqual([
      "/components/navigation/navbar",
      "/components/navigation/sidebar",
      "/components/navigation/breadcrumb",
      "/components/navigation/tabbar",
      "/components/navigation/vertical-tabbar",
      "/components/navigation/pagination",
    ]);

    for (const document of navigationDocuments) {
      expect(document.lifecycle).toBe("Stable");
      expect(Object.keys(document.sections?.required ?? {})).toEqual(
        expect.arrayContaining([...REQUIRED_COMPONENT_SECTION_KEYS]),
      );
      expect(document.fixtureIds).toHaveLength(1);
    }
    for (const fixture of navigationFixtures) {
      expect(fixture.deterministic).toBe(true);
      expect(fixture.code).toMatch(/from ['"]paper-ui['"]/);
    }
  });
});
