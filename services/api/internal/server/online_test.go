package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"kyra/internal/catalog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"kyra/internal/undercover"
)

func join(t *testing.T, s *Server, v view, name string) string {
	t.Helper()
	g := player(t, s)
	if _, err := s.commit(t.Context(), g, id(), "join", "", intent{Name: name, Code: v.Code}); err != nil {
		t.Fatal(err)
	}
	return g
}
func TestPresenceHandoffAndCleanup(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	host, v := create(t, s)
	guest := join(t, s, v, "guest")
	v, _, _ = s.read(ctx, host, v.ID)
	now, _ := s.db.Time(ctx).Result()
	if _, err := s.commit(ctx, host, id(), "action", v.ID, intent{Kind: "transfer", Target: 2, Revision: 2}); err != failure("INVALID_TARGET") {
		t.Fatal(err)
	}
	for _, conn := range []string{"1:tab1", "1:tab2", "2:tab1"} {
		if err := s.renew(ctx, v, conn); err != nil {
			t.Fatal(err)
		}
	}
	s.db.ZRem(ctx, leaseKey(v.ID), "1:tab1")
	online, err := onlineSeats(ctx, s.db, v.ID, now)
	if err != nil || !slices.Equal(online, []int{1, 2}) {
		t.Fatal(online, err)
	}
	s.db.ZRem(ctx, leaseKey(v.ID), "1:tab2")
	if err := s.reconcile(ctx, v.ID, now); err != nil {
		t.Fatal(err)
	}
	if err := s.renew(ctx, v, "1:back"); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcile(ctx, v.ID, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	if s.db.Exists(ctx, absenceKey(v.ID)).Val() != 0 {
		t.Fatal("grace not cancelled")
	}
	s.db.ZRem(ctx, leaseKey(v.ID), "1:back")
	if err := s.reconcile(ctx, v.ID, now); err != nil {
		t.Fatal(err)
	}
	if err := s.reconcile(ctx, v.ID, now.Add(61*time.Second)); err != nil {
		t.Fatal(err)
	}
	noHost, _, _ := s.read(ctx, guest, v.ID)
	if noHost.Host != 1 {
		t.Fatal("no connected replacement")
	}
	s.db.ZAdd(ctx, leaseKey(v.ID), redis.Z{Member: "2:again", Score: float64(now.Add(100 * time.Second).UnixMilli())})
	if err := s.reconcile(ctx, v.ID, now.Add(62*time.Second)); err != nil {
		t.Fatal(err)
	}
	updated, _, err := s.read(ctx, guest, v.ID)
	if err != nil || updated.Host != 2 || updated.Rev != 3 || !v.Expiry.Equal(updated.Expiry) {
		t.Fatal("incorrect election or activity refresh")
	}
	if _, err := s.commit(ctx, host, id(), "start", v.ID, intent{Revision: 3}); err != failure("FORBIDDEN") {
		t.Fatal(err)
	}
	for i, sid := range []string{guest, host} {
		if _, err := s.commit(ctx, sid, id(), "action", v.ID, intent{Kind: "leave", Revision: 3 + i}); err != nil {
			t.Fatal(err)
		}
	}
	if s.db.Exists(ctx, prefix+"room:"+v.ID, prefix+"code:"+v.Code, leaseKey(v.ID)).Val() != 0 {
		t.Fatal("orphan lobby")
	}
	if _, err := s.db.ZScore(ctx, deadlines, v.ID).Result(); err != redis.Nil {
		t.Fatal("orphan index")
	}
}
func TestDeadlineAndRecycledCode(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	host, v := create(t, s)
	if err := s.reconcile(ctx, v.ID, v.Expiry.Add(-time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.read(ctx, host, v.ID); err != nil {
		t.Fatal(err)
	}
	s.db.Set(ctx, prefix+"code:"+v.Code, "other", time.Minute)
	if err := s.reconcile(ctx, v.ID, v.Expiry); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.read(ctx, host, v.ID); err != failure("ROOM_EXPIRED") {
		t.Fatal(err)
	}
	if s.db.Get(ctx, prefix+"code:"+v.Code).Val() != "other" {
		t.Fatal("reused invitation deleted")
	}
}
func TestBallotConflictAndTerminalReplay(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	s.deal.draw = func(n int, _ []undercover.Pair) ([]int, undercover.Pair) {
		return []int{2, 6, 1, 3, 4, 5}, undercover.Pair{Civilian: "SECRET_A", Undercover: "SECRET_B"}
	}
	host, v := create(t, s)
	players := []string{host}
	for i := 2; i <= 6; i++ {
		players = append(players, join(t, s, v, fmt.Sprint(i)))
	}
	if _, err := s.commit(ctx, host, id(), "start", v.ID, intent{Revision: 6}); err != nil {
		t.Fatal(err)
	}
	for i, sid := range players {
		if _, err := s.commit(ctx, sid, id(), "action", v.ID, intent{Kind: "clue", Text: "hello", Revision: 7 + i}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.commit(ctx, host, id(), "action", v.ID, intent{Kind: "advance", Revision: 13}); err != nil {
		t.Fatal(err)
	}
	for i := range 4 {
		if _, err := s.commit(ctx, players[i], id(), "action", v.ID, intent{Revision: 14 + i, Kind: "vote", Target: 6}); err != nil {
			t.Fatal(err)
		}
	}
	// Replacement process reads both projections without relying on a process-local event log.
	other := New(s.db, s.origin, s.key, s.deal)
	public, me, err := other.read(ctx, players[1], v.ID)
	if err != nil || !me.Voted || me.Card == nil || *me.Card.Word != "SECRET_B" || public.Game.Ballot.Cast != 4 {
		t.Fatal("lost private view")
	}
	for _, k := range []string{"SECRET_", "Votes", "Target", "Owners", host} {
		if strings.Contains(string(encode(public)), k) {
			t.Fatal("unsafe projection")
		}
	}
	if _, _, err := s.read(ctx, player(t, s), v.ID); err != missing {
		t.Fatal(err)
	}
	results := make(chan int, 2)
	for i := 4; i <= 5; i++ {
		go func() {
			_, err := s.commit(ctx, players[i], id(), "action", v.ID, intent{Kind: "vote", Target: 1, Revision: 18})
			if err == staleRevision(19) {
				results <- i
			} else if err == nil {
				results <- 0
			} else {
				results <- 100
			}
		}()
	}
	loser := <-results + <-results
	if loser != 4 && loser != 5 {
		t.Fatal("ballot collision")
	}
	if _, err := s.commit(ctx, players[loser], id(), "action", v.ID, intent{Kind: "vote", Target: 1, Revision: 19}); err != nil {
		t.Fatal(err)
	}
	_, white, err := s.read(ctx, players[5], v.ID)
	if err != nil || !white.Guess || white.Card != nil {
		t.Fatal("incorrect guess window")
	}
	key := id()
	for range 2 {
		res, err := s.commit(ctx, players[5], key, "action", v.ID, intent{Kind: "guess", Text: "SECRET_A", Revision: 20})
		if err != nil || !json.Valid(res.Body) || strings.Contains(string(res.Body), "SECRET_") {
			t.Fatal("unsafe replay")
		}
	}
	if s.db.Exists(ctx, secretKey(v.ID)).Val() != 0 {
		t.Fatal("secret retained")
	}
	final, me, err := s.read(ctx, host, v.ID)
	if err != nil || final.Rev != 21 || final.Game.Phase != "finished" || me.Card != nil {
		t.Fatal("bad result")
	}
	if _, err := s.commit(context.Background(), host, id(), "action", v.ID, intent{Kind: "clue", Revision: 21, Text: "late"}); err != failure("INVALID_PHASE") {
		t.Fatal(err)
	}
}

func TestCategoryRoom(t *testing.T) {
	s := testServer(t)
	packs, err := catalog.Load()
	if err != nil {
		t.Fatal(err)
	}
	s.deal = PackDeal(packs)
	ctx := t.Context()
	host := player(t, s)
	createRoom := func(key string, categories []string) (receipt, error) {
		return s.commit(ctx, host, key, "create", "", intent{Name: "Host", Settings: settings{Game: "undercover", Locale: "en", Categories: categories}})
	}
	for _, bad := range [][]string{{}, {"unknown"}, {"music", "unknown"}, {"music", "music"}} {
		if _, err := createRoom(id(), bad); err != failure("INVALID_INPUT") {
			t.Fatal("invalid categories accepted", err)
		}
	}
	key := id()
	first, err := createRoom(key, []string{"music", "animals"})
	if err != nil {
		t.Fatal(err)
	}
	again, err := createRoom(key, []string{"animals", "music"})
	if err != nil || !bytes.Equal(first.Body, again.Body) {
		t.Fatal("reordered retry created a new room")
	}
	if _, err := createRoom(key, []string{"music"}); err != failure("KEY_REUSED") {
		t.Fatal("changed setting reused key")
	}
	a, _ := s.identity(ctx, host)
	v, _, err := s.read(ctx, host, a.ID)
	if err != nil || !slices.Equal(v.Settings.Categories, []string{"animals", "music"}) {
		t.Fatal("settings lost")
	}
	for seat := 2; seat <= 6; seat++ {
		join(t, s, v, fmt.Sprint(seat))
	}
	// Start after process replacement using only persisted settings.
	other := New(s.db, s.origin, s.key, s.deal)
	if _, err := other.commit(ctx, host, id(), "start", v.ID, intent{Revision: 6}); err != nil {
		t.Fatal(err)
	}
	_, me, err := other.read(ctx, host, a.ID)
	if err != nil || me.Card == nil || me.Card.Word == nil {
		t.Fatal("missing card")
	}
	for _, pair := range packs.Pool("en", v.Settings.Categories) {
		if pair.Civilian == *me.Card.Word || pair.Undercover == *me.Card.Word {
			return
		}
	}
	t.Fatal("dealt a word outside the saved pool")
}
