package http

import (
	"errors"
	"testing"
)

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
