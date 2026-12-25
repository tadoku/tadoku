/**
 * The first letters of a name's first two words, or the first two letters of a one-word name. Emoji and punctuation are
 * skipped, and a name without a letter or digit gives its first character. Not `Intl.Segmenter`, which older Firefox lacks.
 */
export function initials(name: string, count = 2) {
  const words = name.split(/\s+/).map(word => word.match(/[\p{L}\p{N}]\p{M}*/gu) ?? []).filter(word => word.length > 0)
  const letters = words.length > 1 ? words.map(word => word[0]) : words[0] ?? [...name.trim()].slice(0, 1)
  return letters.slice(0, count).join('').toUpperCase()
}
