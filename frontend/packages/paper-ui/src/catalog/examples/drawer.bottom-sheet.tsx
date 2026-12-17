import { Button, DescriptionList, Drawer, Surface, listRows } from 'paper-ui'
import { ChevronRightIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'

const books = [
  { id: 'kiki', title: 'Kiki’s Delivery Service', read: '4 days ago', pages: '212', language: 'Japanese' },
  { id: 'momo', title: 'Momo', read: 'Yesterday', pages: '96', language: 'German' },
]

export default function BottomSheetExample() {
  const [open, setOpen] = useState<string | null>(null)
  const book = books.find(each => each.id === open)
  const rows = listRows()

  return (
    <Surface elevation="floating">
      <ul className={rows.root()}>
        {books.map(each => (
          <li key={each.id} className={rows.item()}>
            {/* The row stays a link, so it still leads somewhere without JavaScript. */}
            <a href={`#${each.id}`} onClick={event => { event.preventDefault(); event.currentTarget.focus(); setOpen(each.id) }} className="flex items-center gap-3 text-ink no-underline">
              <span className="min-w-0 flex-auto font-semibold">{each.title}</span>
              <span className="sr-only">, </span>
              <span className="whitespace-nowrap text-metadata text-muted">{each.read}</span>
              <ChevronRightIcon className={iconClassName('compact')} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
      <Drawer
        placement="bottom"
        open={Boolean(book)}
        onOpenChange={next => { if (!next) setOpen(null) }}
        title={book?.title}
        footer={<Button variant="destructive" className="w-full" onClick={() => setOpen(null)}>Remove from shelf</Button>}
      >
        {book ? <DescriptionList layout="inline" items={[{ label: 'Language', value: book.language }, { label: 'Pages', value: book.pages }, { label: 'Last read', value: book.read }]} /> : null}
      </Drawer>
    </Surface>
  )
}
