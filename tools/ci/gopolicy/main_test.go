package main

import "testing"

func TestFormatted(t *testing.T) {
	for _, test := range []struct {
		name   string
		source string
		want   bool
	}{
		{name: "gofmt output", source: "package sample\n\nfunc Use() {}\n", want: true},
		{name: "space indentation", source: "package sample\n\nfunc Use() {\n    println()\n}\n", want: false},
		{
			name:   "unaligned struct",
			source: "package sample\n\ntype T struct {\n\tA int\n\tLong string\n}\n",
			want:   false,
		},
		{name: "unparsable", source: "package sample\n\nfunc {", want: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := formatted([]byte(test.source)); got != test.want {
				t.Errorf("formatted() = %v, want %v", got, test.want)
			}
		})
	}
}
