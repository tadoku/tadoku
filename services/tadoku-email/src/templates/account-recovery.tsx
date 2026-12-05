import { z } from 'zod'
import { Button, Heading, Link, Text } from '../components/content.tsx'
import { EmailLayout } from '../components/layout.tsx'

export const schema = z.strictObject({ recovery_url: z.url({ protocol: /^https$/ }) })

type Props = z.infer<typeof schema>

export const subject = (_: Props) => 'Recover your Tadoku account'

export const PreviewProps: Props = {
  recovery_url:
    'https://account.tadoku.app/api/internal/identity/recovery/preview-token?return_to=https%3A%2F%2Ftadoku.app%2Fsettings%3Ftab%3Dsecurity%26from%3Demail',
}

export default function AccountRecovery({ recovery_url }: Props) {
  return (
    <EmailLayout preview="Use this link within one hour to recover your Tadoku account.">
      <Heading>Recover your Tadoku account</Heading>
      <Text>Someone asked to recover the Tadoku account for this email address. Use this link to recover it:</Text>
      <Button href={recovery_url}>Recover account</Button>
      <Text muted skipInText>
        If the button doesn't work, open <Link href={recovery_url}>{recovery_url}</Link>
      </Text>
      <Text>This link expires in one hour. If you did not request it, you can ignore this email.</Text>
    </EmailLayout>
  )
}

AccountRecovery.PreviewProps = PreviewProps
