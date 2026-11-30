import {
  CatalogValidationError,
  type CatalogRegistry,
  type CatalogRegistryInput,
} from "./schema";
import { validateCatalogRegistry } from "./validation";
import { buttonDocument, buttonFixtures } from "./button";
import { inputDocument, inputFixtures } from "./input";
import { modalAndActionMenuDocuments, modalAndActionMenuFixtures } from "./modal-and-action-menu";
import {
  formsFeedbackDocuments,
  formsFeedbackFixtures,
} from "./forms-feedback";
import {
  legacyStyleguideRedirects,
  loggingFixtures,
  loggingExperimentDocuments,
  foundationDocuments,
  governanceDocuments,
  loggingPatternDocuments,
} from "./foundations-logging-governance";
import {
  tableAndHeatmapChartDocuments,
  tableAndHeatmapChartFixtures,
} from "./table-and-heatmap-chart";
import {
  navigationDocuments,
  navigationFixtures,
} from "./navigation";
import {
  publishedPrimitiveDocuments,
  publishedPrimitiveFixtures,
} from "./published-primitives";
import {
  pageCompositionDocuments,
  pageCompositionFixtures,
  pageCompositionPatternDocuments,
} from "./page-composition";

export { foundationDocuments, governanceDocuments };

export function createCatalogRegistry(input: CatalogRegistryInput): CatalogRegistry {
  const registry: CatalogRegistry = {
    documents: input.documents,
    fixtures: input.fixtures,
    redirects: input.redirects ?? [],
  };
  const result = validateCatalogRegistry(registry);
  if (!result.valid) throw new CatalogValidationError(result.issues);
  return registry;
}

export const catalogRegistry = createCatalogRegistry({
  documents: [
    ...foundationDocuments,
    buttonDocument,
    inputDocument,
    ...modalAndActionMenuDocuments,
    ...formsFeedbackDocuments,
    ...navigationDocuments,
    ...publishedPrimitiveDocuments,
    ...tableAndHeatmapChartDocuments,
    ...pageCompositionDocuments,
    ...loggingPatternDocuments,
    ...pageCompositionPatternDocuments,
    ...loggingExperimentDocuments,
    ...governanceDocuments,
  ],
  fixtures: [
    ...buttonFixtures,
    ...inputFixtures,
    ...modalAndActionMenuFixtures,
    ...formsFeedbackFixtures,
    ...navigationFixtures,
    ...publishedPrimitiveFixtures,
    ...tableAndHeatmapChartFixtures,
    ...loggingFixtures,
    ...pageCompositionFixtures,
  ],
  redirects: legacyStyleguideRedirects,
});
