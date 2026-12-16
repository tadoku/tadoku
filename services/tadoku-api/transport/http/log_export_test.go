package http

import (
	"context"
	"errors"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestImmersionLogExportRejectsInvalidFormatBeforeExport(t *testing.T) {
	t.Parallel()

	// Test safety: nil application panics inside ExportOwnLogs, so this call proves validation runs first.
	s := &server{}
	_, err := s.ImmersionLogExport(context.Background(), openapi.ImmersionLogExportRequestObject{
		Params: openapi.ImmersionLogExportParams{Format: "xml"},
	})
	if err == nil {
		t.Fatal("ImmersionLogExport() error = nil, want invalid format")
	}
	if got := errx.KindOf(err); got != errx.InvalidInput {
		t.Errorf("ImmersionLogExport() kind = %v, want %v", got, errx.InvalidInput)
	}
	if err.Error() != "format must be csv or json" {
		t.Errorf("ImmersionLogExport() error = %q, want %q", err.Error(), "format must be csv or json")
	}
}

func TestWriteLogExportCSVWriterFailure(t *testing.T) {
	t.Parallel()

	err := writeLogExportCSV(errWriter{}, nil)
	if err == nil {
		t.Fatal("writeLogExportCSV() error = nil, want writer failure")
	}
	if !errors.Is(err, errWriteFailed) {
		t.Errorf("writeLogExportCSV() error = %v, want %v", err, errWriteFailed)
	}
}

var errWriteFailed = errors.New("write failed")

type errWriter struct{}

func (errWriter) Write([]byte) (int, error) {
	return 0, errWriteFailed
}
