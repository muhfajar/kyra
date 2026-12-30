package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/redis/go-redis/v9"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestInvalidBodies(t *testing.T) {
	for _, raw := range []string{`{"expectedRevision":6,"expectedRevision":7}`, `{"ExpectedRevision":6}`, `{"expectedRevision":6,"actor":2}`, `{"expectedRevision":null}`, `{"expectedRevision":1} {}`} {
		r := httptest.NewRequest("POST", "/", strings.NewReader(raw))
		r.Header.Set("Content-Type", "application/json")
		if _, err := parse(r, "start"); err == nil {
			t.Fatal("accepted invalid start")
		}
	}
}
func TestBoundedFanout(t *testing.T) {
	s := New(nil, "", nil, RandomDeal)
	blocked := make(chan struct{}, 1)
	ready := make(chan struct{}, 1)
	s.subs["a"] = map[chan struct{}]bool{blocked: true, ready: true}
	for i := 0; i < 100; i++ {
		s.publish("a")
		<-ready
	}
	if len(blocked) != 1 {
		t.Fatal("missing hint")
	}
}
func testServer(t *testing.T) *Server {
	t.Helper()
	if os.Getenv("KYRA_INTEGRATION") != "1" {
		t.Skip("make integration starts a disposable Redis")
	}
	opt, err := redis.ParseURL(os.Getenv("REDIS_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db := redis.NewClient(opt)
	t.Cleanup(func() { db.Close() })
	return New(db, "https://example.test", []byte(id()), RandomDeal)
}
func player(t *testing.T, s *Server) string {
	t.Helper()
	sid := id()
	if err := s.db.Set(t.Context(), prefix+"session:"+sid, encode(session{}), time.Hour).Err(); err != nil {
		t.Fatal(err)
	}
	return sid
}
func create(t *testing.T, s *Server) (string, view) {
	t.Helper()
	host := player(t, s)
	if _, err := s.commit(t.Context(), host, id(), "create", "", intent{Name: "Host", Settings: settings{Game: "undercover", Locale: "en", White: true}}); err != nil {
		t.Fatal(err)
	}
	a, err := s.identity(t.Context(), host)
	if err != nil {
		t.Fatal(err)
	}
	v, _, err := s.read(t.Context(), host, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	return host, v
}
func TestConcurrentDealsAndJoins(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	host, v := create(t, s)
	seats := []string{host}
	for i := 2; i <= 11; i++ {
		guest := player(t, s)
		seats = append(seats, guest)
		in := intent{Name: fmt.Sprint(i), Code: v.Code}
		for range 2 {
			if _, err := s.commit(ctx, guest, id(), "join", "", in); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := s.commit(ctx, player(t, s), id(), "join", "", intent{Code: v.Code, Name: "HOST"}); err != failure("NAME_TAKEN") {
		t.Fatal(err)
	}
	type outcome struct {
		sid, key string
		result   receipt
		err      error
	}
	ch := make(chan outcome, 2)
	for range 2 {
		p := player(t, s)
		go func() {
			r, err := s.commit(ctx, p, id(), "join", "", intent{Code: v.Code, Name: p[:10]})
			ch <- outcome{p, "", r, err}
		}()
	}
	for range 2 {
		r := <-ch
		if r.err == nil {
			seats = append(seats, r.sid)
		} else if r.err != failure("ROOM_FULL") {
			t.Fatal(r.err)
		}
	}
	if len(seats) != 12 {
		t.Fatal(len(seats))
	}
	in := intent{Revision: 12}
	for range 2 {
		go func() { k := id(); r, err := s.commit(ctx, host, k, "start", v.ID, in); ch <- outcome{host, k, r, err} }()
	}
	var success outcome
	failures := 0
	for range 2 {
		r := <-ch
		if r.err == nil {
			success = r
		} else if r.err == staleRevision(13) {
			failures++
		} else {
			t.Fatal(r.err)
		}
	}
	if failures != 1 {
		t.Fatal("expected one stale write")
	}
	replay, err := s.commit(ctx, host, success.key, "start", v.ID, in)
	if err != nil || string(replay.Body) != string(success.result.Body) {
		t.Fatal("lost reply")
	}
	if _, err := s.commit(ctx, host, success.key, "start", v.ID, intent{Revision: 13}); err != failure("KEY_REUSED") {
		t.Fatal(err)
	}
	roles := map[string]int{}
	for i, p := range seats {
		public, private, err := s.read(ctx, p, v.ID)
		if err != nil || public.Rev != 13 || private.Seat != i+1 || private.Card == nil {
			t.Fatal(i, err)
		}
		roles[private.Card.Role]++
	}
	if roles["mrWhite"] != 1 || roles["undercover"] != 2 || roles["civilian"] != 9 {
		t.Fatal(roles)
	}
	if err := s.db.Del(ctx, secretKey(v.ID)).Err(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.read(ctx, host, v.ID); err != unavailable {
		t.Fatal("must not redeal")
	}
}
func TestExpiryCollisionAndFailure(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	host, v := create(t, s)
	called := 0
	s.newCode = func() string {
		called++
		if called == 1 {
			return v.Code
		}
		return code()
	}
	_, other := create(t, s)
	if other.Code == v.Code || called < 2 {
		t.Fatal("code collision")
	}
	k := prefix + "room:" + v.ID
	r, err := get[room](ctx, s.db, k, missing)
	if err != nil {
		t.Fatal(err)
	}
	r.Public.Expiry = time.Unix(1, 0)
	if err = s.db.Set(ctx, k, encode(r), time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	if _, _, err = s.read(ctx, host, v.ID); err != failure("ROOM_EXPIRED") {
		t.Fatal(err)
	}
	if _, err = s.commit(ctx, player(t, s), id(), "join", "", intent{Code: v.Code, Name: "lost"}); err != failure("ROOM_EXPIRED") {
		t.Fatal(err)
	}
	s.db.Del(ctx, prefix+"session:"+host)
	if _, _, err = s.read(ctx, host, v.ID); err != expired {
		t.Fatal(err)
	}
	s.db.Close()
	if _, err = s.commit(ctx, host, id(), "create", "", intent{}); err == nil {
		t.Fatal("missing store failure")
	}
}
func TestHTTPBoundary(t *testing.T) {
	s := New(nil, "https://example.test", nil, RandomDeal)
	for _, check := range []struct {
		origin string
		status int
	}{{"https://other.test", 403}, {"https://example.test", 400}} {
		req := httptest.NewRequest("POST", "/api/v1/sessions", strings.NewReader("{}"))
		req.Header.Set("Origin", check.origin)
		w := httptest.NewRecorder()
		s.Handler(".").ServeHTTP(w, req)
		if w.Code != check.status {
			t.Fatal(w.Code)
		}
	}
	w := httptest.NewRecorder()
	reject(w, errors.New("secret canary"))
	if strings.Contains(w.Body.String(), "canary") || !json.Valid(w.Body.Bytes()) || w.Code != 503 {
		t.Fatal("unsafe error")
	}
}
