import { z } from 'zod'
import { Heading, Text } from '../components/content.tsx'
import { EmailLayout } from '../components/layout.tsx'
import { formatUtc } from '../time.ts'

export const schema = z.strictObject({ deleted_at: z.iso.datetime({ offset: true }) })

type Props = z.infer<typeof schema>

export const subject = (_: Props) => 'Your Tadoku account was deleted'

export const PreviewProps: Props = { deleted_at: '2026-12-05T06:30:00Z' }

// The names match services/tadoku-api/domain/deleteduser.
export default function AccountDeleted({ deleted_at }: Props) {
  return (
    <EmailLayout preview="Your Tadoku account and sign-in were removed.">
      <Heading>Your account was deleted</Heading>
      <Text>Your Tadoku account was deleted on {formatUtc(deleted_at)}.</Text>
      <Text>
        Your sign-in, your logs outside finished contests and your registrations in running contests were removed.
        Finished contests keep your scores as "Deleted participant", and contests you organized continue under
        "Deleted organizer".
      </Text>
      <Text>If you did not ask for this, contact Tadoku support.</Text>
    </EmailLayout>
  )
}

AccountDeleted.PreviewProps = PreviewProps
