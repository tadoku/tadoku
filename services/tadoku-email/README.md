# tadoku-email

Renders Tadoku's transactional emails. `POST /render` takes a template name and
its data and returns the subject, the HTML and a plain-text part generated from
the HTML. The contract is `services/tadoku-email/spec/openapi.yaml`; the
[toolchain docs](../../docs/docs/develop/toolchain.md#typescript-services)
describe how TypeScript services build.

## Layout

| Path | Contains |
| --- | --- |
| `src/brand.ts` | Colours, spacing, type sizes and fonts, copied from Paper's light theme |
| `src/components/` | The branded layout and content components every template uses |
| `src/templates/` | One file per template |
| `src/registry.ts` | Maps each spec `TemplateName` to its template |
| `src/gen/openapi.ts` | Types generated from the spec; never edit it by hand |
| `snapshots/` | The rendered HTML and text of every template's `PreviewProps` |
| `logo/render.sh` | Renders the header logo PNG that Webv2 and Webv3 serve at `/email/logo.png` |

## Add a template

1. Add the name and its data keys to `TemplateName` in `spec/openapi.yaml`, then
   run `bazel run //services/tadoku-email:openapi_types` and
   `./scripts/generate-openapi.sh` for the tadoku-api client.
2. Add `src/templates/<name>.tsx`. It exports a zod `schema` for the data,
   `subject(props)`, `PreviewProps` and the component as its default export,
   with `Component.PreviewProps = PreviewProps` for the preview. Build it from
   `src/components/`, not from raw `react-email` components, and put
   `data-skip-in-text` on anything that should stay out of the text part.
3. Add it to `registry` in `src/registry.ts`, and to `expected` in
   `src/render.e2e.test.ts` with the values its HTML and text must contain.
4. Write its snapshots, as below, and review them.

## Preview

```sh
pnpm install                                  # from the repository root
cd services/tadoku-email && pnpm dev          # http://localhost:3000, reloads on save
```

`pnpm dev` runs react-email's preview server over `src/templates/` with each
template's `PreviewProps`. Agents on a T3 Code host share it with the
`t3-preview` skill. The preview's Spam tab sends the rendered email to
react.email's spam checker, so preview only with `PreviewProps`, never with
real recipients' data.

## Test and update snapshots

`bazel test //services/tadoku-email/...` typechecks the package, checks that
`src/gen/openapi.ts` matches the spec, and runs the unit tests and the render
E2E. The E2E starts the built binary, renders every `TemplateName` in the spec
and compares the HTML and text with `snapshots/`. Tests never rewrite
snapshots. After an intentional change, rewrite them with this command from
the repository root, then review the diff:

```sh
bazel test //services/tadoku-email:vitest \
  --test_env=TADOKU_EMAIL_SNAPSHOT_ROOT="$PWD/services/tadoku-email/snapshots" \
  --sandbox_writable_path="$PWD/services/tadoku-email/snapshots" \
  --cache_test_results=no
```

## Logo

Gmail and Outlook do not render SVG or `data:` images, so the email logo is a PNG
served at `https://tadoku.app/email/logo.png`. It is Webv3's header lockup, paper-ui's
`cut-meter.svg` and `wordmark-accent.svg`, at 2x on a white tile that keeps it
readable when a dark-mode client darkens the email but not its images. Both
Webv2 and Webv3 serve the same file from `public/email/logo.png`, so the URL
keeps working when Webv3 takes over `tadoku.app`; Webv3's E2E checks that it
does. After a brand asset changes, regenerate it from the repository root with
a pinned resvg release, then release Webv2 and Webv3:

```sh
services/tadoku-email/logo/render.sh
```

Sent emails keep loading this URL, so never delete or move the file.

## Brand values

`src/brand.ts` copies its values from
`frontend/packages/paper-ui/src/tokens/palette.ts` and `theme.ts`, converted to
pixels, and names the Paper token next to each one. When a Paper token
changes, update the copy here and the snapshots. Fonts are system stacks,
because email clients cannot load Paper's web fonts.
