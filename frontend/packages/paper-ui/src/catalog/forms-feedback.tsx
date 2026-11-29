import {
defineCatalogDocument,
type CatalogDocument,
type ComponentDocumentationSections,
type RequiredComponentSections,
} from "./schema";
import type { ComponentDetails, DocSpec } from "./forms-feedback-spec";
import {
  buttonGroupAndSurfaceCommonMistakes,
  buttonGroupAndSurfaceDetails,
  buttonGroupFixtures,
  buttonGroupSpec,
  surfaceFixtures,
  surfaceSpec,
} from "./button-group-and-surface";
import {
  feedbackCommonMistakes,
  feedbackDetails,
  flashFixtures,
  flashSpec,
  loadingFixtures,
  loadingSpec,
  toastFixtures,
  toastSpec,
} from "./feedback-components";
import {
  autocompleteCommonMistakes,
  autocompleteDetails,
  autocompleteFixtures,
  autocompleteSpec,
  multiAutocompleteFixtures,
  multiAutocompleteSpec,
  tagsInputFixtures,
  tagsInputSpec,
} from "./form-autocomplete";
import {
  choiceGroupCommonMistakes,
  choiceGroupDetails,
  radioGroupFixtures,
  radioGroupSpec,
  radioSelectFixtures,
  radioSelectNativeFixtures,
  radioSelectSpec,
  toggleSelectFixtures,
  toggleSelectSpec,
} from "./form-choice-groups";
import {
  amountWithUnitFixtures,
  amountWithUnitSpec,
  checkboxFixtures,
  checkboxSpec,
  formFieldCommonMistakes,
  formFieldDetails,
  selectFixtures,
  selectSpec,
  textAreaFixtures,
  textAreaSpec,
} from "./form-fields";
import { PACKAGE_VERSION, REVIEW_DATE } from "./guidance-document";


const details: ComponentDetails = {
  ...formFieldDetails,
  ...choiceGroupDetails,
  ...autocompleteDetails,
  ...buttonGroupAndSurfaceDetails,
  ...feedbackDetails,
};

function sections(spec: DocSpec): ComponentDocumentationSections {
  const required: RequiredComponentSections = {
    whenToUse: { heading: "When to use", content: [spec.when] },
    whenNotToUse: { heading: "When not to use", content: [spec.avoid] },
    choosingBetween: { heading: "Choose between", content: [spec.choose] },
    anatomy: { heading: "Anatomy", content: [details[spec.id].anatomy] },
    recommendedExample: { heading: "Recommended example", content: [details[spec.id].example] },
    variants: { heading: "Variants", content: [spec.variants ?? details[spec.id].variants] },
    statesAndAdaptation: { heading: "States and adaptation", content: [spec.states ?? details[spec.id].states] },
    behavior: { heading: "Behavior", content: [spec.behavior] },
    contentGuidance: { heading: "Content guidance", content: [spec.content ?? details[spec.id].content] },
    accessibility: { heading: "Accessibility", content: [spec.accessibility] },
    implementation: { heading: "Implementation", content: [details[spec.id].implementation] },
  };
  return {
    required,
    pageSections: spec.pageSections ?? ["examples", "usage", "variantsAndStates", "behavior", "contentGuidance", "accessibility"],
  };
}

const commonMistakes: Record<string, string> = {
  ...formFieldCommonMistakes,
  ...choiceGroupCommonMistakes,
  ...autocompleteCommonMistakes,
  ...buttonGroupAndSurfaceCommonMistakes,
  ...feedbackCommonMistakes,
};

function document(spec: DocSpec): CatalogDocument {
  return defineCatalogDocument({
    id: spec.id,
    route: spec.route,
    name: spec.name,
    kind: "component",
    category: spec.category,
    aliases: [],
    summary: spec.summary,
    keywords: [spec.name.toLocaleLowerCase(), spec.category, "paper"],
    lifecycle: "Stable",
    reviewDate: REVIEW_DATE,
    sourcePath: spec.sourcePath,
    packageVersion: PACKAGE_VERSION,
    guidance: {
      whenToUse: [spec.when],
      whenNotToUse: [spec.avoid],
      content: [spec.content ?? details[spec.id].content],
      commonMistakes: [commonMistakes[spec.id]],
    },
    accessibility: {
      requirements: [spec.accessibility],
      keyboard: [],
      knownConstraints: [],
    },
    api: {
      react: spec.react,
      props: details[spec.id].props,
      cssClasses: spec.css ?? [],
      publicTypes: spec.types,
      defaults: ["Theme and density inherit from the nearest Paper root."],
      invalidCombinations: [spec.avoid],
    },
    fixtureIds: [spec.fixtureId, ...(spec.id === "component.toggle-select" ? ["toggle-select.modifiers.empty"] : []), ...(spec.id === "component.radio-select" ? ["radio-select.native"] : [])],
    dependencies: { documents: ["component.button"], packages: spec.category === "forms" ? ["paper-ui", "@tanstack/react-form"] : ["paper-ui"] },
    migration: { legacy: [`ui ${spec.name}`], notes: [spec.migration] },
    changelog: [{ date: REVIEW_DATE, note: `Revised ${spec.name} with complete runnable examples, state guidance, and concrete prop contracts.` }],
    behaviorTestIds: [`${spec.id}.semantics`, `${spec.id}.behavior`],
    sections: sections(spec),
  });
}

export const formsFeedbackFixtures = [
  ...toggleSelectFixtures,
  ...textAreaFixtures,
  ...selectFixtures,
  ...checkboxFixtures,
  ...radioSelectFixtures,
  ...radioGroupFixtures,
  ...amountWithUnitFixtures,
  ...autocompleteFixtures,
  ...multiAutocompleteFixtures,
  ...tagsInputFixtures,
  ...radioSelectNativeFixtures,
  ...buttonGroupFixtures,
  ...toastFixtures,
  ...flashFixtures,
  ...loadingFixtures,
  ...surfaceFixtures,
] as const;

const specs: readonly DocSpec[] = [
  toggleSelectSpec,
  textAreaSpec,
  selectSpec,
  checkboxSpec,
  radioSelectSpec,
  radioGroupSpec,
  amountWithUnitSpec,
  autocompleteSpec,
  multiAutocompleteSpec,
  tagsInputSpec,
  buttonGroupSpec,
  flashSpec,
  loadingSpec,
  surfaceSpec,
  toastSpec,
];

export const formsFeedbackDocuments = specs.map(document);
