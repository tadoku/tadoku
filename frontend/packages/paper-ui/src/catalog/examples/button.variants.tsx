import type { ReactNode } from 'react'
import { Button, buttonClassName, Table, type TableColumn } from 'paper-ui'

interface VariantRow {
  readonly id: string
  readonly control: ReactNode
  readonly use: string
}

const variantRows: readonly VariantRow[] = [
  { id: 'primary', control: <Button>Save log</Button>, use: 'The main action in a task' },
  { id: 'outline', control: <Button variant="outline">Cancel</Button>, use: 'A visible alternative' },
  { id: 'ghost', control: <Button variant="ghost">More options</Button>, use: 'A compact secondary action' },
  { id: 'link', control: <Button variant="link">Clear filters</Button>, use: 'An action that sits inline with text' },
  { id: 'destructive', control: <Button variant="destructive">Delete log</Button>, use: 'Confirms a destructive operation' },
  { id: 'destructive-ghost', control: <Button variant="destructive-ghost">Delete…</Button>, use: 'Opens a confirmation from a toolbar' },
  {
    id: 'anchor',
    control: <a className={buttonClassName({ variant: 'outline' })} href="#logs">View logs</a>,
    use: 'A link that navigates, styled as a button',
  },
]

const variantColumns: readonly TableColumn<VariantRow>[] = [
  { id: 'control', header: 'Variant', cellClassName: 'align-middle whitespace-nowrap', cell: row => row.control },
  { id: 'use', header: 'Use it for', cellClassName: 'align-middle', cell: row => row.use },
]

export default function Example() {
  return (
    <Table
      caption="Button variants and their jobs"
      captionVisibility="screen-reader"
      rows={variantRows}
      columns={variantColumns}
      getRowKey={row => row.id}
      minWidth="20rem"
    />
  )
}
