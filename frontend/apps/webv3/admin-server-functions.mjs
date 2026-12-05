import { readdirSync, readFileSync } from 'node:fs'
import { URL } from 'node:url'

const declaration = /^(?:export )?const (\w+) = createServerFn\(\{ method: '(GET|POST)' \}\)/gm

/** The server functions a module declares, as [file, variable, method]. */
export function serverFunctionsIn(file, source) {
  const found = [...source.matchAll(declaration)].map(([, variable, method]) => [file, variable, method])
  // Every mention of createServerFn outside a plain named import must be one of the declarations found, so an alias,
  // a namespace call or an indirect reference fails instead of leaving a server function unchecked.
  const plainImports = source.match(/^import \{[^}]*\bcreateServerFn\b(?! as)[^}]*\} from '@tanstack\/react-start'/gm) ?? []
  const mentions = (source.match(/\bcreateServerFn\b/g) ?? []).length - plainImports.length
  if (found.length !== mentions) {
    throw new Error(`${file}: declare each server function as const name = createServerFn({ method: 'GET' })`)
  }
  return found
}

/** Every admin server function in the `admin-*.ts` modules of the `src/lib/` directory URL. */
export function findAdminServerFunctions(directory) {
  return readdirSync(directory)
    .filter(name => /^admin-[\w-]+\.ts$/.test(name))
    .flatMap(name => serverFunctionsIn(`src/lib/${name}`, readFileSync(new URL(name, directory), 'utf8')))
}
