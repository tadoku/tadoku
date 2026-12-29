import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeConfig } from 'vite'
import config from '../vite.config'
import { env } from './env'

// The fault server's Webv3 servers. Release gate lanes run suites at once in one checkout, and Vite does not lock its
// dependency cache across processes, so each suite run gets its own; later servers in the same run reuse it.
const run = createHash('sha256').update(env.outputDir ?? '').digest('hex').slice(0, 12)

export default mergeConfig(config, { cacheDir: join(tmpdir(), `webv3-vite-${run}`) })
