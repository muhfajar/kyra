package server

import (
	"kyra/internal/undercover"
	"os"
	"testing"
)

// This entry point exists only in the compiled Go test executable.
func TestSliceServer(t *testing.T) {
	if os.Getenv("KYRA_SLICE") != "1" {
		t.Skip("make slice only")
	}
	Run(func(n int, locale string) ([]int, undercover.Pair) {
		order := make([]int, n)
		for i := range order {
			order[i] = i + 1
		}
		order[0], order[1] = 2, 1
		if locale == "en" {
			return order, undercover.Pair{Civilian: "Beach", Undercover: "Desert"}
		}
		return order, undercover.Pair{Civilian: "Pantai", Undercover: "Gurun"}
	})
}

var RandomDeal = PackDeal(map[string][]undercover.Pair{"en": {{Civilian: "Beach", Undercover: "Desert"}}, "id": {{Civilian: "Pantai", Undercover: "Gurun"}}})
