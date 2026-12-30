/** Match Go's strings.TrimSpace without rescanning interior whitespace. */
export function trimSpace(text: string) {
  const space = /\p{White_Space}/u
  let start = 0
  let end = text.length
  while (start < end && space.test(text.charAt(start))) start++
  while (end > start && space.test(text.charAt(end - 1))) end--
  return text.slice(start, end)
}
