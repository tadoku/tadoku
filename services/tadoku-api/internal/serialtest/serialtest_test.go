package serialtest_test

import (
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

const probeEnv = "SERIALTEST_PROBE"

// TestRequire runs each probe in a child test process, because a failing probe must fail its own process, not this
// test. The child gets no Bazel shard or XML report variables, so it runs the probe and leaves this test's report
// alone.
func TestRequire(t *testing.T) {
	for _, probe := range []struct {
		name string
		want string
	}{
		{name: "TestProbeSerial"},
		{name: "TestProbeParallelThenRequire", want: "probe mutation changes process-wide state"},
		{name: "TestProbeRequireThenParallel", want: "can not use t.Parallel"},
		{name: "TestProbeSerialSubtestOfParallelParent", want: "probe mutation changes process-wide state"},
		{name: "TestProbeParallelSubtestOfSerialParent", want: "probe mutation changes process-wide state"},
	} {
		t.Run(probe.name, func(t *testing.T) {
			command := exec.Command(os.Args[0], "-test.run=^"+probe.name+"$", "-test.v")
			command.Env = []string{probeEnv + "=1"}
			for _, variable := range os.Environ() {
				if !strings.HasPrefix(variable, "XML_OUTPUT_FILE=") && !strings.HasPrefix(variable, "TEST_SHARD_") &&
					!strings.HasPrefix(variable, "TEST_TOTAL_SHARDS=") {
					command.Env = append(command.Env, variable)
				}
			}
			output, err := command.CombinedOutput()
			if probe.want == "" {
				if err != nil || !strings.Contains(string(output), "--- PASS: "+probe.name) {
					t.Fatalf("serial probe failed: %v\n%s", err, output)
				}
				return
			}
			if err == nil || !strings.Contains(string(output), probe.want) {
				t.Fatalf("probe error = %v, want a failure containing %q\n%s", err, probe.want, output)
			}
		})
	}
}

func probing() bool { return os.Getenv(probeEnv) != "" }

func TestProbeSerial(t *testing.T) {
	if !probing() {
		return
	}
	serialtest.Require(t, "probe mutation")
	serialtest.Require(t, "probe mutation")
}

func TestProbeParallelThenRequire(t *testing.T) {
	if !probing() {
		return
	}
	t.Parallel()
	serialtest.Require(t, "probe mutation")
}

func TestProbeRequireThenParallel(t *testing.T) {
	if !probing() {
		return
	}
	serialtest.Require(t, "probe mutation")
	t.Parallel()
}

func TestProbeSerialSubtestOfParallelParent(t *testing.T) {
	if !probing() {
		return
	}
	t.Parallel()
	t.Run("serial", func(t *testing.T) { serialtest.Require(t, "probe mutation") })
}

func TestProbeParallelSubtestOfSerialParent(t *testing.T) {
	if !probing() {
		return
	}
	t.Run("parallel", func(t *testing.T) {
		t.Parallel()
		serialtest.Require(t, "probe mutation")
	})
}
