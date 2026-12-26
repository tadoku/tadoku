import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Button } from 'paper-ui'
import { continuation, emailProblem, withReturnTo } from '../lib/identity'
import { useAccountForm } from '../lib/account-form'
import type { AccountSearch } from '../lib/search'
import { useIdentity } from '../lib/session'
import { FormProblem, ReturnTo } from './AccountForm'
import { CardPage } from '../patterns/CardPage'
export function Recovery({ search }: { readonly search: AccountSearch }) {
  const navigate = useNavigate()
  const { origin, webUrl } = useIdentity()
  const next = continuation(search.return_to, origin)
  const { form, formProps, fieldId, pending, problem } = useAccountForm({
    operation: 'recover',
    id: 'recover',
    defaultValues: { email: '' },
    nativeError: search.error,
    body: ({ email }) => ({ email, return_to: next ?? webUrl }),
    onSuccess: () => navigate({ to: '/recovery', search: { sent: 1, return_to: next } }),
  })
  const login = withReturnTo('/login', next)

  // oxlint-disable-next-line paper/no-effect -- The query changes without a page load, leaving focus on the body.
  useEffect(() => {
    if (!search.sent) return
    const heading = document.querySelector('main h1')
    if (!(heading instanceof HTMLHeadingElement)) return
    heading.tabIndex = -1
    heading.focus()
    return () => heading.removeAttribute('tabindex')
  }, [search.sent])

  if (search.sent) {
    return (
      <CardPage title="Check your email" footer={<a href={login}>Back to log in</a>}>
        <div className="grid gap-4 *:m-0 *:leading-170" role="status">
          <p>If an account uses that address, we’ve sent it a link to choose a new password. The link works once and expires after an hour.</p>
          <p>Nothing arrived? Check your spam folder, or <a href={withReturnTo('/recovery', next)}>send another link</a>.</p>
        </div>
      </CardPage>
    )
  }

  return (
    <CardPage
      title="Reset your password"
      lead="We’ll email you a link to set a new password."
      footer={<>Remembered it? <a href={login}>Log in</a></>}
    >
      <form.AppForm>
        <form.Form {...formProps} className="grid min-w-0 gap-5">
          <ReturnTo value={next} />
          <form.AppField name="email" validators={{ onChange: ({ value }) => emailProblem(value) }}>
            {field => <field.Input id={fieldId('email')} label="Email" type="email" autoComplete="email" required maxLength={320} />}
          </form.AppField>
          <Button type="submit" fullWidth loading={pending} loadingLabel="Sending">Send recovery link</Button>
          <FormProblem problem={problem} />
        </form.Form>
      </form.AppForm>
    </CardPage>
  )
}
