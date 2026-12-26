const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined

function firstCharacter(text: string) {
  if (graphemes) return graphemes.segment(text).containing(0)?.segment ?? ''
  // Older Firefox lacks Segmenter. Keep flag pairs, modifiers and joined emoji together.
  return text.match(/^\p{Regional_Indicator}{2}|^.(?:\p{Grapheme_Extend}|\p{Emoji_Modifier}|\u200D.)*/u)?.[0] ?? ''
}

/**
 * The first letters of a name's first two words, or the first two letters of a one-word name. Emoji and punctuation are
 * skipped, and a name without a letter or digit gives its first character.
 */
export function initials(name: string, count = 2) {
  const text = name.trim().normalize('NFC')
  const words = text.split(/\s+/).map(word => word.match(/[\p{L}\p{N}]\p{M}*/gu) ?? []).filter(word => word.length > 0)
  const letters = words.length > 1 ? words.map(word => word[0]) : words[0] ?? [firstCharacter(text)]
  return letters.slice(0, count).join('').toUpperCase()
}
