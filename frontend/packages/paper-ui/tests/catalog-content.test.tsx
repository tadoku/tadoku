import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { catalogRegistry } from "../src/catalog";

describe("catalogue examples", () => {
  it.each(catalogRegistry.fixtures.map((fixture) => [fixture.id, fixture] as const))("renders %s", (_, fixture) => {
    expect(renderToString(<>{fixture.render()}</>)).toContain("paper-");
  });
});

describe("Button catalogue reference", () => {
  it("documents every exported Button variant", async () => {
    const { buttonDocument } = await import("../src/catalog/button");
    const { BUTTON_VARIANTS } = await import("../src/components/actions/Button/Button");
    const variantProp = buttonDocument.api.props?.find((prop) => prop.name === "variant");
    const guidance = buttonDocument.sections.required.variants.content.join(" ");

    for (const variant of BUTTON_VARIANTS) {
      expect(variantProp?.type).toContain(`"${variant}"`);
      expect(guidance).toContain(`\`${variant}\``);
    }
  });
});
