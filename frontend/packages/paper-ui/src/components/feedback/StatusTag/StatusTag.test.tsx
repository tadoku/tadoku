import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusTag } from "./StatusTag";

describe("StatusTag", () => {
  it("labels static state without becoming a live region", () => {
    render(<StatusTag tone="success">Live now</StatusTag>);

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("requires visible text so status never relies on colour alone", () => {
    // @ts-expect-error A status tag must contain its visible status text.
    const colourOnly = <StatusTag tone="success" />;

    expect(colourOnly).toBeTruthy();
  });
});
