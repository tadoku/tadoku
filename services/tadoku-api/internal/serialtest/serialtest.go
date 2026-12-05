package serialtest

// T is the part of testing.TB that Require uses; *testing.T satisfies it.
type T interface {
	Helper()
	Setenv(key, value string)
	Fatalf(format string, args ...any)
}

// Require fails t when t or any parent test called t.Parallel, and makes a later t.Parallel call on t fail, so a test
// that makes the process-wide mutation named by what never runs beside another test. It relies on t.Setenv, which
// the testing package forbids in parallel tests for the same reason.
func Require(t T, what string) {
	t.Helper()
	defer func() {
		t.Helper()
		if recovered := recover(); recovered != nil {
			t.Fatalf(
				"%s changes process-wide state: the test and its parents must not call t.Parallel (%v)",
				what,
				recovered,
			)
		}
	}()
	t.Setenv("TADOKU_SERIAL_TEST", what)
}
