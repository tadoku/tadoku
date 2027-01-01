/**
 * Everything the Webv3 E2E suite reads from the environment; lint keeps other suite files from reading it. Run the
 * suite from `frontend/` with the branch's hosts.
 */
export const env = {
  /** `WEBV3_BASE_URL`: the Webv3 server under test, such as `https://<route>.next.tadoku.lab`. */
  webv3: process.env.WEBV3_BASE_URL,
  /** `TADOKU_API_URL`: its Tadoku API, such as `https://<route>.tadoku.lab/api/internal`, to compare pages with. */
  api: process.env.TADOKU_API_URL,
  /** `E2E_READER_EMAIL` and `E2E_READER_PASSWORD`: Dev Reader in the branch tenant; account tests skip without them. */
  reader: { email: process.env.E2E_READER_EMAIL, password: process.env.E2E_READER_PASSWORD },
  /** `E2E_SECOND_EMAIL` and `E2E_SECOND_PASSWORD`: Dev Admin in the branch tenant. */
  admin: { email: process.env.E2E_SECOND_EMAIL, password: process.env.E2E_SECOND_PASSWORD },
  /** A non-admin who can create contests and has contest moderation enabled in this tenant. */
  organizer: { email: process.env.E2E_ORGANIZER_EMAIL, password: process.env.E2E_ORGANIZER_PASSWORD },
  /** `WEBV3_WEB_URL`: the web host pages belong on, when it is not the Webv3 host without `next.`. */
  webUrl: process.env.WEBV3_WEB_URL,
  /** `PLAYWRIGHT_OUTPUT_DIR`: where reports and screenshots go; a temporary directory outside the tree if unset. */
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR,
  /** `CI`: set on CI runners, which refuse a committed `test.only`. */
  ci: Boolean(process.env.CI),
  /** `GATE_SHARD` identifies a Webv3 release gate shard. */
  releaseGate: Boolean(process.env.GATE_SHARD),
}
