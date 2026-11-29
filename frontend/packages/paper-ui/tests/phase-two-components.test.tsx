import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { usePaperForm, ActionMenu, Button, Modal, buttonClassName } from '../src';

import { describe, expect, it, vi } from "vitest";

function InputForm({ onSubmit = vi.fn() }: { onSubmit?: (value: unknown) => void }) {
  const methods = usePaperForm({ defaultValues: ({ title: "" } as { title: string }), onSubmit: ({ value }) => onSubmit(value) });
  return (
    <methods.AppForm>
      <methods.Form>
        <methods.AppField name="title" validators={{ onChange: ({ value }) => { if (!value) return ("Enter a log title."); } }}>{field => <field.Input label="Log title" hint="Use a recognizable name." required />}</methods.AppField>
        <Button type="submit">Save log</Button>
      </methods.Form>
    </methods.AppForm>
  );
}

describe("Button", () => {
  it("defaults to a non-submitting native button and shares its recipe", async () => {
    const user = userEvent.setup();
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button variant="outline">Review log</Button>
        <a className={buttonClassName({ variant: "outline" })} href="#logs">
          View logs
        </a>
      </form>,
    );

    const button = screen.getByRole("button", { name: "Review log" });
    expect(button).toHaveAttribute("type", "button");
    expect(button.className).toBe(buttonClassName({ variant: "outline" }));
    expect(screen.getByRole("link", { name: "View logs" })).not.toHaveAttribute(
      "role",
      "button",
    );
    await user.click(button);
    expect(submit).not.toHaveBeenCalled();
  });

  it("keeps its name, reports busy, and blocks repeat activation while loading", async () => {
    const user = userEvent.setup();
    const activate = vi.fn();
    render(
      <Button loading loadingLabel="Saving reading log" onClick={activate}>
        Save log
      </Button>,
    );

    const button = screen.getByRole("button", { name: /Save log/u });
    expect(button).toHaveAccessibleName("Save log");
    expect(button).toHaveAccessibleDescription("Saving reading log");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
    await user.click(button);
    expect(activate).not.toHaveBeenCalled();
  });
});

describe("Input", () => {
  it("associates label and hint, then submits through TanStack Form", async () => {
    const user = userEvent.setup();
    const submit = vi.fn();
    render(<InputForm onSubmit={submit} />);

    const input = screen.getByRole("textbox", { name: "Log title" });
    expect(input).toHaveAccessibleDescription("Use a recognizable name.");
    await user.type(input, "August reading");
    await user.click(screen.getByRole("button", { name: "Save log" }));
    expect(submit).toHaveBeenCalledWith(
      { title: "August reading" }
    );
  });

  it("associates a recoverable validation error", async () => {
    const user = userEvent.setup();
    render(<InputForm />);
    await user.click(screen.getByRole("button", { name: "Save log" }));

    await screen.findByRole("alert");
    const input = screen.getByRole("textbox", { name: "Log title" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Use a recognizable name. Enter a log title.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a log title.");
  });
});

describe("Modal", () => {
  it("opens with dialog semantics, closes with Escape, and returns focus", async () => {
    const user = userEvent.setup();
    render(
      <Modal
        triggerLabel="Review deletion"
        title="Delete this log?"
        description="This cannot be undone."
      >
        <p>August reading log</p>
      </Modal>,
    );

    const trigger = screen.getByRole("button", { name: "Review deletion" });
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Delete this log?" })).toHaveAccessibleDescription(
      "This cannot be undone.",
    );
    const iconClose = document.querySelector(".paper-modal__icon-close");
    expect(iconClose?.querySelector("svg")).not.toBeNull();
    expect(iconClose).not.toHaveTextContent("×");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("runs an explicit primary action and closes", async () => {
    const user = userEvent.setup();
    const remove = vi.fn();
    render(
      <Modal
        triggerLabel="Review deletion"
        title="Delete this log?"
        closeLabel="Keep log"
        action={{ label: "Delete log", variant: "destructive", onAction: remove }}
      >
        <p>August reading log</p>
      </Modal>,
    );

    await user.click(screen.getByRole("button", { name: "Review deletion" }));
    await user.click(screen.getByRole("button", { name: "Delete log" }));
    expect(remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps its portal in the trigger owner document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const user = userEvent.setup({ document: frameDocument });
    const { unmount } = render(
      <Modal triggerLabel="Open details" title="Log details">
        <p>Japanese · 120 pages</p>
      </Modal>,
      { container, baseElement: frameDocument.body },
    );

    await user.click(within(frameDocument.body).getByRole("button", { name: "Open details" }));
    expect(within(frameDocument.body).getByRole("dialog", { name: "Log details" })).toBeInTheDocument();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    unmount();
    frame.remove();
  });
});

describe("ActionMenu", () => {
  it("composes an owned trigger without taking over its markup or losing menu behavior", async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLButtonElement>();
    const onSelect = vi.fn();
    const triggerProps = {
      trigger: <button ref={ref} type="button" className="account-trigger"><strong>AV</strong></button>,
    };
    render(<ActionMenu {...triggerProps} label="Account" items={[{ id: "profile", label: "Profile", onSelect }]} />);
    const trigger = screen.getByRole("button", { name: "Account" });
    expect(trigger).toHaveClass("account-trigger");
    expect(trigger).not.toHaveClass("paper-button");
    expect(trigger).toHaveTextContent("AV");
    expect(ref.current).toBe(trigger);
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: "Profile" })).toHaveFocus();
    expect(trigger).toHaveAttribute("data-popup-open");
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(trigger).not.toHaveAttribute("data-popup-open");
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Profile" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(trigger).toHaveFocus();
  });

  it("keeps a custom account icon decorative and retains keyboard focus", async () => {
    const user = userEvent.setup();
    render(<ActionMenu label="Anton account menu" iconOnly
      triggerIcon={<svg data-testid="account-icon"><title>Account</title></svg>}
      items={[{ id: "profile", label: "My profile", onSelect: vi.fn() }]} />);
    const trigger = screen.getByRole("button", { name: "Anton account menu" });
    expect(screen.getByTestId("account-icon").closest('[aria-hidden="true"]')).not.toBeNull();
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("menuitem", { name: "My profile" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("labels its items with a heading, such as the account's name", async () => {
    const user = userEvent.setup();
    const items = [{ id: "profile", label: "Profile", onSelect: vi.fn() }];
    render(<ActionMenu label="Account menu" heading="Anton" iconOnly items={items} />);
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    const item = await screen.findByRole("menuitem", { name: "Profile" });
    expect(screen.getByRole("group", { name: "Anton" })).toContainElement(item);
  });

  it("uses the curated chevron and offers a named icon-only trigger", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const items = [{ id: "edit", label: "Edit log", onSelect }];
    const { rerender } = render(<ActionMenu label="Log actions" items={items} />);
    const trigger = screen.getByRole("button", { name: "Log actions" });
    expect(trigger).not.toHaveTextContent("▾");
    expect(trigger.querySelector("svg.paper-icon-compact")).not.toBeNull();
    rerender(<ActionMenu label="Log actions" items={items} iconOnly />);
    expect(trigger).toHaveAccessibleName("Log actions");
    expect(trigger.textContent).toBe("");
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Edit log" }));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("aligns the menu to the end of its trigger", async () => {
    const user = userEvent.setup();
    render(
      <ActionMenu
        label="Log actions"
        items={[{ id: "edit", label: "Edit log", onSelect: vi.fn() }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Log actions" }));
    const menu = await screen.findByRole("menu", { name: "Log actions" });
    expect(menu.parentElement).toHaveAttribute("data-align", "end");
  });

  it("supports keyboard selection and skips disabled items", async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    const duplicate = vi.fn();
    render(
      <ActionMenu
        label="Log actions"
        items={[
          { id: "edit", label: "Edit log", onSelect: edit },
          {
            id: "duplicate",
            label: "Duplicate log",
            disabled: true,
            onSelect: duplicate,
          },
        ]}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Log actions" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const editItem = await screen.findByRole("menuitem", { name: "Edit log" });
    expect(screen.getByRole("menuitem", { name: "Duplicate log" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(editItem).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(edit).toHaveBeenCalledOnce();
    expect(duplicate).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });

  it("keeps its floating menu in the trigger owner document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const user = userEvent.setup({ document: frameDocument });
    const { unmount } = render(
      <ActionMenu
        label="Entry actions"
        items={[{ id: "edit", label: "Edit entry", onSelect: vi.fn() }]}
      />,
      { container, baseElement: frameDocument.body },
    );

    await user.click(within(frameDocument.body).getByRole("button", { name: "Entry actions" }));
    expect(await within(frameDocument.body).findByRole("menu")).toBeInTheDocument();
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
    unmount();
    frame.remove();
  });
});
