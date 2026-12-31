/** The key prefix of every admin read, which each admin module extends with its own. */
export const adminKeys = { all: ['admin'] }

export const userContestsKey = [...adminKeys.all, 'user-contests']
export const userLogsKey = (id: string) => [...adminKeys.all, 'user-logs', id]
