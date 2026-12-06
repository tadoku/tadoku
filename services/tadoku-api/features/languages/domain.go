package languages

import (
	"strings"
	"unicode/utf8"

	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type Language = domainlanguages.Language

var (
	ErrLanguageAlreadyExists = errx.NewConflictError("language already exists")
	ErrLanguageNotFound      = errx.NewNotFoundError("language not found")
)

type languageParameters struct {
	Code string
	Name string
}

type CreateLanguageParameters = languageParameters
type UpdateLanguageParameters = languageParameters

func (p languageParameters) Validate() error {
	if len(p.Code) < 1 {
		return errx.NewInvalidInputError("code is required")
	}
	if len(p.Code) > 10 {
		return errx.NewInvalidInputError("code must be at most 10 bytes")
	}
	if len(p.Name) < 1 {
		return errx.NewInvalidInputError("name is required")
	}
	if len(p.Name) > 100 {
		return errx.NewInvalidInputError("name must be at most 100 bytes")
	}
	if !storableText(p.Code) {
		return errx.NewInvalidInputError("code must be valid UTF-8 without a NUL character")
	}
	if !storableText(p.Name) {
		return errx.NewInvalidInputError("name must be valid UTF-8 without a NUL character")
	}
	return nil
}

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}
