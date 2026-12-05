export {
  CATALOG_CATEGORIES,
  CATALOG_DOCUMENT_KINDS,
  CATALOG_LIFECYCLES,
  CatalogValidationError,
  COMPONENT_PAGE_SECTION_KEYS,
  COMPONENT_CATEGORIES,
  defineCatalogDocument,
  defineCatalogFixture,
  FIXTURE_DENSITIES,
  FIXTURE_THEMES,
  REQUIRED_COMPONENT_SECTION_KEYS,
  REQUIRED_PATTERN_SECTION_KEYS,
} from "./schema";
export type {
  CatalogAccessibility,
  CatalogApiContract,
  CatalogCategory,
  CatalogDependencies,
  CatalogDocument,
  CatalogDocumentationSection,
  CatalogFixture,
  CatalogFixtureViewport,
  CatalogGuidance,
  CatalogGuide,
  CatalogGuideBlock,
  CatalogKind,
  CatalogLifecycle,
  CatalogMigration,
  CatalogRedirect,
  CatalogRegistry,
  CatalogRegistryInput,
  CatalogValidationCode,
  CatalogValidationIssue,
  CatalogValidationResult,
  ComponentCategory,
  ComponentDocumentationSections,
  ComponentPageSectionKey,
  FixtureDensity,
  FixtureTheme,
  RequiredComponentSectionKey,
  RequiredComponentSections,
} from "./schema";
export {
  catalogRegistry,
  createCatalogRegistry,
  foundationDocuments,
  governanceDocuments,
} from "./registry";
export { validateCatalogFixture, validateCatalogRegistry } from "./validation";
export { catalogSectionId, parseCatalogText, type CatalogTextPart } from "./catalog-text";
export {
  navigationDocuments,
  navigationFixtures,
} from "./navigation";
export {
  tableAndHeatmapChartDocuments,
  tableAndHeatmapChartFixtures,
} from "./table-and-heatmap-chart";
export {
  publishedPrimitiveDocuments,
  publishedPrimitiveFixtures,
} from "./published-primitives";
