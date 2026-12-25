import InputError from "./examples/input.error";
import InputErrorSource from "./examples/input.error.tsx?raw";
import InputRecommended from "./examples/input.recommended";
import InputRecommendedSource from "./examples/input.recommended.tsx?raw";
import InputStates from "./examples/input.states";
import InputStatesSource from "./examples/input.states.tsx?raw";
import { defineCatalogDocument, defineCatalogFixture } from "./schema";
import { PACKAGE_VERSION, REVIEW_DATE } from "./guidance-document";

export const inputFixtures = [
  defineCatalogFixture({
  "id": "input.recommended",
  "name": "Reading-log title",
  "description": "Label, hint, required rule, value, and submission in one field.",
  "tags": [
    "input",
    "form",
    "required",
    "hint"
  ],
  "themes": [
    "light",
    "dark"
  ],
  "densities": [
    "comfortable",
    "compact"
  ],
  "viewports": [
    {
      "id": "phone",
      "label": "Phone",
      "width": 360,
      "height": 720
    },
    {
      "id": "tablet",
      "label": "Tablet",
      "width": 768,
      "height": 800
    },
    {
      "id": "desktop",
      "label": "Desktop",
      "width": 1280,
      "height": 800
    }
  ],
  "deterministic": true,
    code: InputRecommendedSource, render: () => <InputRecommended />
  }),
  defineCatalogFixture({
  "id": "input.states",
  "name": "Read-only and disabled",
  "description": "Two non-editable states with distinct native semantics.",
  "tags": [
    "input",
    "readonly",
    "disabled"
  ],
  "themes": [
    "light",
    "dark"
  ],
  "densities": [
    "comfortable",
    "compact"
  ],
  "viewports": [
    {
      "id": "phone",
      "label": "Phone",
      "width": 360,
      "height": 720
    },
    {
      "id": "tablet",
      "label": "Tablet",
      "width": 768,
      "height": 800
    },
    {
      "id": "desktop",
      "label": "Desktop",
      "width": 1280,
      "height": 800
    }
  ],
  "deterministic": true,
    code: InputStatesSource, render: () => <InputStates />
  }),
  defineCatalogFixture({
  "id": "input.error",
  "name": "Validation error",
  "description": "Hint and error remain associated with the invalid input.",
  "tags": [
    "input",
    "error",
    "accessibility"
  ],
  "themes": [
    "light",
    "dark"
  ],
  "densities": [
    "comfortable",
    "compact"
  ],
  "viewports": [
    {
      "id": "phone",
      "label": "Phone",
      "width": 360,
      "height": 720
    },
    {
      "id": "tablet",
      "label": "Tablet",
      "width": 768,
      "height": 800
    },
    {
      "id": "desktop",
      "label": "Desktop",
      "width": 1280,
      "height": 800
    }
  ],
  "deterministic": true,
    code: InputErrorSource, render: () => <InputError />
  }),
] as const;

export const inputDocument = defineCatalogDocument({
  "id": "component.input",
  "route": "/components/forms/input",
  "name": "Input",
  "category": "forms",
  "summary": "Collects one line of text with complete field anatomy and form state.",
  "keywords": [
    "input",
    "field",
    "form",
    "error",
    "hint"
  ],
  "sourcePath": "src/components/forms/Input/Input.tsx",
  "fixtureIds": [
    "input.recommended",
    "input.states",
    "input.error"
  ],
  "guidance": {
    "whenToUse": [
      "Collect a short, free-form value in a TanStack Form."
    ],
    "whenNotToUse": [
      "Use a choice control when the set of valid values is known."
    ],
    "content": [
      "Use a visible noun label and a hint only when it adds constraints or context.",
      "Fields fill their parent column. Set a readable width on the form, such as w-full max-w-2xl, then group related fields with grid gap-4 sm:grid-cols-2. A full-width field and a two-field row share the same outside edges."
    ],
    "commonMistakes": [
      "Do not use placeholder text as the only label."
    ]
  },
  "accessibility": {
    "requirements": [
      "Associate label, hint, and error IDs with the native input."
    ],
    "keyboard": [
      "The native input follows platform text-editing behavior.",
      "A number pasted with surrounding whitespace into a `type=\"number\"` Input is entered trimmed.",
      "With `suggestions`, Arrow keys highlight, Enter picks the highlighted one and otherwise submits, and Escape closes the list and keeps the text."
    ],
    "knownConstraints": [
      "Input requires a @tanstack/react-form form.AppForm."
    ]
  },
  "api": {
    "react": [
      "Input"
    ],
    "props": [
      {
        "name": "name (AppField)",
        "type": "string",
        "description": "TanStack Form field path.",
        "required": true
      },
      {
        "name": "label",
        "type": "string",
        "description": "Persistent visible label.",
        "required": true
      },
      {
        "name": "hint",
        "type": "string",
        "description": "Format, constraint or consequence; associated with the input."
      },
      {
        "name": "validators (AppField)",
        "type": "FieldValidators",
        "description": "Validation messages and constraints supplied to TanStack Form."
      },
      {
        "name": "required",
        "type": "boolean",
        "description": "Sets the native required attribute and label marker; add the corresponding required validator.",
        "defaultValue": "false"
      },
      {
        "name": "type / inputMode",
        "type": "native input attributes",
        "description": "Use type for input semantics and `inputMode` for the platform keyboard.",
        "defaultValue": "text"
      },
      {
        "name": "readOnly",
        "type": "boolean",
        "description": "Allows focus and copying while preventing edits.",
        "defaultValue": "false"
      },
      {
        "name": "disabled",
        "type": "boolean",
        "description": "Makes the field unavailable.",
        "defaultValue": "false"
      },
      {
        "name": "action",
        "type": "InputAction",
        "description": "An icon button inside the field's end that acts on the value, such as making it from another field. Its label is the accessible name and tooltip."
      },
      {
        "name": "icon",
        "type": "ReactNode",
        "description": "A decorative icon inside the field's start, such as a magnifier on a search field. It is hidden from assistive technology."
      },
      {
        "name": "suggestions",
        "type": "readonly string[]",
        "description": "Values to pick instead of typing, such as recent ones, best first. Up to five that contain the text show in a list that opens on a click, on Arrow Down or while typing. Any other text stays valid."
      },
      {
        "name": "labelVisibility",
        "type": "\"visible\" | \"screen-reader\"",
        "description": "Hides the label visually while it still names the field. Use `screen-reader` only when a placeholder or the surrounding context says the same, as in a search field whose placeholder repeats its label.",
        "defaultValue": "\"visible\""
      },
      {
        "name": "id / ref",
        "type": "string / Ref<HTMLInputElement>",
        "description": "Optional explicit ID or imperative focus target."
      }
    ],
    "cssClasses": [
      "paper-field",
      "paper-input"
    ],
    "publicTypes": [
      "InputProps",
      "InputAction"
    ],
    "defaults": [
      "Native text input behavior",
      "Errors come from @tanstack/react-form state"
    ],
    "invalidCombinations": [
      "Do not render Input outside form.AppForm."
    ]
  },
  "sections": {
    "required": {
      "whenToUse": {
        "heading": "When to use",
        "content": [
          "Use Input for a short free-form value that fits on one line, such as a reading-log title, page count, email address, or password. Set the appropriate native type or `inputMode` so platform keyboards and validation can help."
        ]
      },
      "whenNotToUse": {
        "heading": "When not to use",
        "content": [
          "Use [TextArea](component.textarea) for prose and [Select](component.select), radio controls, or [Autocomplete](component.autocomplete) when valid choices are known. Do not use placeholder text as the label: it disappears after entry and does not provide a persistent field name."
        ]
      },
      "choosingBetween": {
        "heading": "Choose between",
        "content": [
          "A read-only value remains focusable and selectable. A disabled control prevents editing but retains its TanStack Form value. Use `readOnly` when users may need to inspect or copy the value; the submission handler decides which values belong in the operation."
        ]
      },
      "anatomy": {
        "heading": "Anatomy",
        "content": [
          "The field contains a persistent label, native input, optional hint, and validation message. Hints sit below controls so fields with and without hints align in a row."
        ]
      },
      "recommendedExample": {
        "heading": "Recommended example",
        "content": [
          "Edit the full-width log title and the paired Pages read and Date fields, then save to see their submitted values. The row shares the title field’s outside edges, and both controls align even though only Date has a hint. Clear the title and save again to test error and focus behavior."
        ]
      },
      "variants": {
        "heading": "Variants",
        "content": [
          "Text, email, password, numeric-input-mode, and other native types share the field anatomy."
        ]
      },
      "statesAndAdaptation": {
        "heading": "States and adaptation",
        "content": [
          "`required` adds the native required state and a visible marker. An invalid field sets `aria-invalid` and connects its alert message alongside any hint. Read-only remains operable for selection; disabled is visually muted and cannot be edited, but its form value remains available on submission."
        ]
      },
      "behavior": {
        "heading": "Behavior",
        "content": [
          "Value, blur and validation state come from the enclosing form.AppField."
        ]
      },
      "contentGuidance": {
        "heading": "Content guidance",
        "content": [
          "Use a persistent noun phrase for the label. Add a hint only for a format, constraint, or consequence the label cannot carry. An error should explain how to fix the value—Enter the number of pages read is more useful than Invalid input.",
          "Fields fill their parent column. Set a readable width on the form, such as w-full max-w-2xl, then group related fields with grid gap-4 sm:grid-cols-2. A full-width field and a two-field row share the same outside edges."
        ]
      },
      "accessibility": {
        "heading": "Accessibility",
        "content": [
          "`htmlFor`, `aria-describedby`, `aria-invalid`, and `role=alert` connect the field anatomy without relying on color."
        ]
      },
      "implementation": {
        "heading": "Implementation",
        "content": [
          "Create form with `usePaperForm()`, wrap form.Form in form.AppForm, and bind each named form.AppField to field.Input."
        ]
      },
      "relatedPatterns": {
        "heading": "Related patterns",
        "content": [
          "[Button](component.button) submits the surrounding form; future choice controls reuse the same field anatomy."
        ]
      },
    },
    "pageSections": [
      "examples",
      "usage",
      "variantsAndStates",
      "behavior",
      "contentGuidance",
      "accessibility"
    ]
  },
  "kind": "component",
  "aliases": [],
  "lifecycle": "Stable",
  "reviewDate": REVIEW_DATE,
  "packageVersion": PACKAGE_VERSION,
  "dependencies": {
    "documents": [],
    "packages": [
      "paper-ui"
    ]
  }
});
