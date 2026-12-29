import { act, render, screen, within } from "@testing-library/react";
import type { FilterMenuSection } from "../src/components/forms/FilterMenu/FilterMenu";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  Controlled, baseSections, hiddenChoices, menuTrigger, noPoints, sheetTrigger,
} from "../src/components/forms/FilterMenu/FilterMenu.fixtures";

describe("FilterMenu focus as choices change", () => {
  it("lets ArrowDown reach the first row after clearing the only selection while points load", async () => {
    const user = userEvent.setup();
    const view = render(<Controlled sections={[noPoints]} />);
    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    act(() => menu.getByRole("menuitem", { name: "Clear Language" }).focus());
    await user.keyboard("{Enter}");
    view.rerender(<Controlled sections={[{ ...noPoints, values: [{ ...noPoints.values[0], points: 1 }] }]} />);
    await user.keyboard("{ArrowDown}");
    expect(menu.getByRole("menuitemcheckbox", { name: /Japanese/ })).toHaveFocus();
  });

  it("uses the expanded arrow order before a deferred Clear finishes", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[{ ...baseSections[1], selected: ["drama"] }]} defer={() => undefined} />);
    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    act(() => menu.getByRole("menuitem", { name: "Clear Tags" }).focus());
    await user.keyboard("{Enter}");
    expect(menu.getByRole("menuitemcheckbox", { name: /drama/ })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(menu.getByRole("menuitemcheckbox", { name: /novel/ })).toHaveFocus();
  });

  it("keeps Show all in the arrow order when a deferred Clear removes an earlier item", async () => {
    const user = userEvent.setup();
    const waiting: (() => void)[] = [];
    render(<Controlled sections={[{ ...baseSections[1], selected: ["podcast"] }]} defer={(apply) => waiting.push(apply)} />);
    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    act(() => menu.getByRole("menuitem", { name: "Clear Tags" }).focus());
    await user.keyboard("{Enter}{ArrowDown}");
    expect(menu.getByRole("menuitem", { name: "Show all 9" })).toHaveFocus();
    act(() => waiting.forEach((apply) => apply()));
    await user.keyboard("{ArrowUp}");
    expect(menu.getByRole("menuitemcheckbox", { name: /podcast/ })).toHaveFocus();
  });

  it("focuses the first enabled revealed value before the next section", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[hiddenChoices, baseSections[0]]} />);
    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    act(() => menu.getByRole("menuitem", { name: "Show all 9" }).focus());
    await user.keyboard("{Enter}");
    expect(menu.getByRole("menuitemcheckbox", { name: /drama/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(menu.getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveFocus();
  });

  it("focuses the first enabled revealed checkbox in a single-section sheet", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[hiddenChoices]} />);
    await user.click(sheetTrigger());
    const sheet = within(await screen.findByRole("dialog"));
    act(() => sheet.getByRole("button", { name: "Show all 9" }).focus());
    await user.keyboard("{Enter}");
    expect(sheet.getByRole("checkbox", { name: /drama/ })).toHaveFocus();
  });

  // At its limit, the section's other values are disabled until Clear applies, so focus moves to the next section.
  const full: FilterMenuSection = {
    id: "tag",
    label: "Tags",
    max: 2,
    values: [
      { value: "manga", label: "manga", points: 0 },
      { value: "news", label: "news", points: 0 },
      { value: "drama", label: "drama", points: 5 },
    ],
    selected: ["manga", "news"],
  };

  it("moves focus past a full section's disabled values when Clear removes its unmatched choices in the menu", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[full, baseSections[0]]} />);
    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    act(() => menu.getByRole("menuitem", { name: "Clear Tags" }).focus());
    await user.keyboard("{Enter}");
    expect(menu.getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveFocus();
  });

  it("moves focus past a full section's disabled values when Clear removes its unmatched choices in the sheet", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[full, baseSections[0]]} />);
    await user.click(sheetTrigger());
    const sheet = within(await screen.findByRole("dialog"));
    act(() => sheet.getByRole("button", { name: "Clear Tags" }).focus());
    await user.keyboard("{Enter}");
    expect(sheet.getByRole("checkbox", { name: /Reading/ })).toHaveFocus();
  });
});
