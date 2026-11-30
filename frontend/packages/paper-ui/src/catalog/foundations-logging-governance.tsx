import ExperimentLoggingV2Entry from "./examples/experiment.logging-v2-entry";
import ExperimentLoggingV2EntrySource from "./examples/experiment.logging-v2-entry.tsx?raw";
import PatternLoggingSummary from "./examples/pattern.logging-summary";
import PatternLoggingSummarySource from "./examples/pattern.logging-summary.tsx?raw";
import {
defineCatalogDocument,
defineCatalogFixture,
type CatalogGuide,
type CatalogGuideBlock,
type CatalogRedirect,
} from "./schema";
import { governanceDocument, guidanceDocument, PACKAGE_VERSION, REVIEW_DATE } from "./guidance-document";
import { visualFoundationDocuments } from "./visual-foundations";

const VIEWPORTS = [
  { id: "phone", label: "Phone", width: 360, height: 720 },
  { id: "tablet", label: "Tablet", width: 768, height: 800 },
  { id: "desktop", label: "Desktop", width: 1280, height: 800 },
] as const;

const contributingGuide: CatalogGuide = {
  heading: "Make a reviewable change",
  blocks: [
    { kind: "paragraph", text: "Follow these steps before adding an export, token, fixture or route, or changing a lifecycle status." },
    {
      kind: "steps",
      steps: [
        { title: "Check the existing contract.", text: "Read the component page, public export, recipe and tests in `frontend/packages/paper-ui`. Record the concrete user problem and whether an existing component can cover it." },
        { title: "Reproduce the behavior.", text: "For a bug, add a failing interaction or visual regression before fixing it. For a new API, describe defaults, controlled state, keyboard behavior and invalid combinations." },
        { title: "Update the package and catalogue together.", text: "Component sources live in `src/components`, design tokens in `src/tokens`, shared recipes in `src/foundations/recipes.ts`, and document and fixture definitions in `src/catalog`. Export public APIs from `src/index.ts`." },
        { title: "Make the example runnable.", text: "Include imports, provider setup, initial state, callback behavior and all referenced variables. Cover empty, long, error, disabled and loading states when applicable. Keep fixture data deterministic." },
        { title: "Review the rendered result.", text: "Test keyboard entry and exit, focus, light and dark, [comfortable and compact](foundation.spacing-and-density), and narrow layout. Inspect long content and 200% zoom. Check the component in a real composition, not just alone." },
        { title: "Record evidence and consequences.", text: "Update the review date and [changelog](governance.changelog) with behavior and API impact, migration steps and unresolved decisions. Stable promotion requires human review; passing a content-presence test is insufficient." },
      ],
    },
    {
      kind: "code",
      label: "Validation commands (repository root)",
      language: "bash",
      code: "cd frontend\npnpm --filter paper-ui build\npnpm --filter paper-ui typecheck\npnpm --filter paper-ui test\npnpm --filter paper-ui lint\npnpm --filter paper-ui consumer:typecheck\npnpm --filter paper-styleguide typecheck\npnpm --filter paper-styleguide test\npnpm --filter paper-styleguide lint\npnpm --filter paper-styleguide build",
    },
    { kind: "paragraph", text: "After editing package source, rebuild `paper-ui` before reviewing the styleguide: the app consumes the built package. Run `pnpm --filter paper-styleguide dev` from `frontend` to review locally." },
    {
      kind: "table",
      caption: "Lifecycle is a promise",
      columns: ["Status", "Required meaning"],
      rows: [
        ["Experimental", "Design or behavior still needs validation. Identify the open question; do not silently treat it as approved product behavior."],
        ["Stable", "Documented contract and complete examples, behavior evidence and visual review. Compatible changes preserve callers."],
        ["Deprecated", "Name the replacement, migration steps and agreed removal timing. Do not remove a used export without an exit path."],
      ],
    },
    { kind: "paragraph", text: "Keep application routing, fetching, persistence and contest rules in applications." },
  ],
};

const changelogGuide: CatalogGuide = {
  heading: "Change history",
  blocks: [
    { kind: "paragraph", text: "The package version remains `0.1.0`. A documentation review date is not a release or deployment date. These entries describe repository work; verify the deployed commit before relying on a change in a live app." },
    {
      kind: "table",
      caption: "Changes and consumer impact",
      columns: ["When", "Change", "Consumer impact"],
      rows: [
        ["2026-11-30", "Catalogue prose links other pages by document ID, such as `[Modal](component.modal)`, and registry validation rejects links to unknown pages or sections.", "Write catalogue links by document ID, not by route; `parseCatalogText` and `catalogSectionId` describe the syntax."],
        ["2026-11-30", "Removed unused tokens and the `footer-*` colour aliases.", "Replace a removed utility with the semantic role it aliased."],
        ["2026-11-30", "Merged duplicate roles (`raised-hover`), measures (`measure-prose`, `measure-xs`), type sizes (`sm-tight`) and near-identical palette steps; the greyed violets moved to a `dusk` ramp.", "Replace a removed utility with the role or step it merged into."],
        ["2026-11-30", "Spacing steps sit on a 2px grid.", "Replace an off-grid step with the nearest on-grid one and review spacing on screen."],
        ["2026-11-30", "Field edges reach 3:1 on the canvas and disabled buttons use a `disabled` surface.", "Visual change only."],
        ["2026-11-30", "Chip remove buttons and [AppliedFilters](component.applied-filters) chips grow to 32px under a coarse pointer instead of below tablet width.", "Visual change only."],
        ["2026-11-30", "Added the `field-short` and `syntax-*` colours.", "None; adopt them where they apply."],
        ["2026-11-30", "Chart axis labels are HTML at the type scale, and [HeatmapChart](component.heatmap-chart) renders its own scroll region unless `scrolls` is set.", "Target heatmap month labels with `.paper-heatmap__month` instead of SVG `text`, and give a `scrolls` parent `pt-6` for tooltips."],
        ["2026-11-30", "[Flash](component.flash) and [Surface](component.surface) set their own ink, [Button](component.button) keeps its width while loading and compact form text stays 16px.", "Visual change only."],
        ["2026-11-30", "Catalogue schema: removed `CatalogChangelogEntry`, `behaviorTestIds` and unrendered sections; `migration` is required only for Deprecated documents.", "Catalogue documents drop the removed fields."],
        ["2026-11-12", "[FilterMenu](component.filter-menu), [AppliedFilters](component.applied-filters) with removable chips, the [StatGrid](component.stat-grid) sheet variant, [StackedBarChart](component.stacked-bar-chart), [Drawer](component.drawer) `size=\"full\"` and the [Filter bar](pattern.filter-bar) pattern.", "Existing composition remains valid. The control is Experimental, so its API may still change; read its page before adopting it."],
        ["2026-10-13", "Experimental page-composition controls: [PageHeader](component.page-header), [SectionHeading](component.section-heading), [StatusTag](component.status-tag), [EmptyState](component.empty-state), StatGrid and [DescriptionList](component.description-list).", "Existing composition remains valid. The control is Experimental, so its API may still change; read its page before adopting it."],
        ["2026-09-06", "Foundation usage examples, the [spacing scale](foundation.spacing-and-density) and [layout utilities](foundation.layout); corrected [accent rail](foundation.shape-and-borders) perimeter alignment.", "Existing composition remains valid."],
        ["2026-08-09", "Refined action focus, form borders and Flash rails; restored [wordmark](foundation.brand) and heatmap; styleguide controls use Paper.", "Visual changes to existing components."],
        ["2026-08-08", "0.1.0 baseline: canonical catalogue published at paper.tadoku.app, framework-neutral exports, semantic light/dark themes and density controls.", "Private workspace package; React 18.2 and TanStack Form 1.33.2 peers. Built declarations target TypeScript 5.4+ consumers."],
      ],
    },
    { kind: "heading", text: "Before upgrading an application" },
    { kind: "paragraph", text: "Read the affected component’s page, compare the application’s current commit to the intended version, then review its actual screens in both themes and densities." },
    { kind: "paragraph", text: "[Package commit history](https://github.com/tadoku/tadoku/commits/main/frontend/packages/paper-ui) and [styleguide commit history](https://github.com/tadoku/tadoku/commits/main/frontend/apps/paper-styleguide) contain exact changes. Container digests and deployment approvals belong in release records, not inferred from the package version." },
  ],
};

const readingFlowTable: CatalogGuideBlock = {
  kind: "table",
  caption: "Information the reader must see",
  columns: ["Moment", "Required content", "Application responsibility"],
  rows: [
    ["Entry", "Work, language, amount/unit and reading date.", "Validate values and preserve edits after failure."],
    ["Review (when included)", "Repeat the exact amount and work before saving.", "Return to editing without losing values."],
    ["Saved reading", "Confirm whether saving succeeded and where to find the entry.", "Only show success after the persistence request succeeds."],
    ["Contest contribution", "Explicit submitted / not submitted status; eligible contest if known.", "Own eligibility and submission rules. Never infer submission merely from a saved log."],
  ],
};

const readingFlowPreview: CatalogGuideBlock = {
  kind: "paragraph",
  text: "The preview is local and makes no network requests. Links and actions demonstrate navigation or in-page state; they do not save reading. In an application, replace them with routing and mutation handlers, handle pending and failure states, and keep successful entry data visible.",
};

export const foundationDocuments = [
  guidanceDocument({
    id: "foundation.principles", route: "/foundations/principles", name: "Principles", kind: "foundation",
    summary: "The product and design principles that keep Tadoku calm, legible, and recognizably about reading.",
    keywords: ["principles", "bookplate", "calm", "reading"], sourcePath: "src/catalog/foundations-logging-governance.tsx",
    whenToUse: ["Use these principles to resolve component, content, and product-pattern trade-offs."],
    content: ["Paper should feel editorial rather than ornamental: strong hierarchy, quiet structure, and realistic Tadoku language.", "Prefer semantic native behavior, reveal state without relying on color, and introduce complexity only when it helps a reading task."],
    requirements: ["Legibility, keyboard access, and recognizable state outrank decorative novelty."],
    publicContract: ["The decision log and accepted ADRs are the source of truth."],
  }),
  ...visualFoundationDocuments,
] as const;

export const loggingFixtures = [
  defineCatalogFixture({
    id: "pattern.logging-summary", name: "Reading-log summary", description: "A realistic summary with explicit navigation and continuation actions.",
    tags: ["logging", "pattern", "reading"], themes: ["light", "dark"], densities: ["comfortable", "compact"], viewports: VIEWPORTS,
    deterministic: true,
    code: PatternLoggingSummarySource,
    render: () => <PatternLoggingSummary />,
  }),
  defineCatalogFixture({
    id: "experiment.logging-v2-entry", name: "Logging v2 entry", description: "A deterministic experiment separating saved reading from contest submission.",
    tags: ["logging", "experiment", "form"], themes: ["light", "dark"], densities: ["comfortable", "compact"], viewports: VIEWPORTS,
    deterministic: true,
    code: ExperimentLoggingV2EntrySource,
    render: () => <ExperimentLoggingV2Entry />,
  }),
] as const;

export const loggingPatternDocuments = [
  defineCatalogDocument({
    id: "pattern.logging", route: "/patterns/logging", name: "Logging", kind: "pattern", category: "patterns", aliases: [],
    summary: "Composes Paper primitives into reading summaries, entry actions, and transparent contest state.",
    keywords: ["logging", "reading", "contest", "summary"], lifecycle: "Stable", reviewDate: REVIEW_DATE,
    sourcePath: "src/catalog/foundations-logging-governance.tsx", packageVersion: PACKAGE_VERSION,
    guidance: {
      whenToUse: ["Use for product flows that record reading and explain where it contributes."],
      whenNotToUse: ["Do not turn the product flow into a reusable low-level component."],
      content: ["Name the work, amount, language, privacy, and contest state in plain Tadoku language.", "Compose the summary from Paper controls. Keep log data, routes, and save or submission actions in the consuming screen; this example documents a pattern, not an exported component."],
      commonMistakes: ["Hiding whether an entry is merely saved or also submitted to a contest.", "Treating the catalogue fixture's local state as application behavior."],
    },
    accessibility: {
      requirements: ["Keep summaries in document order and expose every action as a named link or button."],
      keyboard: ["All actions follow native link and button operation."], knownConstraints: [],
    },
    api: { react: ["Surface", "ButtonGroup", "Flash"], cssClasses: [], publicTypes: [], defaults: ["Applications own routing, data, and mutation state."], invalidCombinations: ["Patterns must not import application routers into paper-ui.", "The catalogue example is not a shared logging component."] },
    fixtureIds: ["pattern.logging-summary"], dependencies: { documents: ["component.surface", "component.button-group"], packages: ["paper-ui"] },
    guide: {
      heading: "Compose the reading flow",
      blocks: [
        readingFlowTable,
        readingFlowPreview,
        { kind: "heading", text: "Summary hierarchy" },
        { kind: "paragraph", text: "Lead with the work and reading amount, then language and date and explicit contribution status. Keep notes privacy separate from contest visibility. Use a real link for “View log” and a button for an in-place action." },
      ],
    },
  }),
] as const;

export const loggingExperimentDocuments = [
  defineCatalogDocument({
    id: "experiment.logging-v2", route: "/experiments/logging-v2", name: "Logging v2", kind: "experiment", category: "experiments", aliases: [],
    summary: "Explores a clearer split between saving reading, reviewing details, and submitting to contests.",
    keywords: ["logging", "experiment", "contest", "form"], lifecycle: "Experimental", reviewDate: REVIEW_DATE,
    sourcePath: "src/catalog/foundations-logging-governance.tsx", packageVersion: PACKAGE_VERSION,
    guidance: {
      whenToUse: ["Use only for evaluating the proposed logging flow."],
      whenNotToUse: ["Do not treat this experiment as a Stable product or component contract."],
      content: ["Keep saved, reviewed, and submitted states explicit in labels and confirmation copy."],
      commonMistakes: ["Promoting experimental layout or copy into applications without product review."],
    },
    accessibility: { requirements: ["Retain visible labels, error relationships, and explicit confirmation state."], keyboard: ["Use native form control and button behavior."], knownConstraints: ["Product validation is not complete."] },
    api: { react: ["Flash", "Button"], cssClasses: ["paper-field", "paper-input"], publicTypes: [], defaults: ["The application owns TanStack Form and submission state."], invalidCombinations: ["Do not expose the experiment as a paper-ui component."] },
    fixtureIds: ["experiment.logging-v2-entry"], dependencies: { documents: ["pattern.logging"], packages: ["paper-ui", "@tanstack/react-form"] },
    guide: {
      heading: "Compose the reading flow",
      blocks: [
        readingFlowTable,
        readingFlowPreview,
        { kind: "heading", text: "Still a product decision" },
        { kind: "paragraph", text: "Whether review is mandatory, whether saving and contest submission are separate steps, and which contests are eligible need product validation. This prototype deliberately stops at review. Its confirmation is not proof of persistence or contest submission." },
      ],
    },
  }),
] as const;

export const governanceDocuments = [
  governanceDocument({
    id: "governance.contributing", route: "/contributing", name: "Contributing",
    summary: "How Paper changes are proposed, implemented, tested, documented, reviewed, and promoted.",
    keywords: ["contributing", "lifecycle", "review", "deprecation"], sourcePath: "src/catalog/foundations-logging-governance.tsx",
    guide: contributingGuide,
  }),
  governanceDocument({
    id: "governance.changelog", route: "/changelog", name: "Changelog",
    summary: "Meaningful package, component, documentation, deployment, and migration changes.",
    keywords: ["changelog", "release", "version", "migration"], sourcePath: "src/catalog/foundations-logging-governance.tsx",
    guide: changelogGuide,
  }),
] as const;

/** Exact legacy paths; the root route is already canonical and needs no redirect. */
export const legacyStyleguideRedirects = [
  { from: "/color", to: "/foundations/color" },
  { from: "/typography", to: "/foundations/typography" },
  { from: "/branding", to: "/foundations/brand" },
  { from: "/templates", to: "/foundations/layout" },
  { from: "/forms", to: "/components/forms/input" },
  { from: "/buttons", to: "/components/actions/button" },
  { from: "/navigation", to: "/components/navigation/navbar" },
  { from: "/toasts", to: "/components/feedback/toast" },
  { from: "/flash", to: "/components/feedback/flash" },
  { from: "/charts", to: "/components/data-display/heatmap-chart" },
  { from: "/modals", to: "/components/overlays/modal" },
  { from: "/tables", to: "/components/data-display/table" },
  { from: "/breadcrumb", to: "/components/navigation/breadcrumb" },
  { from: "/action-menu", to: "/components/actions/action-menu" },
  { from: "/pagination", to: "/components/navigation/pagination" },
  { from: "/logging", to: "/patterns/logging" },
  { from: "/logging-v2", to: "/experiments/logging-v2" },
] as const satisfies readonly CatalogRedirect[];
