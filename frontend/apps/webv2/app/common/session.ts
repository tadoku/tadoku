import { authzRoleGet, type AuthzUserRole } from 'api-client'
import { atom, useAtom } from 'jotai'
import { toast } from 'react-toastify'
import { Account, logout } from 'ui/identity'
import { useRouter } from 'next/router'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiData, browserApi } from 'ui/api'
import { AppContext } from 'next/app'
import { NextPageContext } from 'next'
import { useCurrentLocation } from '@app/common/hooks'
import { useRoutes } from './routes'

export type Role = AuthzUserRole['role']

export const sessionAtom = atom(undefined as undefined | Account)

export const useSession = () => {
  return useAtom(sessionAtom)
}

export const useSessionOrRedirect = () => {
  const routes = useRoutes()
  const result = useAtom(sessionAtom)
  const currentUrl = useCurrentLocation()
  const router = useRouter()
  const loginUrl = currentUrl ? routes.authLogin(currentUrl) : undefined

  const [session] = result

  useEffect(() => {
    if (!session && router.isReady && loginUrl) {
      router.push(loginUrl)
    }
  }, [session, router, loginUrl])

  return result
}

export const useLogoutHandler = () => {
  const routes = useRoutes()
  const [, setSession] = useSession()
  return async () => {
    try {
      await logout()
      setSession(undefined)
      window.location.assign(routes.authLogin())
    } catch {
      toast.error('Log out failed. Please try again.')
    }
  }
}

export const useUserRole = (): Role | undefined => {
  const [session] = useAtom(sessionAtom)
  const userId = session?.id

  const { data } = useQuery(
    ['authz', 'role', userId],
    async () => (await apiData(authzRoleGet(browserApi()))).role,
    { enabled: !!userId, staleTime: Infinity },
  )

  return data
}

export interface AppContextWithSession extends AppContext {
  ctx: NextPageContextWithSession
}

export interface NextPageContextWithSession extends NextPageContext {
  session: Account | undefined
}
