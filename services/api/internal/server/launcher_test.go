package server

import (
	"kyra/internal/catalog"
	"kyra/internal/undercover"
	"os"
	"testing"
)

// This entry point exists only in the compiled Go test executable.
func TestSliceServer(t *testing.T) {
	if os.Getenv("KYRA_SLICE") != "1" {
		t.Skip("make slice only")
	}
	source := RandomDeal
	source.draw = func(n int, pairs []undercover.Pair) ([]int, undercover.Pair) {
		order := make([]int, n)
		for i := range order {
			order[i] = i + 1
		}
		order[0], order[1] = 2, 1
		return order, pairs[0]
	}
	Run(source)
}

var RandomDeal = PackDeal(catalog.Packs{
	"en": {"nature": {{Civilian: "Beach", Undercover: "Desert"}}},
	"id": {"nature": {{Civilian: "Pantai", Undercover: "Gurun"}}},
})
