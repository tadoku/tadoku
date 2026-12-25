import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { catalogRegistry } from "../src/catalog";

function example(id: string) {
  const fixture = catalogRegistry.fixtures.find((item) => item.id === id);
  if (!fixture) throw new Error(`Missing catalogue fixture ${id}`);
  return render(<>{fixture.render()}</>);
}

describe("page composition examples teach observable outcomes", () => {
  it("labels every status tone with text", () => {
    example("status-tag.tones");

    for (const label of ["Unlisted", "Scheduled", "Live now", "Draft", "Unavailable"]) {
      expect(screen.getByText(label)).toBeVisible();
    }
  });

  it("recovers from a search without results and returns focus to the search", async () => {
    const user = userEvent.setup();
    example("empty-state.no-results");

    expect(screen.getByRole("heading", { level: 2, name: /No contests match/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    const search = screen.getByRole("searchbox", { name: "Find a contest" });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    expect(screen.queryByRole("heading", { name: /No contests match/ })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("3 contests");
  });

  it("narrows logs from the Filters menu and disables, in place, values without results", async () => {
    const user = userEvent.setup();
    example("pattern.filter-bar");

    const trigger = document.querySelector<HTMLElement>(".paper-filter-menu__trigger--menu")!;
    expect(screen.queryByRole("group", { name: "Applied filters" })).not.toBeInTheDocument();
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /Spanish/ }));

    const activity = within(screen.getByRole("group", { name: "Activity" }));
    expect(activity.getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveAttribute("aria-disabled", "true");
    expect(activity.getByRole("menuitemcheckbox", { name: /Listening/ })).toHaveTextContent("105.5");
    await user.keyboard("{Escape}");

    expect(trigger).toHaveAccessibleName("Filters (1)");
    expect(screen.getByRole("group", { name: "Applied filters" })).toHaveTextContent("3 logs of 7");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).not.toContain(
      expect.stringContaining("Yotsuba"),
    );
  });

  it("removes filters from their chips and clears back to the Filters button", async () => {
    const user = userEvent.setup();
    example("pattern.filter-bar");

    const trigger = document.querySelector<HTMLElement>(".paper-filter-menu__trigger--menu")!;
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /podcast/ }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: /Japanese/ }));
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Remove Japanese" }));
    expect(screen.getByRole("button", { name: "Remove podcast" })).toHaveFocus();
    expect(screen.getByRole("group", { name: "Applied filters" })).toHaveTextContent("2 logs of 7");

    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAccessibleName("Filters");
    expect(screen.queryByRole("group", { name: "Applied filters" })).not.toBeInTheDocument();
  });

  it("explains a chip removal that leaves no matches and clears back to the Filters button", async () => {
    const user = userEvent.setup();
    example("pattern.filter-bar");

    const trigger = document.querySelector<HTMLElement>(".paper-filter-menu__trigger--menu")!;
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /novel/ }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: /podcast/ }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: /Reading/ }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Remove novel" }));

    expect(screen.getByRole("heading", { level: 3, name: "No logs match these filters" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(trigger).toHaveFocus();
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
  });
});
