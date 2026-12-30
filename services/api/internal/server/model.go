package server

import (
	"crypto/rand"
	"encoding/hex"
	"golang.org/x/text/unicode/norm"
	"kyra/internal/catalog"
	"kyra/internal/undercover"
	"math/big"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const prefix = "ky:v1:"
const cookie = "__Host-kyra"

type settings struct {
	Game       string   `json:"game"`
	Locale     string   `json:"wordLocale"`
	White      bool     `json:"mrWhite"`
	Categories []string `json:"categories,omitempty"`
}
type member struct {
	Seat   int    `json:"seat"`
	Name   string `json:"displayName"`
	Active bool   `json:"active"`
}
type game struct {
	ID    string `json:"id"`
	Rules int    `json:"rulesVersion"`
	undercover.Board
	Ended *time.Time `json:"endedAt,omitempty"`
}
type live struct {
	GameID string
	undercover.Secrets
}
type view struct {
	V        int       `json:"v"`
	ID       string    `json:"roomId"`
	Code     string    `json:"code"`
	Rev      int       `json:"revision"`
	Expiry   time.Time `json:"expiresAt"`
	Host     int       `json:"hostSeat"`
	Settings settings  `json:"settings"`
	Members  []member  `json:"members"`
	Game     *game     `json:"game"`
}
type self struct {
	V     int              `json:"v"`
	ID    string           `json:"roomId"`
	Rev   int              `json:"revision"`
	Seat  int              `json:"seat"`
	Card  *undercover.Card `json:"card"`
	Voted bool             `json:"hasVoted"`
	Guess bool             `json:"canGuess"`
}

// Only view and self cross the wire. Storage has a separate ownership map.
type room struct {
	HardEnd  time.Time
	Public   view
	Owners   map[string]int
	NextSeat int
}
type session struct {
	ID   string
	Seat int
}
type intent struct {
	Name, Code string
	Kind, Text string
	Target     int
	Settings   settings
	Revision   int
}
type DealSource struct {
	packs catalog.Packs
	draw  func(int, []undercover.Pair) ([]int, undercover.Pair)
}

func id() string { var b [16]byte; rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func draw(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic("entropy unavailable")
	}
	return int(v.Int64())
}
func code() string {
	var b [6]byte
	for i := range b {
		b[i] = alphabet[draw(len(alphabet))]
	}
	return string(b[:])
}
func PackDeal(packs catalog.Packs) DealSource {
	return DealSource{packs: packs, draw: func(n int, pairs []undercover.Pair) ([]int, undercover.Pair) {
		order := make([]int, n)
		for i := range order {
			order[i] = i + 1
		}
		for i := n - 1; i > 0; i-- {
			j := draw(i + 1)
			order[i], order[j] = order[j], order[i]
		}
		return order, pairs[draw(len(pairs))]
	}}
}
func name(s string) string {
	if strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control) }) >= 0 {
		return ""
	}
	s = norm.NFC.String(strings.TrimSpace(s))
	if utf8.RuneCountInString(s) > 24 {
		return ""
	}
	return s
}
func compare(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), " ")) }
