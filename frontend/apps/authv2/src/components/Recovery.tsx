import { useNavigate } from '@tanstack/react-router'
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
