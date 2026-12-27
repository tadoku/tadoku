import { serverFunctionId } from '../server-function-id.mjs'

export function serverFunctionIds(file: string, variable: string) {
  const source = { file: `/${file}?tss-serverfn-split`, export: `${variable}_createServerFn_handler` }
  return [serverFunctionId(file, variable), Buffer.from(JSON.stringify(source)).toString('base64url')]
}
