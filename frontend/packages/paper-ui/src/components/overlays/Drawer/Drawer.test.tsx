import { publishedPrimitiveFixtures } from "../../../catalog/published-primitives";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DRAWER_PLACEMENTS, Drawer } from "./Drawer";

function ControlledDrawer({ onChange = vi.fn() }: { onChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        onChange(nextOpen);
      }}
      trigger={<button type="button">Browse entries</button>}
      title="Reading entries"
      description="Choose an entry to review."
      closeLabel="Close entries"
    >
      <a href="#first">First entry</a>
      <button type="button">Last action</button>
    </Drawer>
  );
}

describe("Drawer", () => {
  it("supports controlled state, accessible naming, Escape dismissal, and focus restoration", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ControlledDrawer onChange={onChange} />);

    const trigger = screen.getByRole("button", { name: "Browse entries" });
    await user.click(trigger);

    const drawer = screen.getByRole("dialog", { name: "Reading entries" });
    expect(drawer).toHaveAccessibleDescription("Choose an entry to review.");
    expect(drawer).toHaveAttribute("data-placement", "end");
    expect(onChange).toHaveBeenLastCalledWith(true);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(trigger).toHaveFocus();
  });

  it("contains focus, exposes a labeled close control, and dismisses from the backdrop", async () => {
    const user = userEvent.setup();
    render(<ControlledDrawer />);

    await user.click(screen.getByRole("button", { name: "Browse entries" }));
    const close = screen.getByRole("button", { name: "Close entries" });
    expect(close.querySelector("svg")).not.toBeNull();

    expect(document.querySelectorAll("[data-base-ui-focus-guard]")).toHaveLength(2);
    expect(
      Array.from(document.querySelectorAll("[data-base-ui-inert]")).length,
    ).toBeGreaterThan(0);

    await user.click(document.querySelector<HTMLElement>(".paper-drawer__backdrop")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("supports start placement and keeps its portal in the trigger owner document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const user = userEvent.setup({ document: frameDocument });
    const { unmount } = render(
      <Drawer
        defaultOpen={false}
        placement="start"
        trigger={<button type="button">Open filters</button>}
        title="Filters"
      >
        <button type="button">Apply filters</button>
      </Drawer>,
      { container, baseElement: frameDocument.body },
    );

    await user.click(
      within(frameDocument.body).getByRole("button", { name: "Open filters" }),
    );
    const drawer = within(frameDocument.body).getByRole("dialog", {
      name: "Filters",
    });
    expect(drawer).toHaveAttribute("data-placement", "start");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    unmount();
    frame.remove();
  });
  it("opens as a bottom sheet from a list row's own link, with no trigger, and returns focus to that link", async () => {
    const user = userEvent.setup();
    function Rows() {
      const [open, setOpen] = useState<string | null>(null);
      return (
        <>
          {["Shiori", "Log Spammer"].map((name) => (
            <a key={name} href={`?app=${name}`} onClick={(event) => { event.preventDefault(); setOpen(name); }}>{name}</a>
          ))}
          <Drawer placement="bottom" open={open !== null} onOpenChange={(next) => { if (!next) setOpen(null); }} title={open ?? ""}>
            <p>Details</p>
          </Drawer>
        </>
      );
    }
    render(<Rows />);

    expect(DRAWER_PLACEMENTS).toContain("bottom");
    const row = screen.getByRole("link", { name: "Log Spammer" });
    await user.click(row);
    const sheet = screen.getByRole("dialog", { name: "Log Spammer" });
    expect(sheet).toHaveAttribute("data-placement", "bottom");

    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(row).toHaveFocus();
  });
  it("keeps a drawer with no trigger in its own document, such as a catalogue iframe", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const { unmount } = render(
      <Drawer placement="bottom" open onOpenChange={() => {}} title="Kiki">
        <p>Details</p>
      </Drawer>,
      { container, baseElement: frameDocument.body },
    );

    expect(within(frameDocument.body).getByRole("dialog", { name: "Kiki" })).toBeInTheDocument();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    unmount();
    frame.remove();
  });
});

  it("applies drawer filters and restores its trigger, while dismissal leaves committed filters unchanged", async () => {
    const user = userEvent.setup();
    const drawer = publishedPrimitiveFixtures.find((fixture) => fixture.id === "drawer.filters");
    render(<>{drawer?.render()}</>);
    const trigger = screen.getByRole("button", { name: "Review filters" });
    await user.click(trigger);
    await user.selectOptions(screen.getByLabelText("Language"), "Japanese");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(screen.getByRole("status")).toHaveTextContent("Showing: Japanese");
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.selectOptions(screen.getByLabelText("Language"), "French");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("status")).toHaveTextContent("Showing: Japanese");
    await user.click(trigger);
    expect(screen.getByLabelText("Language")).toHaveValue("Japanese");
  });
