package names

import (
	"strings"
	"unicode"
)

// Visible reports whether name shows at least one character. U+2800 is a blank Braille symbol.
func Visible(name string) bool {
	return strings.ContainsFunc(name, func(r rune) bool {
		return unicode.In(r, unicode.L, unicode.N, unicode.P, unicode.S) &&
			!unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r) && r != '\u2800'
	})
}
