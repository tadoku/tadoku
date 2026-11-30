import { Button, Modal } from 'paper-ui'
import { useState } from 'react'

export default function DeleteLogFixture() {
  const [deleted, setDeleted] = useState(false)
  return (
    <>
      <Modal
        trigger={<Button variant="destructive">Review deletion</Button>}
        title="Delete this reading log?"
        description="This cannot be undone."
        footer={{
          kind: 'confirm',
          label: 'Delete log',
          pendingLabel: 'Deleting…',
          variant: 'destructive',
          cancelLabel: 'Keep log',
          onConfirm: async () => {
            setDeleted(true)
            return null
          },
        }}
      >
        <p>August Japanese reading · 1,240 pages</p>
      </Modal>
      <p role="status">{deleted ? 'Reading log deleted.' : null}</p>
    </>
  )
}
