package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"kyra/internal/catalog"

	guuid "github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

const soakSeats = 6

type soakHarness struct {
	s     *Server
	http  *httptest.Server
	short bool
}

type soakReply struct {
	RoomID, Code string
	Revision     int
}

// Exercise the real HTTP and WS handlers. Only the last client intentionally
// stops consuming snapshots. Never copy response bodies into test failures.
func (h soakHarness) cycle(t *testing.T, index int, sampleActive func()) time.Time {
	t.Helper()
	var cookies [soakSeats]*http.Cookie
	var sockets [soakSeats]*websocket.Conn
	defer func() {
		for _, ws := range sockets {
			if ws != nil {
				ws.Close()
			}
		}
	}()
	post := func(i int, path string, body any) soakReply {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), "POST", h.http.URL+"/api/v1/"+path, bytes.NewReader(encode(body)))
		if err != nil {
			t.Fatal("request setup failed")
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", h.s.origin)
		req.Header.Set("Idempotency-Key", guuid.NewString())
		if cookies[i] != nil {
			req.AddCookie(cookies[i])
		}
		res, err := h.http.Client().Do(req)
		if err != nil {
			t.Fatal("HTTP transport failed")
		}
		defer res.Body.Close()
		var out soakReply
		if res.StatusCode >= 300 || json.NewDecoder(res.Body).Decode(&out) != nil {
			t.Fatalf("synthetic request failed (HTTP %d)", res.StatusCode)
		}
		if path == "sessions" {
			if len(res.Cookies()) != 1 {
				t.Fatal("missing synthetic session")
			}
			cookies[i] = res.Cookies()[0]
		}
		return out
	}
	var room soakReply
	for i := range soakSeats {
		post(i, "sessions", struct{}{})
		if i == 0 {
			// Smoke uses the production earlier-session-deadline rule. Never
			// shorten room keys or run this against an operator-supplied URL.
			if h.short {
				key := prefix + "session:" + h.s.digest(cookies[0].Value)
				if !h.s.db.PExpire(t.Context(), key, 8*time.Second).Val() {
					t.Fatal("cannot set smoke session cap")
				}
			}
			room = post(i, "rooms", map[string]any{"displayName": "Host", "game": "undercover", "wordLocale": []string{"en", "id"}[index%2], "mrWhite": index%2 == 1})
		} else {
			post(i, "rooms/join", map[string]string{"displayName": fmt.Sprintf("Seat%d", i+1), "code": room.Code})
		}
	}
	path := "rooms/" + room.RoomID
	revision := post(0, path+"/start", map[string]int{"expectedRevision": soakSeats}).Revision
	dial := func(i int) {
		d := websocket.Dialer{Subprotocols: []string{"kyra.v1"}, HandshakeTimeout: 4 * time.Second}
		ws, _, err := d.Dial("ws"+strings.TrimPrefix(h.http.URL, "http")+"/api/v1/"+path+"/stream", http.Header{"Cookie": {cookies[i].String()}, "Origin": {h.s.origin}})
		if err != nil {
			t.Fatal("stream admission failed")
		}
		sockets[i] = ws
	}
	read := func(i int) view {
		t.Helper()
		ws := sockets[i]
		ws.SetReadDeadline(time.Now().Add(5 * time.Second))
		var v view
		for {
			var f struct {
				Type string
				Data json.RawMessage
			}
			if ws.ReadJSON(&f) != nil {
				t.Fatal("snapshot convergence failed")
			}
			switch f.Type {
			case "room.snapshot":
				v = view{}
				if json.Unmarshal(f.Data, &v) != nil || v.ID != room.RoomID {
					t.Fatal("invalid public snapshot")
				}
			case "self.snapshot":
				var me self
				if json.Unmarshal(f.Data, &me) != nil || me.Seat != i+1 || me.ID != room.RoomID || me.Rev != v.Rev {
					t.Fatal("mismatched private snapshot")
				}
				if me.Rev == revision {
					return v
				}
			}
		}
	}
	for i := range sockets {
		dial(i)
		read(i)
	}
	sampleActive()
	action := func(i int, kind string, target int) {
		t.Helper()
		input := map[string]any{"type": kind, "expectedRevision": revision}
		if target != 0 {
			input["targetSeat"] = target
		}
		if kind == "clue" {
			input["text"] = "example"
		}
		if post(i, path+"/actions", input).Revision != revision+1 {
			t.Fatal("revision discontinuity")
		}
		revision++
	}
	var last view
	for round := 1; round <= 2; round++ {
		action(round-1, "transfer", round+1)
		sockets[round-1].Close()
		dial(round - 1)
		if read(round-1).Host != round+1 {
			t.Fatal("host transfer lost on reconnect")
		}
		for i := range sockets {
			action(i, "clue", 0)
		}
		action(round, "advance", 0)
		for ballot := range 2 {
			// Circular ballots tie every active seat, including the revote.
			for i := range sockets {
				action(i, "vote", (i+1)%soakSeats+1)
			}
			for i := range soakSeats - 1 {
				last = read(i)
				if last.Game == nil || ballot == 0 && last.Game.Phase != "revote" || ballot == 1 && (last.Game.Phase != "clues" || last.Game.Round != round+1 || len(last.Game.Reveals) != 0) {
					t.Fatal("double tie did not advance without elimination")
				}
			}
			if !h.short {
				time.Sleep(5 * time.Second)
			}
		}
	}
	if slow := read(soakSeats - 1); slow.Game == nil || slow.Game.Round != 3 || slow.Host != 3 {
		t.Fatal("slow reader did not catch up")
	}
	ctx := t.Context()
	if !h.short && time.Until(last.Expiry) < 29*time.Minute {
		t.Fatal("unexpectedly short inactivity window")
	}
	for _, key := range []string{prefix + "room:" + room.RoomID, prefix + "code:" + room.Code, secretKey(room.RoomID)} {
		deadline, err := h.s.db.PExpireTime(ctx, key).Result()
		if err != nil || deadline.Milliseconds() != last.Expiry.UnixMilli() {
			t.Fatal("room TTL mismatch")
		}
	}
	score, err := h.s.db.ZScore(ctx, deadlines, room.RoomID).Result()
	if err != nil || int64(score) != last.Expiry.UnixMilli() {
		t.Fatal("room deadline missing")
	}
	return last.Expiry
}

func (h soakHarness) connections() (int, int) {
	h.s.mu.Lock()
	defer h.s.mu.Unlock()
	total := 0
	for _, n := range h.s.connections {
		total += n
	}
	subscriptions := 0
	for _, listeners := range h.s.subs {
		subscriptions += len(listeners)
	}
	return total, subscriptions
}

// Count all room-owned key families, including keys missing from the index.
// Sessions and receipts have separate 24-hour and one-hour lifetimes.
func countRoomKeys(t *testing.T, db *redis.Client) int {
	t.Helper()
	var cursor uint64
	count := 0
	for {
		keys, next, err := db.Scan(t.Context(), cursor, prefix+"*", 512).Result()
		if err != nil {
			t.Fatal("cleanup scan failed")
		}
		for _, key := range keys {
			family, _, _ := strings.Cut(strings.TrimPrefix(key, prefix), ":")
			switch family {
			case "room", "code", "secret", "presence", "absent":
				count++
			}
		}
		if next == 0 {
			return count
		}
		cursor = next
	}
}

type soakPoint struct {
	At     time.Time
	Cycles int
	Phase  string
	soakResources
}

type soakResources struct {
	Sockets, Subscriptions, Goroutines  int
	HeapBytes, RedisBytes, IndexedRooms int64
}

func (h soakHarness) measure(t *testing.T, cycles int, phase string) soakPoint {
	t.Helper()
	h.s.sample(t.Context())
	r := h.s.stats.panel
	if !r.Redis || r.Memory <= 0 || r.Overdue >= 5 || r.Errors != 0 {
		t.Fatal("Redis, HTTP or cleanup health check failed")
	}
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	sockets, subs := h.connections()
	return soakPoint{r.At, cycles, phase, soakResources{sockets, subs, runtime.NumGoroutine(), int64(m.HeapAlloc), r.Memory, r.Rooms}}
}

type soakResult struct {
	Mode, Revision, Status string
	Start, End             soakPoint
	Peak                   soakResources
	Baseline               *soakComparison `json:",omitempty"`
	RemainingRoomKeys      int
}

type soakComparison struct {
	Revision                                string
	PeakHeapDeltaBytes, PeakRedisDeltaBytes int64
	EndHeapDeltaBytes, EndRedisDeltaBytes   int64
	EndGoroutineDelta, PeakSocketDelta      int
}

func (r *soakResult) observe(p soakPoint) {
	r.End = p
	r.Peak.HeapBytes = max(r.Peak.HeapBytes, p.HeapBytes)
	r.Peak.RedisBytes = max(r.Peak.RedisBytes, p.RedisBytes)
	r.Peak.IndexedRooms = max(r.Peak.IndexedRooms, p.IndexedRooms)
	r.Peak.Goroutines = max(r.Peak.Goroutines, p.Goroutines)
	r.Peak.Sockets = max(r.Peak.Sockets, p.Sockets)
	r.Peak.Subscriptions = max(r.Peak.Subscriptions, p.Subscriptions)
}

func TestRoomSoak(t *testing.T) {
	mode := os.Getenv("KYRA_SOAK_MODE")
	if mode != "soak" && mode != "soak-smoke" {
		t.Skip("make soak or make soak-smoke")
	}
	dir := os.Getenv("KYRA_SOAK_DIR")
	socket := os.Getenv("KYRA_SOAK_SOCKET")
	if dir == "" || !filepath.IsAbs(socket) {
		t.Fatal("use scripts/run.sh")
	}
	db := redis.NewClient(&redis.Options{Network: "unix", Addr: socket, MaxRetries: -1})
	defer db.Close()
	if n, err := db.DBSize(t.Context()).Result(); err != nil || n != 0 {
		t.Fatal("expected empty disposable Redis")
	}
	packs, err := catalog.Load()
	if err != nil {
		t.Fatal("catalog unavailable")
	}
	s := New(db, "https://soak.test", []byte(id()), PackDeal(packs))
	h := soakHarness{s, httptest.NewServer(s.Handler(t.TempDir())), mode == "soak-smoke"}
	defer h.http.Close()
	h.http.Client().Timeout = 6 * time.Second
	defer h.http.Client().CloseIdleConnections()
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.DiscardHandler))
	defer slog.SetDefault(previous)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.sweep(ctx)
	}()
	defer func() { cancel(); <-done }()

	var baseline soakResult
	if path := os.Getenv("SOAK_BASELINE"); path != "" {
		raw, err := os.ReadFile(path)
		if err != nil || json.Unmarshal(raw, &baseline) != nil || baseline.Mode != mode || baseline.Status != "pass" ||
			baseline.Revision == "" || baseline.RemainingRoomKeys != 0 || baseline.Peak.Sockets != soakSeats || baseline.End.Sockets != 0 {
			t.Fatal("expected a passing baseline from the same soak mode")
		}
	}
	f, err := os.Create(filepath.Join(dir, "trend.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	out := json.NewEncoder(f)
	result := soakResult{Mode: mode, Revision: os.Getenv("KYRA_SOAK_REVISION"), Status: "running", RemainingRoomKeys: -1}
	write := func() {
		raw, _ := json.MarshalIndent(result, "", "  ")
		summary := filepath.Join(dir, "summary.json")
		if os.WriteFile(summary+".tmp", raw, 0600) != nil || os.Rename(summary+".tmp", summary) != nil {
			t.Error("summary write failed")
		}
	}
	write()
	defer func() {
		if t.Failed() {
			result.Status = "failed"
		}
		write()
	}()
	record := func(n int, phase string) soakPoint {
		p := h.measure(t, n, phase)
		if out.Encode(p) != nil {
			t.Fatal("trend write failed")
		}
		result.observe(p)
		expected := 0
		if phase == "connected" {
			expected = soakSeats
		}
		if p.Sockets != expected || p.Subscriptions != expected {
			t.Fatal("unexpected socket or subscription count")
		}
		write()
		return p
	}
	result.Start = record(0, "baseline")
	cycles, interval := 240, time.Minute
	if h.short {
		cycles, interval = 3, time.Second
	}
	start := time.Now()
	var expiry time.Time
	for i := range cycles {
		if !h.short && time.Since(start) > time.Duration(i+1)*interval {
			t.Fatal("missed a full minute of traffic")
		}
		expiry = h.cycle(t, i, func() { record(i, "connected") })
		until := time.Now().Add(5 * time.Second)
		for {
			n, subs := h.connections()
			if n == 0 && subs == 0 {
				break
			}
			if time.Now().After(until) {
				t.Fatal("socket cleanup timeout")
			}
			time.Sleep(20 * time.Millisecond)
		}
		record(i+1, "disconnected")
		time.Sleep(time.Until(start.Add(time.Duration(i+1) * interval)))
	}
	t.Logf("%d rooms, %d ties, %d transfers and reconnects, draining through final expiry", cycles, cycles*4, cycles*2)
	for {
		p := record(cycles, "draining")
		if !p.At.Before(expiry) && p.IndexedRooms == 0 {
			break
		}
		if p.At.After(expiry.Add(5 * time.Second)) {
			t.Fatal("deadline cleanup timeout")
		}
		time.Sleep(min(interval, max(250*time.Millisecond, time.Until(expiry))))
	}
	result.RemainingRoomKeys = countRoomKeys(t, db)
	if result.RemainingRoomKeys != 0 {
		t.Fatal("orphan room keys")
	}
	result.Status = "pass"
	t.Logf("post-GC heap delta %+d B, Redis delta %+d B, remaining room keys %d, sockets %d", result.End.HeapBytes-result.Start.HeapBytes, result.End.RedisBytes-result.Start.RedisBytes, result.RemainingRoomKeys, result.End.Sockets)
	if baseline.Status == "pass" {
		result.Baseline = &soakComparison{
			Revision:            baseline.Revision,
			PeakHeapDeltaBytes:  result.Peak.HeapBytes - baseline.Peak.HeapBytes,
			PeakRedisDeltaBytes: result.Peak.RedisBytes - baseline.Peak.RedisBytes,
			EndHeapDeltaBytes:   result.End.HeapBytes - baseline.End.HeapBytes,
			EndRedisDeltaBytes:  result.End.RedisBytes - baseline.End.RedisBytes,
			EndGoroutineDelta:   result.End.Goroutines - baseline.End.Goroutines,
			PeakSocketDelta:     result.Peak.Sockets - baseline.Peak.Sockets,
		}
		t.Logf("vs %s peak heap %+d B, peak Redis %+d B, final goroutines %+d", baseline.Revision, result.Baseline.PeakHeapDeltaBytes, result.Baseline.PeakRedisDeltaBytes, result.Baseline.EndGoroutineDelta)
	}
}
