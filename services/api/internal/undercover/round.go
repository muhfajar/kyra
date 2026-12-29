package undercover

import (
	"maps"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

type Clue struct {
	Seat int    `json:"seat"`
	Text string `json:"text"`
}
type Reveal struct {
	Seat  int    `json:"seat"`
	Role  string `json:"role"`
	Round int    `json:"round"`
}
type Ballot struct {
	Candidates []int `json:"candidates"`
	Cast       int   `json:"cast"`
	Required   int   `json:"required"`
}

// Board contains public facts only. Every secret is kept outside the board.
type Board struct {
	Phase   string   `json:"phase"`
	Round   int      `json:"round"`
	Turn    *int     `json:"turnSeat"`
	Clues   []Clue   `json:"clues"`
	Ballot  *Ballot  `json:"ballot"`
	Reveals []Reveal `json:"reveals"`
	Winner  *string  `json:"winner"`
}
type Secrets struct {
	Cards  map[int]Card
	Votes  map[int]int
	Answer string
}
type Command struct {
	Kind          string
	Actor, Target int
	Text          string
}

func Begin(seats, order []int, white bool, pair Pair) (Board, Secrets, error) {
	state, err := Start(len(seats), order, white, pair)
	if err != nil {
		return Board{}, Secrets{}, err
	}
	secret := Secrets{Cards: map[int]Card{}, Answer: pair.Civilian, Votes: map[int]int{}}
	for i, seat := range seats {
		secret.Cards[seat], _ = state.Self(i + 1)
	}
	first := seats[0]
	return Board{Phase: "clues", Round: 1, Turn: &first, Clues: []Clue{}, Reveals: []Reveal{}}, secret, nil
}

func Text(raw string, max int) string {
	if !utf8.ValidString(raw) || strings.IndexFunc(raw, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control) }) >= 0 {
		return ""
	}
	text := norm.NFC.String(strings.Trim(raw, " "))
	if utf8.RuneCountInString(text) > max {
		return ""
	}
	return text
}
func Compare(text string) string {
	words := strings.FieldsFunc(norm.NFC.String(text), func(r rune) bool { return r == ' ' })
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + 32
		}
		return r
	}, strings.Join(words, " "))
}
func (b Board) CanGuess(actor int) bool {
	return b.Phase == "guess" && len(b.Reveals) > 0 && b.Reveals[len(b.Reveals)-1].Seat == actor
}
func (s Secrets) Active() []int { return slices.Sorted(maps.Keys(s.Cards)) }

// Apply is copy-on-write. On rejection the original state is returned unmodified.
func Apply(prev Board, secret Secrets, host int, c Command) (Board, Secrets, string) {
	b, s := prev, secret
	if code := step(&b, &s, host, c); code != "" {
		return prev, secret, code
	}
	return b, s, ""
}
func step(b *Board, s *Secrets, host int, c Command) string {
	active := s.Active()
	switch c.Kind {
	case "clue":
		if b.Phase != "clues" {
			return "INVALID_PHASE"
		}
		if b.Turn == nil || *b.Turn != c.Actor {
			return "FORBIDDEN"
		}
		text := Text(c.Text, 80)
		if text == "" {
			return "INVALID_CLUE"
		}
		b.Clues = append(slices.Clone(b.Clues), Clue{c.Actor, text})
		if len(b.Clues) == len(active) {
			b.Phase = "discussion"
			b.Turn = nil
		} else {
			b.Turn = &active[len(b.Clues)]
		}
	case "advance":
		if b.Phase != "discussion" {
			return "INVALID_PHASE"
		}
		if c.Actor != host {
			return "FORBIDDEN"
		}
		b.Phase = "vote"
		b.Ballot = &Ballot{Candidates: active, Required: len(active)}
	case "vote":
		if b.Phase != "vote" && b.Phase != "revote" {
			return "INVALID_PHASE"
		}
		if !slices.Contains(active, c.Actor) {
			return "FORBIDDEN"
		}
		if _, ok := s.Votes[c.Actor]; ok {
			return "ALREADY_ACTED"
		}
		if c.Target == c.Actor || !slices.Contains(b.Ballot.Candidates, c.Target) {
			return "INVALID_TARGET"
		}
		s.Votes = maps.Clone(s.Votes)
		s.Votes[c.Actor] = c.Target
		ballot := *b.Ballot
		ballot.Cast++
		b.Ballot = &ballot
		if ballot.Cast < ballot.Required {
			return ""
		}
		counts := map[int]int{}
		high := 0
		for _, seat := range s.Votes {
			counts[seat]++
			high = max(high, counts[seat])
		}
		leaders := []int{}
		for _, seat := range ballot.Candidates {
			if counts[seat] == high {
				leaders = append(leaders, seat)
			}
		}
		s.Votes = map[int]int{}
		b.Ballot = nil
		if len(leaders) > 1 {
			if b.Phase == "vote" {
				b.Phase = "revote"
				b.Ballot = &Ballot{Candidates: leaders, Required: len(active)}
			} else {
				next(b, active)
			}
			return ""
		}
		target := leaders[0]
		role := s.Cards[target].Role
		b.Reveals = append(slices.Clone(b.Reveals), Reveal{target, role, b.Round})
		s.Cards = maps.Clone(s.Cards)
		delete(s.Cards, target)
		if role == "mrWhite" {
			b.Phase = "guess"
			return ""
		}
		evaluate(b, s)
	case "guess", "passGuess":
		if b.Phase != "guess" {
			return "INVALID_PHASE"
		}
		if !b.CanGuess(c.Actor) {
			return "FORBIDDEN"
		}
		if c.Kind == "guess" {
			text := Text(c.Text, 64)
			if text == "" {
				return "INVALID_GUESS"
			}
			if Compare(text) == Compare(s.Answer) {
				finish(b, s, "mrWhite")
				return ""
			}
		}
		evaluate(b, s)
	default:
		return "INVALID_INPUT"
	}
	return ""
}
func evaluate(b *Board, s *Secrets) {
	counts := map[string]int{}
	for _, card := range s.Cards {
		counts[card.Role]++
	}
	others := counts["undercover"] + counts["mrWhite"]
	switch {
	case others == 0:
		finish(b, s, "civilian")
	case others < counts["civilian"]:
		next(b, s.Active())
	case counts["undercover"] > 0:
		finish(b, s, "undercover")
	default:
		finish(b, s, "mrWhite")
	}
}
func next(b *Board, active []int) {
	b.Phase = "clues"
	b.Round++
	b.Turn = &active[0]
	b.Clues = []Clue{}
}
func finish(b *Board, s *Secrets, winner string) {
	b.Phase = "finished"
	b.Winner = &winner
	b.Clues = []Clue{}
	*s = Secrets{}
}
