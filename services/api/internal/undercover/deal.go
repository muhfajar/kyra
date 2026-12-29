// Package undercover contains deterministic game rules without transport or storage.
package undercover

import (
	"errors"
	"golang.org/x/text/unicode/norm"
	"strings"
)

type Pair struct{ Civilian, Undercover string }
type Card struct {
	Role string  `json:"role"`
	Word *string `json:"word"`
}
type State struct{ cards map[int]Card }

func Start(n int, order []int, white bool, pair Pair) (State, error) {
	invalid := errors.New("invalid deal")
	if n < 6 || n > 12 || len(order) != n || strings.TrimSpace(pair.Civilian) == "" || strings.TrimSpace(pair.Undercover) == "" || strings.EqualFold(norm.NFC.String(strings.TrimSpace(pair.Civilian)), norm.NFC.String(strings.TrimSpace(pair.Undercover))) {
		return State{}, invalid
	}
	u := 1
	if n >= 9 {
		u++
	}
	s := State{make(map[int]Card, n)}
	for i, seat := range order {
		if seat < 1 || seat > n || s.cards[seat].Role != "" {
			return State{}, invalid
		}
		card := Card{"civilian", &pair.Civilian}
		if i < u {
			card = Card{"undercover", &pair.Undercover}
		} else if white && i == u {
			card = Card{"mrWhite", nil}
		}
		s.cards[seat] = card
	}
	return s, nil
}

func (s State) Self(seat int) (Card, bool) {
	c, ok := s.cards[seat]
	if c.Word != nil {
		word := *c.Word
		c.Word = &word
	}
	return c, ok
}
