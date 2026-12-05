import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { formsFeedbackFixtures } from "../src/catalog/forms-feedback";
import {
  Button,
  ButtonGroup,
  Flash,
  Loading,
  Surface,
  ToastProvider,
  surfaceClassName,
  type ToastManager,
  useToast,
} from "../src";

describe("form usage examples", () => {
  it.each([
    ["textarea.reading-notes", (user: ReturnType<typeof userEvent.setup>) => user.clear(screen.getByRole("textbox", { name: /Reading notes/u }))],
    ["select.language", (user: ReturnType<typeof userEvent.setup>) => user.selectOptions(screen.getByRole("combobox", { name: /Language/u }), "")],
    ["amount.progress", (user: ReturnType<typeof userEvent.setup>) => user.clear(screen.getByRole("spinbutton", { name: /Progress/u }))],
  ] as const)("shows the required error when %s is cleared and saved", async (id, clear) => {
    const fixture = formsFeedbackFixtures.find((entry) => entry.id === id);
    const user = userEvent.setup();
    render(<>{fixture!.render()}</>);
    await clear(user);
    await user.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.queryByText("Entry saved")).not.toBeInTheDocument();
  });

  it("starts radio-group.format empty, since a native radio group cannot be cleared", async () => {
    const fixture = formsFeedbackFixtures.find((entry) => entry.id === "radio-group.format");
    const user = userEvent.setup();
    render(<>{fixture!.render()}</>);
    await user.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a reading format.");
    expect(screen.queryByText("Entry saved")).not.toBeInTheDocument();
  });

  it("confirms a saved entry", async () => {
    const fixture = formsFeedbackFixtures.find((entry) => entry.id === "textarea.reading-notes");
    const user = userEvent.setup();
    render(<>{fixture!.render()}</>);
    await user.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Entry saved");
  });
});

function ToastTrigger() {
  const toast = useToast();
  return <Button onClick={() => toast.add({ title: "Entry saved", description: "12 pages added." })}>Show notification</Button>;
}

function ToastRunner({ run }: { readonly run: (toast: ToastManager) => void }) {
  const toast = useToast();
  return <Button onClick={() => run(toast)}>Notify</Button>;
}

async function notify(run: (toast: ToastManager) => void) {
  const user = userEvent.setup();
  render(<ToastProvider timeout={0}><ToastRunner run={run} /></ToastProvider>);
  await user.click(screen.getByRole("button", { name: "Notify" }));
}

describe("toast variants", () => {
  it("runs the action once per press and keeps the close button beside it", async () => {
    const undo = vi.fn();
    await notify((toast) => toast.add({ title: "Unpublished.", actionProps: { children: "Undo", onClick: undo } }));
    const action = await screen.findByRole("button", { name: "Undo", hidden: true });
    await userEvent.setup().click(action);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(action.parentElement).toContainElement(screen.getByRole("button", { name: "Dismiss notification", hidden: true }));
  });

  it("marks a failure with the danger rail and urgent priority", async () => {
    await notify((toast) => toast.add({ title: "Could not sync entry", variant: "danger" }));
    const root = await screen.findByRole("alertdialog", { hidden: true });
    expect(root).toHaveTextContent("Could not sync entry");
    expect(root).toHaveClass("paper-toast--danger");
  });

  it("keeps a toast without a variant neutral and polite", async () => {
    await notify((toast) => toast.add({ title: "Entry saved" }));
    const root = await screen.findByRole("dialog", { name: "Entry saved" });
    expect(root.className).not.toMatch(/paper-toast--/u);
  });

  it("lets the caller lower the priority of a danger toast", async () => {
    await notify((toast) => toast.add({ title: "Could not sync entry", variant: "danger", priority: "low" }));
    const root = await screen.findByRole("dialog", { name: "Could not sync entry" });
    expect(root).toHaveClass("paper-toast--danger");
  });

  it("shows a rejected promise as an urgent danger toast", async () => {
    await notify((toast) => {
      toast.promise(Promise.reject(new Error("offline")), { loading: "Syncing", success: "Synced", error: { title: "Could not sync entry" } }).catch(() => {});
    });
    const root = await screen.findByRole("alertdialog", { hidden: true });
    expect(root).toHaveTextContent("Could not sync entry");
    expect(root).toHaveClass("paper-toast--danger");
  });

  it("keeps the variant and icon when an update changes only the text", async () => {
    await notify((toast) => {
      const id = toast.add({ title: "Syncing entry", variant: "warning", icon: <svg data-testid="status-icon" /> });
      toast.update(id, { title: "Still syncing entry" });
    });
    const root = await screen.findByRole("dialog", { name: "Still syncing entry" });
    expect(root).toHaveClass("paper-toast--warning");
    expect(within(root).getByTestId("status-icon")).toBeInTheDocument();
  });

  it("uses the polite dialog role when a failure is updated to success", async () => {
    await notify((toast) => {
      const id = toast.add({ title: "Could not sync entry", variant: "danger" });
      toast.update(id, { title: "Entry synced", variant: "success" });
    });
    const root = await screen.findByRole("dialog", { name: "Entry synced" });
    expect(root).toHaveClass("paper-toast--success");
  });

  it("shows an icon only when the caller passes one", async () => {
    await notify((toast) => {
      toast.add({ title: "Entry saved", variant: "success", icon: <svg data-testid="status-icon" /> });
      toast.add({ title: "Settings saved", variant: "success" });
    });
    const withIcon = await screen.findByRole("dialog", { name: "Entry saved" });
    const withoutIcon = screen.getByRole("dialog", { name: "Settings saved" });
    expect(within(withIcon).getByTestId("status-icon")).toBeInTheDocument();
    expect(withoutIcon.querySelector(".paper-toast__icon")).toBeNull();
  });
});

describe("feedback and action compositions", () => {
  it("uses urgent and polite live-region semantics", () => {
    render(<><Flash title="Saved">Entry updated.</Flash><Flash variant="danger">Could not delete entry.</Flash><Loading label="Loading entries" /></>);
    expect(screen.getAllByRole("status")).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete entry.");
    expect(screen.getByText("Loading entries")).toHaveClass("paper-visually-hidden");
  });

  it("paints its own ink on the surfaces it fills, so a theme scope keeps the text legible", () => {
    render(
      <div data-theme="dark">
        <Flash variant="success" title="Entry saved">12 pages added.</Flash>
        <Surface>Reading summary</Surface>
      </div>,
    );
    expect(screen.getByRole("status")).toHaveClass("bg-paper", "text-ink");
    expect(screen.getByText("Reading summary")).toHaveClass("bg-paper", "text-ink");
  });

  it("preserves links and buttons inside one labelled ButtonGroup", async () => {
    const user = userEvent.setup();
    const selected = vi.fn();
    render(<ButtonGroup label="Log actions" actions={[{ id: "view", label: "View", href: "/logs/1" }, { id: "delete", label: "Delete", variant: "destructive", onSelect: selected }]} />);
    expect(screen.getByRole("group", { name: "Log actions" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute("href", "/logs/1");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(selected).toHaveBeenCalledOnce();
  });

  it("shares surface recipes and renders queued Base UI toasts", async () => {
    const user = userEvent.setup();
    render(<ToastProvider timeout={0}><Surface elevation="floating" accent>Reading summary</Surface><ToastTrigger /></ToastProvider>);
    expect(screen.getByText("Reading summary")).toHaveClass(surfaceClassName({ elevation: "floating", accent: true }));
    await user.click(screen.getByRole("button", { name: "Show notification" }));
    expect(await screen.findByText("Entry saved")).toBeInTheDocument();
    const dismiss = screen.getByRole("button", { name: "Dismiss notification" });
    expect(dismiss.querySelector("svg")).not.toBeNull();
    expect(dismiss).not.toHaveTextContent("×");
  });

  it("keeps its toast viewport in the provider owner document", async () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const frameDocument = frame.contentDocument!;
    const container = frameDocument.createElement("div");
    frameDocument.body.append(container);
    const user = userEvent.setup({ document: frameDocument });
    const { unmount } = render(
      <ToastProvider timeout={0}><ToastTrigger /></ToastProvider>,
      { container, baseElement: frameDocument.body },
    );

    await user.click(within(frameDocument.body).getByRole("button", { name: "Show notification" }));
    expect(await within(frameDocument.body).findByText("Entry saved")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Entry saved");
    unmount();
    frame.remove();
  });
});
