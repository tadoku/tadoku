export type ServerFunction = readonly [file: string, variable: string, method: 'GET' | 'POST']
export function serverFunctionsIn(file: string, source: string): ServerFunction[]
export function findAdminServerFunctions(directory: URL): ServerFunction[]
