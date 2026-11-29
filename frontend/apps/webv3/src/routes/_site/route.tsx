import { Outlet, createFileRoute } from '@tanstack/react-router'
import { AppShell } from '../../components/AppShell'

export const Route = createFileRoute('/_site')({
  component: () => <AppShell><Outlet /></AppShell>,
})
