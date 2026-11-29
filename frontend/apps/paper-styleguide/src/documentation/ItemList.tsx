import { CatalogText } from './CatalogText'

export function ItemList({
  heading,
  headingLevel = 'h3',
  items,
  code = false,
}: {
  heading: string
  headingLevel?: 'h3' | 'h4'
  items: readonly string[]
  code?: boolean
}) {
  if (!items.length) return null

  const Heading = headingLevel
  return (
    <div>
      <Heading className="mb-2.5 mt-0">{heading}</Heading>
      <ul className="my-0 max-w-measure ps-5 [&>li+li]:mt-2">
        {items.map(item => (
          <li key={item}>
            {code ? <code>{item}</code> : <CatalogText text={item} />}
          </li>
        ))}
      </ul>
    </div>
  )
}
