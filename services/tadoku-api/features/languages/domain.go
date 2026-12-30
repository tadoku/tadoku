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
		return errx.NewInvalidInputError("The code can be at most 10 bytes.").WithCode("invalid_code", 0)
	}
	if strings.ContainsAny(p.Code, `/\`) {
		return errx.NewInvalidInputError("The code can’t contain a slash or backslash.").WithCode("invalid_code", 0)
	}
	if len(p.Name) < 1 {
		return errx.NewInvalidInputError("name is required")
	}
	if utf8.RuneCountInString(p.Name) > 100 {
		return errx.NewInvalidInputError("The display name can be at most 100 characters.").WithCode("invalid_name", 0)
	}
	return nil
}
