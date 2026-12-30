import { queryOptions } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { z } from './zod'

const getAppProfile = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data: id }) => {
    const { readAppProfile } = await import('./app-profile.server')
    return readAppProfile(id)
  })

export const appProfileQuery = (id: string) => queryOptions({
  queryKey: ['app-profile', id],
  queryFn: () => getAppProfile({ data: id }),
})
