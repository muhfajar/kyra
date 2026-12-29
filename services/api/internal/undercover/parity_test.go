package undercover

import (
	"encoding/json"
	"os"
	"testing"
)

// Test-only bridge. Synthetic traces and private projections never enter the API binary.
func TestParityExport(t *testing.T) {
	path := os.Getenv("KYRA_PARITY_DIR")
	if path == "" {
		t.Skip("make parity")
	}
	var traces []struct {
		Seats, Order []int
		White        bool
		Host         int
		Words        Pair
		Commands     []Command
	}
	raw, err := os.ReadFile(path + "/input.json")
	if err != nil || json.Unmarshal(raw, &traces) != nil {
		t.Fatal("invalid parity trace")
	}
	f, err := os.OpenFile(path+"/go.jsonl", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	enc := json.NewEncoder(f)
	for _, trace := range traces {
		board, secret, err := Begin(trace.Seats, trace.Order, trace.White, trace.Words)
		if err != nil {
			t.Fatal(err)
		}
		emit := func(code string, events []string) {
			views := []any{}
			for _, seat := range trace.Seats {
				var card any
				if c, ok := secret.Cards[seat]; ok {
					card = c
				}
				_, voted := secret.Votes[seat]
				views = append(views, map[string]any{"seat": seat, "card": card, "hasVoted": voted, "canGuess": board.CanGuess(seat)})
			}
			votes := secret.Votes
			if votes == nil {
				votes = map[int]int{}
			}
			if err := enc.Encode(map[string]any{"board": board, "views": views, "votes": votes, "answer": secret.Answer, "error": code, "effects": events}); err != nil {
				t.Fatal(err)
			}
		}
		emit("", []string{})
		for _, cmd := range trace.Commands {
			prev := board
			var code string
			board, secret, code = Apply(board, secret, trace.Host, cmd)
			emit(code, effects(prev, board))
		}
	}
}
