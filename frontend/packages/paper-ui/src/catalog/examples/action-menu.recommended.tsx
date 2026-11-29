import { ActionMenu, buttonClassName, cluster, stack } from 'paper-ui'
import { UserCircleIcon } from 'paper-ui/icons'
import { useState } from 'react'

export default function ActionMenuFixture() {
  const [result, setResult] = useState('Choose a log action.')
  const items = [
    {
      id: 'edit',
      label: 'Edit log',
      onSelect: () => setResult('Edit log selected'),
    },
    {
      id: 'duplicate',
      label: 'Duplicate log',
      disabled: true,
      onSelect: () => setResult('Duplicate log selected'),
    },
    {
      id: 'delete',
      label: 'Delete log',
      destructive: true,
      onSelect: () =>
        setResult(
          'Delete log selected — request confirmation before deleting data.',
        ),
    },
  ]
  return (
    <div className={stack()}>
      <div className={cluster()}>
        <ActionMenu label="Log actions" items={items} />
      </div>
      <p>
        Use a labelled trigger when the menu needs to explain its scope. In a
        compact row, an ellipsis can use the row title as context.
      </p>
      <div className={cluster()}>
        <span>August Japanese reading log</span>
        <ActionMenu
          label="Actions for August Japanese reading log"
          items={items}
          iconOnly
          triggerVariant="ghost"
        />
      </div>
      <div className={cluster()}>
        <span>Account menu</span>
        <ActionMenu label="Anton account menu" iconOnly triggerIcon={<UserCircleIcon />} triggerVariant="ghost"
          items={[{ id: 'profile', label: 'My profile', onSelect: () => setResult('My profile selected') }]} />
      </div>
      <p>A heading names what the items act on, such as the account behind an icon-only trigger.</p>
      <div className={cluster()}>
        <ActionMenu label="Account menu" heading="Anton" iconOnly triggerIcon={<UserCircleIcon />} triggerVariant="ghost"
          items={[{ id: 'profile', label: 'My profile', onSelect: () => setResult('My profile selected') }]} />
      </div>
      <p>Supply a button when the trigger owns a different appearance. Style its own children, not menu internals.</p>
      <ActionMenu label="Custom account menu" heading="Anton"
        trigger={<button type="button" className={buttonClassName({ variant: 'link', className: 'group/account-trigger w-target min-h-target min-w-target p-0 no-underline' })}>
          <UserCircleIcon className="size-8 text-muted group-hover/account-trigger:text-ink group-data-popup-open/account-trigger:text-ink" aria-hidden="true" />
        </button>}
        items={[{ id: 'profile', label: 'My profile', onSelect: () => setResult('My profile selected') }]} />
      <p role="status">{result}</p>
      <p>Duplication is unavailable for this archived example.</p>
    </div>
  )
}
