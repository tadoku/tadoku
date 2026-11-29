/** Renders catalogue prose, where text between backticks is code. */
export function CatalogText({ text }: { text: string }) {
  return (
    <>
      {text
        .split('`')
        .map((part, index) =>
          index % 2 ? <code key={index}>{part}</code> : part,
        )}
    </>
  )
}
