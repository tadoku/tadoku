package languages_test

import (
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestRequireExistingLanguagesRejectsNonStorableCodes(t *testing.T) {
	t.Parallel()

	service := languages.NewService(nil)
	const want = "language_code must be valid UTF-8 without a NUL character"
	for _, test := range []struct {
		name  string
		codes []string
	}{
		{name: "NUL", codes: []string{"en\x00"}},
		{name: "invalid UTF-8", codes: []string{"en\xff"}},
		{name: "NUL among valid", codes: []string{"eng", "en\x00"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := service.RequireExistingLanguages(t.Context(), test.codes)
			if errx.KindOf(err) != errx.InvalidInput || err == nil || err.Error() != want {
				t.Errorf("error = %v (%v), want invalid input %q", err, errx.KindOf(err), want)
			}
		})
	}
}

func TestLanguageParametersValidateByteLengths(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		name      string
		code      string
		langName  string
		wantError bool
	}{
		{name: "minimum", code: "x", langName: "x"},
		{name: "maximum", code: strings.Repeat("x", 10), langName: strings.Repeat("x", 100)},
		{name: "whitespace retained", code: " x ", langName: " x "},
		{name: "empty code", langName: "x", wantError: true},
		{name: "empty name", code: "x", wantError: true},
		{name: "long code", code: strings.Repeat("x", 11), langName: "x", wantError: true},
		{name: "long name", code: "x", langName: strings.Repeat("x", 101), wantError: true},
		{name: "unicode code bytes", code: "日本語語", langName: "x", wantError: true},
		{name: "unicode name bytes", code: "x", langName: strings.Repeat("語", 34), wantError: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			createErr := languages.CreateLanguageParameters{Code: test.code, Name: test.langName}.Validate()
			if got := errx.KindOf(createErr) == errx.InvalidInput; got != test.wantError {
				t.Errorf("CreateLanguageParameters: invalid error=%v, want %t", createErr, test.wantError)
			}
			updateErr := languages.UpdateLanguageParameters{Code: test.code, Name: test.langName}.Validate()
			if got := errx.KindOf(updateErr) == errx.InvalidInput; got != test.wantError {
				t.Errorf("UpdateLanguageParameters: invalid error=%v, want %t", updateErr, test.wantError)
			}
		})
	}
}

func TestLanguageParametersValidateRejectsNonStorableText(t *testing.T) {
	t.Parallel()
	for _, test := range []struct {
		name string
		code string
		lang string
		want string
	}{
		{
			name: "NUL code",
			code: "en\x00",
			lang: "English",
			want: "code must be valid UTF-8 without a NUL character",
		},
		{
			name: "invalid UTF-8 code",
			code: "en\xff",
			lang: "English",
			want: "code must be valid UTF-8 without a NUL character",
		},
		{
			name: "NUL name",
			code: "eng",
			lang: "Eng\x00lish",
			want: "name must be valid UTF-8 without a NUL character",
		},
		{
			name: "invalid UTF-8 name",
			code: "eng",
			lang: "Eng\xfflish",
			want: "name must be valid UTF-8 without a NUL character",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			createErr := languages.CreateLanguageParameters{Code: test.code, Name: test.lang}.Validate()
			if errx.KindOf(createErr) != errx.InvalidInput || createErr == nil || createErr.Error() != test.want {
				t.Errorf(
					"CreateLanguageParameters: error = %v (%v), want invalid input %q",
					createErr,
					errx.KindOf(createErr),
					test.want,
				)
			}
			updateErr := languages.UpdateLanguageParameters{Code: test.code, Name: test.lang}.Validate()
			if errx.KindOf(updateErr) != errx.InvalidInput || updateErr == nil || updateErr.Error() != test.want {
				t.Errorf(
					"UpdateLanguageParameters: error = %v (%v), want invalid input %q",
					updateErr,
					errx.KindOf(updateErr),
					test.want,
				)
			}
		})
	}
}
