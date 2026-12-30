import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useRef, useState, type Ref } from "react";
import { describe, expect, it, vi } from "vitest";
import { Modal, usePaperForm } from "../src";

function ComposableModal({
  onOpenChange = vi.fn(),
  triggerRef,
}: {
  onOpenChange?: (open: boolean) => void;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      trigger={
        <button
          ref={triggerRef}
          className="application-search-trigger"
          type="button"
        >
          <span>Search Paper</span>
          <kbd>Ctrl K</kbd>
        </button>
      }
      title="Search Paper"
      description="Search the Paper catalogue."
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        setOpen(nextOpen);
      }}
      initialFocus={inputRef}
      footer={{ kind: "none" }}
    >
      <label>
        Search documents
        <input ref={inputRef} type="search" />
      </label>
    </Modal>
  );
}

describe("Modal composition", () => {
  it("composes an application trigger and supports controlled state", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const triggerRef = createRef<HTMLButtonElement>();
    render(
      <ComposableModal
        onOpenChange={onOpenChange}
        triggerRef={triggerRef}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Search Paper/u });
    expect(trigger).toHaveClass("application-search-trigger");
    expect(trigger).not.toHaveClass("paper-button");
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(triggerRef.current).toBe(trigger);

    await user.click(trigger);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole("dialog", { name: "Search Paper" })).toHaveAccessibleDescription(
      "Search the Paper catalogue.",
    );
  });

  it("keeps Base UI focus and dismissal behavior in a footerless composition", async () => {
    const user = userEvent.setup();
    render(<ComposableModal />);

    const trigger = screen.getByRole("button", { name: /Search Paper/u });
    await user.click(trigger);

    await waitFor(() => {
      expect(screen.getByRole("searchbox", { name: "Search documents" })).toHaveFocus();
    });
    expect(document.querySelector(".paper-modal__footer")).toBeNull();
    const closeButton = screen.getByRole("button", { name: "Close" });
    expect(closeButton).toBeInTheDocument();

    await user.tab();
    await waitFor(() => expect(closeButton).toHaveFocus());

    const backdrop = document.querySelector<HTMLElement>(".paper-modal__backdrop");
    expect(backdrop).not.toBeNull();
    await user.click(backdrop!);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

function deferred() {
  let settle!: (result: string | null) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<string | null>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

function ConfirmDeletion({ onConfirm }: { onConfirm: () => Promise<string | null> }) {
  return (
    <Modal
      trigger={<button type="button">Delete post</button>}
      title="Delete post"
      footer={{ kind: "confirm", label: "Delete", pendingLabel: "Deleting…", variant: "destructive", onConfirm }}
    >
      <p>Delete “Spring reading”? This can’t be undone.</p>
    </Modal>
  );
}

describe("Modal confirm footer", () => {
  it("focuses Cancel, confirms once, and holds every dismissal while pending", async () => {
    const user = userEvent.setup();
    const work = deferred();
    const onConfirm = vi.fn(() => work.promise);
    render(<ConfirmDeletion onConfirm={onConfirm} />);

    const trigger = screen.getByRole("button", { name: "Delete post" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Delete post" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Deleting…" }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();

    await user.keyboard("{Escape}");
    await user.click(document.querySelector<HTMLElement>(".paper-modal__backdrop")!);
    expect(dialog).toBeInTheDocument();

    await act(async () => work.settle(null));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it("shows the failure onConfirm returns, allows a retry, and clears it when reopened", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn()
      .mockResolvedValueOnce("The post couldn’t be deleted. Try again.")
      .mockResolvedValueOnce("Still failing.");
    render(<ConfirmDeletion onConfirm={onConfirm} />);

    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The post couldn’t be deleted. Try again.");
    expect(screen.getByRole("dialog", { name: "Delete post" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Still failing."));
    expect(onConfirm).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete post" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a rejected confirm and releases the lock", async () => {
    const user = userEvent.setup();
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const work = deferred();
    render(<ConfirmDeletion onConfirm={() => work.promise} />);

    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(document.querySelector<HTMLElement>(".paper-modal__backdrop")!);
    expect(screen.getByRole("dialog", { name: "Delete post" })).toBeInTheDocument();
    const error = new Error("network down");
    await act(async () => work.fail(error));

    await waitFor(() => expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled());
    expect(reported).toHaveBeenCalledWith(error);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("closes a controlled dialog through onOpenChange after success", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    function Controlled() {
      const [open, setOpen] = useState(true);
      return (
        <Modal
          title="Delete this log?"
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            setOpen(next);
          }}
          footer={{
            kind: "confirm",
            label: "Delete log",
            pendingLabel: "Deleting…",
            cancelLabel: "Keep log",
            onConfirm: async () => null,
          }}
        >
          <p>Deletion cannot be undone.</p>
        </Modal>
      );
    }
    render(<Controlled />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Keep log" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Delete log" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});

describe("Modal initial focus", () => {
  it("opens on the checked radio so Space keeps the current choice", async () => {
    const user = userEvent.setup();
    render(
      <Modal trigger={<button type="button">Format</button>} title="Format" footer={{ kind: "none" }}>
        <label><input type="radio" name="format" />Print</label>
        <label><input type="radio" name="format" defaultChecked />Audio</label>
      </Modal>,
    );
    await user.click(screen.getByRole("button", { name: "Format" }));
    const audio = screen.getByRole("radio", { name: "Audio" });
    await waitFor(() => expect(audio).toHaveFocus());
    await user.keyboard(" ");
    expect(audio).toBeChecked();
  });

  it("focuses the first enabled ToggleSelect option before a later textbox", async () => {
    const user = userEvent.setup();
    function Options() {
      const form = usePaperForm({ defaultValues: { format: [] as string[] } });
      return (
        <Modal trigger={<button type="button">Options</button>} title="Options" footer={{ kind: "none" }}>
          <form.AppForm>
            <form.AppField name="format">
              {field => <field.ToggleSelect label="Format" options={[
                { value: "print", label: "Print", disabled: true },
                { value: "audio", label: "Audio" },
              ]} />}
            </form.AppField>
          </form.AppForm>
          <input aria-label="Notes" />
        </Modal>
      );
    }
    render(<Options />);
    await user.click(screen.getByRole("button", { name: "Options" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Audio" })).toHaveFocus());
  });

  it("focuses the first field a keyboard user can type in", async () => {
    const user = userEvent.setup();
    render(
      <Modal trigger={<button type="button">Rename</button>} title="Rename" footer={{ kind: "none" }}>
        <input aria-label="Previous name" disabled />
        <input aria-label="Form state" type="hidden" />
        <input aria-label="Mirror" tabIndex={-1} />
        <div {...{ inert: "" }}><input aria-label="Inactive" /></div>
        <textarea aria-label="New name" />
        <input aria-label="Reason" />
      </Modal>,
    );

    await user.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "New name" })).toHaveFocus());
  });

  it("focuses a field before a confirm footer's Cancel", async () => {
    const user = userEvent.setup();
    render(
      <Modal
        trigger={<button type="button">Ban</button>}
        title="Ban"
        footer={{ kind: "confirm", label: "Ban user", pendingLabel: "Banning…", onConfirm: async () => null }}
      >
        <select aria-label="Duration"><option>A day</option></select>
      </Modal>,
    );

    await user.click(screen.getByRole("button", { name: "Ban" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Duration" })).toHaveFocus());
  });

  it("keeps the element initialFocus names", async () => {
    const user = userEvent.setup();
    function Explicit() {
      const cancel = useRef<HTMLButtonElement>(null);
      return (
        <Modal
          trigger={<button type="button">Delete account</button>}
          title="Delete account"
          initialFocus={cancel}
          footer={{ kind: "custom", content: <button ref={cancel} type="button">Keep account</button> }}
        >
          <input aria-label="Email" />
        </Modal>
      );
    }
    render(<Explicit />);

    await user.click(screen.getByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Keep account" })).toHaveFocus());
  });
});
