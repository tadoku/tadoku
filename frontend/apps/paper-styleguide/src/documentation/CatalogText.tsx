import { cn, focusRing } from 'paper-ui'

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/u

function TextWithLinks({ text }: { text: string }) {
  const parts = text.split(new RegExp(LINK, 'gu'))
  return (
    <>
      {parts.map((part, index) => {
        if (index % 3 === 0) return part
        if (index % 3 === 2) return null
        return (
          <a
            key={index}
            className={cn(focusRing(), 'text-link')}
            href={parts[index + 1]}
          >
            {part}
          </a>
        )
      })}
    </>
  )
}

/** Renders catalogue prose: text between backticks is code and [label](url) is a link. */
export function CatalogText({ text }: { text: string }) {
  return (
    <>
      {text
        .split('`')
        .map((part, index) =>
          index % 2 ? (
            <code key={index}>{part}</code>
          ) : (
            <TextWithLinks key={index} text={part} />
          ),
        )}
    </>
  )
}
