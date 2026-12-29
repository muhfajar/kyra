package undercover

import (
	"encoding/json"
	"maps"
	"os"
	"reflect"
	"slices"
	"testing"
)

type checkpoint struct {
	Phase                      string
	Round                      int
	Turn                       *int
	Active, Voters, Candidates []int
	Reveals                    []Reveal
	Winner                     *string
	Clues                      []string
}

func effects(before, after Board) []string {
	events := []string{}
	if len(after.Reveals) > len(before.Reveals) {
		events = append(events, "eliminated")
	}
	if before.Phase != after.Phase {
		switch {
		case after.Phase == "finished":
			events = append(events, "finished")
		case after.Round > before.Round:
			events = append(events, "roundStarted")
		default:
			events = append(events, "phaseChanged")
		}
	}
	return events
}
func TestGoldenTraces(t *testing.T) {
	var vectors struct {
		Host         int
		Seats, Order []int
		Words        Pair
		Cases        []struct {
			ID    string
			White bool
			Roles []string
			Steps []struct {
				Command Command
				Error   string
				Effects []string
				Expect  checkpoint
			}
		}
	}
	b, err := os.ReadFile("../../../../fixtures/rules-v1/traces.json")
	if err != nil || json.Unmarshal(b, &vectors) != nil || len(vectors.Cases) < 7 {
		t.Fatal("missing fixtures")
	}
	for _, v := range vectors.Cases {
		t.Run(v.ID, func(t *testing.T) {
			board, secret, err := Begin(vectors.Seats, vectors.Order, v.White, vectors.Words)
			if err != nil {
				t.Fatal(err)
			}
			for seat, card := range secret.Cards {
				if v.Roles[seat-1] != card.Role {
					t.Fatal("deal mismatch")
				}
			}
			for i, step := range v.Steps {
				original, _ := json.Marshal([]any{board, secret})
				next, updated, code := Apply(board, secret, vectors.Host, step.Command)
				unchanged, _ := json.Marshal([]any{board, secret})
				if string(original) != string(unchanged) {
					t.Fatalf("mutation at step %d", i)
				}
				if code != step.Error || !slices.Equal(effects(board, next), step.Effects) {
					t.Fatalf("step %d: error %q, effects %v", i, code, effects(board, next))
				}
				if code != "" && (!reflect.DeepEqual(board, next) || !reflect.DeepEqual(secret, updated)) {
					t.Fatalf("invalid move mutated state at %d", i)
				}
				exp := step.Expect
				clues := []string{}
				for _, c := range next.Clues {
					clues = append(clues, c.Text)
				}
				var candidates []int
				if next.Ballot != nil {
					candidates = next.Ballot.Candidates
					if next.Ballot.Required != len(exp.Active) || next.Ballot.Cast != len(exp.Voters) {
						t.Fatal("wrong aggregate")
					}
				}
				if next.Phase != exp.Phase || next.Round != exp.Round || !reflect.DeepEqual(next.Turn, exp.Turn) || !reflect.DeepEqual(next.Winner, exp.Winner) || !slices.Equal(next.Reveals, exp.Reveals) || !slices.Equal(clues, exp.Clues) || !slices.Equal(exp.Active, updated.Active()) || !slices.Equal(exp.Voters, slices.Sorted(maps.Keys(updated.Votes))) || !slices.Equal(candidates, exp.Candidates) {
					t.Fatalf("step %d: unexpected %v", i, next)
				}
				if next.Phase == "finished" && !reflect.DeepEqual(updated, Secrets{}) {
					t.Fatal("retained secrets")
				}
				board, secret = next, updated
			}
		})
	}
}
