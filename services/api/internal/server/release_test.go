package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSessionAbsoluteDeadline(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	bootstrap := func(c *http.Cookie) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/v1/sessions", strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", s.origin)
		req.Header.Set("Idempotency-Key", "12345678-1234-1234-1234-123456789012")
		if c != nil {
			req.AddCookie(c)
		}
		w := httptest.NewRecorder()
		s.Handler(".").ServeHTTP(w, req)
		if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal(w.Code)
		}
		return w
	}
	w := bootstrap(nil)
	c := w.Result().Cookies()[0]
	if !c.Secure || !c.HttpOnly || c.MaxAge != 86400 || c.SameSite != http.SameSiteStrictMode {
		t.Fatal("cookie lifetime or flags")
	}
	sid := s.digest(c.Value)
	sk := prefix + "session:" + sid
	if ttl := s.db.PTTL(ctx, sk).Val(); ttl > 24*time.Hour || ttl < 24*time.Hour-time.Minute {
		t.Fatal(ttl)
	}
	// Simulate the final minute of a real session. Redis is the clock.
	if err := s.db.PExpire(ctx, sk, time.Minute).Err(); err != nil {
		t.Fatal(err)
	}
	deadline := s.db.PExpireTime(ctx, sk).Val()
	key := id()
	if _, err := s.commit(ctx, sid, key, "create", "", intent{Name: "Host", Settings: settings{Game: "undercover", Locale: "id", White: false}}); err != nil {
		t.Fatal(err)
	}
	a, err := s.identity(ctx, sid)
	if err != nil {
		t.Fatal(err)
	}
	v, _, err := s.read(ctx, sid, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	join(t, s, v, "second")
	w = bootstrap(c)
	var reply struct{ IdleSeconds int }
	if json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply.IdleSeconds > 60 || reply.IdleSeconds < 1 || len(w.Result().Cookies()) != 0 {
		t.Fatal("renewed")
	}
	for _, k := range []string{sk, prefix + "room:" + v.ID, prefix + "code:" + v.Code, prefix + "receipt:" + sid + ":" + key} {
		if s.db.PExpireTime(ctx, k).Val() != deadline {
			t.Fatal("deadline drift")
		}
	}
	if v.Expiry.UnixMilli() != deadline.Milliseconds() {
		t.Fatal("wrong room cap")
	}
	s.db.PExpire(ctx, sk, 0)
	if _, _, err = s.read(ctx, sid, a.ID); err != expired {
		t.Fatal(err)
	}
	if bootstrap(c).Result().Cookies()[0].Value == c.Value {
		t.Fatal("reused expired cookie")
	}
}
func TestLimitsAndRecovery(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	sid := player(t, s)
	r := httptest.NewRequest("POST", "/api/v1/rooms", nil)
	for range 10 {
		if err := s.limit(ctx, r, sid, "create"); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.limit(ctx, r, sid, "create"); err != limited {
		t.Fatal(err)
	}
	key := prefix + "rate:create:" + sid
	if ttl := s.db.TTL(ctx, key).Val(); ttl <= 0 || ttl > time.Minute {
		t.Fatal(ttl)
	}
	s.db.PExpire(ctx, key, 0)
	if err := s.limit(ctx, r, sid, "create"); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if !s.acquire(sid) {
			t.Fatal("early limit")
		}
	}
	if s.acquire(sid) {
		t.Fatal("socket limit")
	}
	s.release(sid)
	if !s.acquire(sid) {
		t.Fatal("no recovery")
	}
	w := httptest.NewRecorder()
	reject(w, limited)
	if w.Code != 429 || w.Header().Get("Retry-After") != "60" {
		t.Fatal("bad throttle response")
	}
}
func TestReleaseBoundary(t *testing.T) {
	for _, origin := range []string{"http://remote.example", "https://bad/path", "https://user@host", "*"} {
		if validOrigin(origin) {
			t.Fatal(origin)
		}
	}
	s := New(nil, "https://example.test", nil, RandomDeal)
	req := httptest.NewRequest("POST", "/api/v1/sessions", strings.NewReader(strings.Repeat("a", 4097)))
	req.Header.Set("Content-Type", "application/json")
	if _, err := parse(req, "session"); err != failure("TOO_LARGE") {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.Handler(".").ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/health/live", nil))
	if w.Code != 200 || !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") || w.Header().Get("Strict-Transport-Security") == "" {
		t.Fatal("headers")
	}
}
func TestAlertWindows(t *testing.T) {
	var m monitor
	r := report{At: time.Now(), Redis: true, Writes: 99, Errors: 4, WriteP95: 500, Frames: 99, FrameP95: 2000}
	m.evaluate(r, false)
	if len(m.since) != 0 {
		t.Fatal("sample floor")
	}
	r.Writes = 100
	r.Frames = 100
	r.Memory = 80
	r.Limit = 100
	m.evaluate(r, true)
	if len(m.panel.Alerts) != 0 {
		t.Fatal("premature alert")
	}
	r.At = r.At.Add(5 * time.Minute)
	m.evaluate(r, true)
	if len(m.panel.Alerts) != 4 {
		t.Fatal(m.panel.Alerts)
	}
	r.At = r.At.Add(5 * time.Minute)
	r.Overdue = 61
	m.evaluate(r, true)
	if len(m.panel.Alerts) != 6 {
		t.Fatal(m.panel.Alerts)
	}
	m.evaluate(report{At: r.At.Add(time.Minute), Redis: true}, false)
	if len(m.panel.Alerts) != 0 || len(m.since) != 0 {
		t.Fatal("alerts did not clear")
	}
}
