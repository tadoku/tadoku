import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { FilterMenu, type FilterMenuHandle, type FilterMenuSection } from "./FilterMenu";

const tags = ["audiobook", "dense", "fiction", "manga", "news", "podcast", "graded", "novel", "drama"];

const baseSections: readonly FilterMenuSection[] = [
  {
    id: "activity",
    label: "Activity",
    values: [
      { value: "reading", label: "Reading", points: 1240.5 },
      { value: "listening", label: "Listening", points: 830 },
      { value: "speaking", label: "Speaking", points: 0 },
    ],
    selected: [],
  },
  {
    id: "tag",
    label: "Tags",
    values: tags.map((tag, index) => ({ value: tag, label: tag, points: 100 - index })),
    selected: [],
  },
];

const noPoints: FilterMenuSection = {
  id: "language",
  label: "Language",
  values: [{ value: "jpn", label: "Japanese", points: 0 }],
  selected: ["jpn"],
};

function Controlled({
  sections = baseSections,
  onChange = vi.fn(),
  onClear = vi.fn(),
  defer,
}: {
  sections?: readonly FilterMenuSection[];
  onChange?: (sectionId: string, values: readonly string[]) => void;
  onClear?: () => void;
  /** Receives each selection change to apply later, as when a route has to load first. Without it they apply at once. */
  defer?: (apply: () => void) => void;
}) {
  const [selected, setSelected] = useState<Record<string, readonly string[]>>(
    Object.fromEntries(sections.map((section) => [section.id, section.selected])),
  );
  const count = Object.values(selected).flat().length;
  return (
    <FilterMenu
      sections={sections.map((section) => ({ ...section, selected: selected[section.id] ?? [] }))}
      onChange={(sectionId, values) => {
        onChange(sectionId, values);
        const apply = () => setSelected((current) => ({ ...current, [sectionId]: values }));
        if (defer) defer(apply);
        else apply();
      }}
      onClear={() => {
        onClear();
        setSelected({});
      }}
      resultLabel={`${83 - count} logs`}
    />
  );
}

const menuTrigger = () =>
  document.querySelector<HTMLElement>(".paper-filter-menu__trigger--menu")!;
const sheetTrigger = () =>
  document.querySelector<HTMLElement>(".paper-filter-menu__trigger--sheet")!;

describe("FilterMenu on desktop", () => {
  it("keeps the menu open while several values are ticked and reports every selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: /Reading/ }));
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: /Listening/ }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveAttribute("aria-checked", "true");
    expect(onChange).toHaveBeenLastCalledWith("activity", ["reading", "listening"]);
    expect(menuTrigger()).toHaveAccessibleName("Filters (2)");
  });

  it("removes a value when it is unticked", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Controlled
        onChange={onChange}
        sections={[{ ...baseSections[0], selected: ["reading", "listening"] }]}
      />,
    );

    await user.click(menuTrigger());
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /Reading/ }));
    expect(onChange).toHaveBeenLastCalledWith("activity", ["listening"]);
  });

  it.each([
    ["Escape", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
    ["an outside press", async (user: ReturnType<typeof userEvent.setup>) => user.click(document.body)],
  ])("closes on %s and returns focus to the trigger", async (_name, dismiss) => {
    // Base UI returns focus after an outside press only where focus() reads preventScroll, which jsdom does not.
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options) {
      void options?.preventScroll;
      focus.call(this, options);
    });
    const user = userEvent.setup();
    render(<Controlled />);

    await user.click(menuTrigger());
    await screen.findByRole("menu");
    await dismiss(user);

    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(menuTrigger()).toHaveFocus();
  });

  it("names each value with its points and disables values without points in place", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveTextContent("1,240.5");
    const names = within(menu).getAllByRole("menuitemcheckbox").map((item) => item.textContent);
    expect(names.slice(0, 3)).toEqual(["Reading1,240.5", "Listening830", "Speaking0"]);
    const speaking = within(menu).getByRole("menuitemcheckbox", { name: /Speaking/ });
    expect(speaking).toHaveAttribute("aria-disabled", "true");
    await user.click(speaking);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps a chosen value listed, checked and untickable when it has no points", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} sections={[{ ...baseSections[0], selected: ["speaking"] }]} />);

    await user.click(menuTrigger());
    const speaking = await screen.findByRole("menuitemcheckbox", { name: /Speaking/ });
    expect(speaking).toHaveAttribute("aria-checked", "true");
    expect(speaking).not.toHaveAttribute("aria-disabled");
    await user.click(speaking);
    expect(onChange).toHaveBeenLastCalledWith("activity", []);
  });

  it("shows the first values, keeps chosen later values, and reveals the rest from Show all", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[{ ...baseSections[1], selected: ["drama"] }]} />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    const names = () => within(menu).getAllByRole("menuitemcheckbox").map((item) => item.textContent);
    expect(names()).toHaveLength(7);
    expect(within(menu).getByRole("menuitemcheckbox", { name: /drama/ })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).queryByRole("menuitemcheckbox", { name: /graded/ })).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("menuitem", { name: "Show all 9" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(names()).toHaveLength(9);
    expect(within(menu).queryByRole("menuitem", { name: /Show all/ })).not.toBeInTheDocument();
  });

  it("clears one section from its Clear and leaves the others", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Controlled
        onChange={onChange}
        sections={[
          { ...baseSections[0], selected: ["reading"] },
          { ...baseSections[1], selected: ["manga"] },
        ]}
      />,
    );

    await user.click(menuTrigger());
    const activity = within(await screen.findByRole("group", { name: "Activity" }));
    await user.click(activity.getByRole("menuitem", { name: "Clear Activity" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("activity", []);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(menuTrigger()).toHaveAccessibleName("Filters (1)");
    expect(within(screen.getByRole("group", { name: "Tags" })).getByRole("menuitem", { name: "Clear Tags" }))
      .toBeInTheDocument();
  });

  describe.each([{ when: "at once" }, { when: "after the choice" }])("with the selection changing $when", ({ when }) => {
    const waiting: (() => void)[] = [];
    const defer = when === "at once" ? undefined : (apply: () => void) => void waiting.push(apply);

    async function pressClear(user: ReturnType<typeof userEvent.setup>, name: string) {
      await user.click(menuTrigger());
      const menu = await screen.findByRole("menu");
      within(menu).getByRole("menuitem", { name }).focus();
      await user.keyboard("{Enter}");
      act(() => waiting.splice(0).forEach((apply) => apply()));
      expect(within(menu).queryByRole("menuitem", { name })).not.toBeInTheDocument();
      return within(menu);
    }

    it("moves focus from Clear to the section's first chosen value, and the next arrow continues from it", async () => {
      const user = userEvent.setup();
      render(<Controlled defer={defer} sections={[{ ...baseSections[0], selected: ["reading"] }, baseSections[1]]} />);

      const menu = await pressClear(user, "Clear Activity");
      expect(menu.getByRole("menuitemcheckbox", { name: /Reading/ })).toHaveFocus();
      await user.keyboard("{ArrowDown}");
      expect(menu.getByRole("menuitemcheckbox", { name: /Listening/ })).toHaveFocus();
    });

    it("keeps focus on a chosen value past the first six when Clear reveals the rest", async () => {
      const user = userEvent.setup();
      render(<Controlled defer={defer} sections={[{ ...baseSections[1], selected: ["drama"] }]} />);

      const menu = await pressClear(user, "Clear Tags");
      expect(menu.getAllByRole("menuitemcheckbox")).toHaveLength(9);
      expect(menu.getByRole("menuitemcheckbox", { name: /drama/ })).toHaveFocus();
      await user.keyboard("{ArrowUp}");
      expect(menu.getByRole("menuitemcheckbox", { name: /novel/ })).toHaveFocus();
    });

    it("moves focus from Clear to another section when no value of its own has points, and the arrows keep working", async () => {
      const user = userEvent.setup();
      render(<Controlled defer={defer} sections={[noPoints, baseSections[1]]} />);

      const menu = await pressClear(user, "Clear Language");
      expect(menu.getByRole("menuitemcheckbox", { name: /audiobook/ })).toHaveFocus();
      await user.keyboard("{ArrowDown}");
      expect(menu.getByRole("menuitemcheckbox", { name: /dense/ })).toHaveFocus();
    });
  });

  it("moves focus from Show all to the last of the first values, so the next arrow reaches the revealed ones", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[{ ...baseSections[1], selected: ["drama"] }]} />);

    await user.click(menuTrigger());
    const menu = within(await screen.findByRole("menu"));
    menu.getByRole("menuitem", { name: "Show all 9" }).focus();
    await user.keyboard("{Enter}");
    expect(menu.getByRole("menuitemcheckbox", { name: /podcast/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(menu.getByRole("menuitemcheckbox", { name: /graded/ })).toHaveFocus();
  });

  it("clears everything from Clear all, closes and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<Controlled onClear={onClear} sections={[{ ...baseSections[0], selected: ["reading"] }]} />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("82 logs");
    await user.click(within(menu).getByRole("menuitem", { name: "Clear all" }));

    expect(onClear).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(menuTrigger()).toHaveFocus();
    expect(menuTrigger()).toHaveAccessibleName("Filters");
  });

  it("offers no Clear or Clear all while nothing is chosen", async () => {
    const user = userEvent.setup();
    render(<Controlled />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: /Clear/ })).not.toBeInTheDocument();
    expect(menu).toHaveTextContent("83 logs");
  });
});

describe("FilterMenu on a phone", () => {
  it("opens a sheet that applies choices as they are ticked and closes from its result button", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.click(within(sheet).getByRole("checkbox", { name: /Listening/ }));

    expect(onChange).toHaveBeenLastCalledWith("activity", ["listening"]);
    expect(within(sheet).getByRole("checkbox", { name: /Listening/ })).toBeChecked();
    await user.click(within(sheet).getByRole("button", { name: "Show 82 logs" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sheetTrigger()).toHaveFocus();
    expect(sheetTrigger()).toHaveAccessibleName("Filters (1)");
  });

  it("traps focus inside the sheet", async () => {
    const user = userEvent.setup();
    render(<Controlled />);

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    for (let step = 0; step < 20; step += 1) {
      await user.tab();
      await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
    }
  });

  it("disables values without points in place", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[baseSections[0]]} />);

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(within(sheet).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent))
      .toEqual(["Reading1,240.5", "Listening830", "Speaking0"]);
    expect(within(sheet).getByRole("checkbox", { name: /Speaking/ })).toBeDisabled();
  });

  it("lists more values before Show all than the desktop menu", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[baseSections[1]]} />);

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(within(sheet).getAllByRole("checkbox")).toHaveLength(8);
    await user.click(within(sheet).getByRole("button", { name: "Show all 9" }));
    expect(within(sheet).getAllByRole("checkbox")).toHaveLength(9);
  });

  it("clears one section, or everything and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onClear = vi.fn();
    render(
      <Controlled
        onChange={onChange}
        onClear={onClear}
        sections={[
          { ...baseSections[0], selected: ["reading"] },
          { ...baseSections[1], selected: ["manga"] },
        ]}
      />,
    );

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    await user.click(within(sheet).getByRole("button", { name: "Clear Tags" }));
    expect(onChange).toHaveBeenLastCalledWith("tag", []);
    expect(within(sheet).getByRole("checkbox", { name: /Reading/ })).toBeChecked();

    await user.click(within(sheet).getByRole("button", { name: "Clear all" }));
    expect(onClear).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sheetTrigger()).toHaveFocus();
  });
});

describe("FilterMenu focus on a phone", () => {
  const eleven = [...tags, "essay", "lyrics"];
  const many: FilterMenuSection = {
    id: "tag",
    label: "Tags",
    values: eleven.map((tag, index) => ({ value: tag, label: tag, points: 100 - index })),
    selected: ["lyrics"],
  };

  it("moves focus from Show all to the last of the first values, so Tab reaches the revealed ones", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[many]} />);

    await user.click(sheetTrigger());
    const sheet = within(await screen.findByRole("dialog", { name: "Filters" }));
    sheet.getByRole("button", { name: "Show all 11" }).focus();
    await user.keyboard("{Enter}");
    expect(sheet.getByRole("checkbox", { name: /novel/ })).toHaveFocus();
    await user.tab();
    expect(sheet.getByRole("checkbox", { name: /drama/ })).toHaveFocus();
  });

  it("moves focus from Clear to another section when no value of its own has points", async () => {
    const user = userEvent.setup();
    render(<Controlled sections={[noPoints, baseSections[1]]} />);

    await user.click(sheetTrigger());
    const sheet = within(await screen.findByRole("dialog", { name: "Filters" }));
    sheet.getByRole("button", { name: "Clear Language" }).focus();
    await user.keyboard("{Enter}");
    expect(sheet.getByRole("checkbox", { name: /audiobook/ })).toHaveFocus();
  });
});

describe("FilterMenu focus handle", () => {
  it("lets the screen return focus to the trigger after clearing filters elsewhere", () => {
    const ref = createRef<FilterMenuHandle>();
    render(<FilterMenu ref={ref} sections={baseSections} onChange={vi.fn()} onClear={vi.fn()} resultLabel="83 logs" />);

    ref.current?.focus();
    expect(document.activeElement).toHaveAccessibleName("Filters");
  });
});

describe("FilterMenu loading its points on demand", () => {
  const props = { sections: baseSections, onChange: vi.fn(), onClear: vi.fn(), resultLabel: "83 logs" };

  it("reports the desktop menu opening and closing, and says its values are loading", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<FilterMenu {...props} onOpenChange={onOpenChange} loading />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(within(menu).getByText("Loading…")).toHaveAttribute("role", "status");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("reports the phone sheet opening and closing from its result button, and says its values are loading", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<FilterMenu {...props} onOpenChange={onOpenChange} loading />);

    await user.click(sheetTrigger());
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(within(sheet).getByText("Loading…")).toHaveAttribute("role", "status");

    await user.click(within(sheet).getByRole("button", { name: "Show 83 logs" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("says nothing about loading once the points are there", async () => {
    const user = userEvent.setup();
    render(<FilterMenu {...props} />);

    await user.click(menuTrigger());
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByText("Loading…")).not.toBeInTheDocument();
  });
});
