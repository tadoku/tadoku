import { z } from 'zod'
import { Heading, Text } from '../components/content.tsx'
import { EmailLayout } from '../components/layout.tsx'
import { formatUtc, rfc3339 } from '../time.ts'

// tadoku-api validates new_email as an RFC 5322 address, which z.email() is stricter than.
export const schema = z.strictObject({
  new_email: z.string().min(1),
  changed_at: rfc3339,
})

type Props = z.infer<typeof schema>

export const subject = (_: Props) => 'Your Tadoku email address changed'

export const PreviewProps: Props = { new_email: 'reader@example.com', changed_at: '2026-12-05T06:30:00Z' }

export default function AccountEmailChanged({ new_email, changed_at }: Props) {
  return (
    <EmailLayout preview={`Your Tadoku email address is now ${new_email}.`}>
      <Heading>Your email address changed</Heading>
      <Text>
        Your Tadoku email address changed to <strong>{new_email}</strong> on {formatUtc(changed_at)}.
      </Text>
      <Text>If you did not make this change, recover your account or contact Tadoku support.</Text>
    </EmailLayout>
  )
}

AccountEmailChanged.PreviewProps = PreviewProps
