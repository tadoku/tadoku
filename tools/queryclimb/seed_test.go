package main

import (
	"strings"
	"testing"
)

// Test safety: the failure modes are a scale placeholder left in the lab's seed script, a script that skips the
// leaderboard trigger toggles around the bulk insert, and an unsupported scale accepted.

func TestSeedScriptRendersScale(t *testing.T) {
	script, err := seedScript(10)
	if err != nil {
		t.Fatal(err)
	}

	if strings.Contains(script, "SCALE") {
		t.Fatal("seed script still contains the SCALE placeholder")
	}
	if !strings.Contains(script, "generate_series(1, 5000 * 10)") {
		t.Fatal("seed script does not seed 10x users")
	}
	disable := strings.Index(script, "disable trigger")
	insert := strings.Index(script, "insert into logs")
	enable := strings.Index(script, "enable trigger")
	if disable < 0 || insert < disable || enable < insert {
		t.Fatal("seed script must disable leaderboard triggers before inserting and enable them after")
	}
	if !strings.HasSuffix(strings.TrimSpace(script), "vacuum (analyze);") {
		t.Fatal("seed script must end by analyzing the dataset")
	}
}

func TestSeedScriptRefusesUnsupportedScale(t *testing.T) {
	_, err := seedScript(3)
	refused(t, err, "scale must be 1 or 10")
}
