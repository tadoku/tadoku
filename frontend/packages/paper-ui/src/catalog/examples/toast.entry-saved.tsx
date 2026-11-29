import { Button, cluster, stack, ToastProvider, useToast } from 'paper-ui'
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  iconClassName,
  InformationCircleIcon,
  XCircleIcon,
} from 'paper-ui/icons'

function ToastFixture() {
  const toast = useToast()
  return (
    <div className={stack()}>
      <p>
        Notifications remain visible in this preview until dismissed.
        Applications normally use a finite timeout. Icons are optional.
      </p>
      <div className={cluster()}>
        <Button
          variant="outline"
          onClick={() =>
            toast.add({
              title: 'Contest starts tomorrow',
              description: 'Logs from 00:00 UTC count toward August Japanese.',
              variant: 'information',
              icon: <InformationCircleIcon className={iconClassName()} />,
            })
          }
        >
          Contest reminder
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            toast.add({
              title: 'Entry saved',
              description: '48 pages added to August Japanese.',
              variant: 'success',
              icon: <CheckCircleIcon className={iconClassName()} />,
            })
          }
        >
          Entry saved
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            toast.add({
              title: 'Entry saved offline',
              description: 'It will sync when you are back online.',
              variant: 'warning',
              icon: <ExclamationTriangleIcon className={iconClassName()} />,
            })
          }
        >
          Saved offline
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            toast.add({
              title: 'Could not sync entry',
              description:
                'Your local entry is safe. Retry from the reading log.',
              variant: 'danger',
              icon: <XCircleIcon className={iconClassName()} />,
            })
          }
        >
          Sync failed
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            toast.add({
              title: 'Settings saved',
              variant: 'success',
            })
          }
        >
          Settings saved
        </Button>
        <Button
          variant="outline"
          onClick={() => toast.add({ title: 'Link copied' })}
        >
          Link copied
        </Button>
        <Button variant="ghost" onClick={() => toast.close()}>
          Dismiss all
        </Button>
      </div>
    </div>
  )
}

export default function Example() {
  return (
    <ToastProvider timeout={0}>
      <ToastFixture />
    </ToastProvider>
  )
}
