package errx

import (
	"errors"
	"time"
)

type Kind uint8

const (
	Unknown Kind = iota
	Internal
	InvalidInput
	Unauthorized
	Forbidden
	NotFound
	Conflict
	Unavailable
	Throttled
)

type Error struct {
	kind       Kind
	message    string
	cause      error
	retryAfter time.Duration
	code       string
	item       int
}

func NewInternalError(message string) *Error {
	return &Error{kind: Internal, message: message}
}

func NewInvalidInputError(message string) *Error {
	return &Error{kind: InvalidInput, message: message}
}

func NewUnauthorizedError(message string) *Error {
	return &Error{kind: Unauthorized, message: message}
}

func NewForbiddenError(message string) *Error {
	return &Error{kind: Forbidden, message: message}
}

func NewNotFoundError(message string) *Error {
	return &Error{kind: NotFound, message: message}
}

func NewConflictError(message string) *Error {
	return &Error{kind: Conflict, message: message}
}

func NewThrottledError(message string) *Error {
	return &Error{kind: Throttled, message: message}
}

// NewThrottledErrorAfter is NewThrottledError for a limit that admits the caller again after retryAfter.
func NewThrottledErrorAfter(message string, retryAfter time.Duration) *Error {
	return &Error{kind: Throttled, message: message, retryAfter: retryAfter}
}

func NewUnavailableError(message string, cause error) *Error {
	return &Error{kind: Unavailable, message: message, cause: cause}
}

func (e *Error) Error() string {
	if e.cause == nil {
		return e.message
	}
	if e.message == "" {
		return e.cause.Error()
	}
	return e.message + ": " + e.cause.Error()
}

func (e *Error) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.cause
}

// WithCode returns a copy of the error that names, for a client to show, the rule the input broke and the list entry,
// counted from 1, that broke it, or 0 when no entry did. The receiver is unchanged, so a sentinel may call it.
func (e *Error) WithCode(code string, item int) *Error {
	coded := *e
	coded.code, coded.item = code, item
	return &coded
}

// Code returns the code and item WithCode set on the outermost application error.
func Code(err error) (string, int, bool) {
	var applicationError *Error
	if errors.As(err, &applicationError) && applicationError != nil && applicationError.code != "" {
		return applicationError.code, applicationError.item, true
	}
	return "", 0, false
}

// RetryAfter returns how long a throttled caller waits, when the error says.
func RetryAfter(err error) (time.Duration, bool) {
	var applicationError *Error
	if errors.As(err, &applicationError) && applicationError != nil && applicationError.retryAfter > 0 {
		return applicationError.retryAfter, true
	}
	return 0, false
}

func KindOf(err error) Kind {
	var applicationError *Error
	if errors.As(err, &applicationError) && applicationError != nil {
		return applicationError.kind
	}
	return Unknown
}
