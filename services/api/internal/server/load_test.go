package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	guuid "github.com/google/uuid"
	"github.com/gorilla/websocket"
)

// A synthetic loopback-only journey. It runs against the production binary in
// its own disposable Redis environment, with normal auth and throttles.
func TestLocalLoad(t *testing.T) {
	if os.Getenv("KYRA_LOCAL_LOAD") != "1" {
		t.Skip("make load")
	}
	const origin = "http://localhost:18083"
	const rooms = 5
	var mu sync.Mutex
	var durations []time.Duration
	var retries int
	var sockets []*websocket.Conn
	defer func() {
		for _, ws := range sockets {
			ws.Close()
		}
	}()
	type client struct {
		auth *http.Cookie
		ws   *websocket.Conn
	}
	type reply struct {
		Code, RoomID string
		Revision     int
		Error        struct {
			Code            string
			CurrentRevision int
		}
	}
	httpClient := http.Client{Timeout: 6 * time.Second}
	post := func(c *client, route string, data any) (reply, error) {
		req, _ := http.NewRequest("POST", origin+"/api/v1/"+route, bytes.NewReader(encode(data)))
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", guuid.NewString())
		if c.auth != nil {
			req.AddCookie(c.auth)
		}
		start := time.Now()
		res, err := httpClient.Do(req)
		if err != nil {
			return reply{}, fmt.Errorf("transport failed")
		}
		defer res.Body.Close()
		var r reply
		if json.NewDecoder(res.Body).Decode(&r) != nil {
			return r, fmt.Errorf("invalid response")
		}
		if res.StatusCode >= 400 {
			return r, fmt.Errorf("HTTP %d %s", res.StatusCode, r.Error.Code)
		}
		if route == "sessions" {
			c.auth = res.Cookies()[0]
		}
		mu.Lock()
		durations = append(durations, time.Since(start))
		mu.Unlock()
		return r, nil
	}
	must := func(c *client, path string, body any) reply {
		r, err := post(c, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	dial := func(c *client, path string) {
		d := websocket.Dialer{Subprotocols: []string{"kyra.v1"}, HandshakeTimeout: 4 * time.Second}
		ws, _, err := d.Dial("ws://localhost:18083/api/v1/"+path+"/stream", http.Header{"Cookie": []string{c.auth.String()}, "Origin": []string{origin}})
		if err != nil {
			t.Fatal("socket admission failed")
		}
		sockets = append(sockets, ws)
		c.ws = ws
	}
	var players [rooms][12]client
	var paths [rooms]string
	for i := range players {
		seats := players[i][:]
		var invitation string
		for j := range seats {
			c := &seats[j]
			must(c, "sessions", struct{}{})
			if j == 0 {
				r := must(c, "rooms", map[string]any{"game": "undercover", "wordLocale": []string{"en", "id"}[i%2], "mrWhite": false, "displayName": "Host"})
				invitation = r.Code
				paths[i] = "rooms/" + r.RoomID
			} else {
				must(c, "rooms/join", map[string]any{"code": invitation, "displayName": fmt.Sprintf("Guest%d", j)})
			}
			dial(c, paths[i])
		}
		must(&seats[0], paths[i]+"/start", map[string]int{"expectedRevision": 12})
	}
	// Leave readers paused through the burst. Require the final paired snapshot
	// even after dropping and replacing ten percent of the connections.
	for n := 0; n < rooms*12; n += 10 {
		c := &players[n/12][n%12]
		c.ws.Close()
		dial(c, paths[n/12])
	}
	for j := range 12 {
		for i := range players {
			must(&players[i][j], paths[i]+"/actions", map[string]any{"type": "clue", "text": "example", "expectedRevision": 13 + j})
		}
	}
	for i := range players {
		must(&players[i][0], paths[i]+"/actions", map[string]any{"type": "advance", "expectedRevision": 25})
	}
	var wg sync.WaitGroup
	for i := range players {
		for j := range players[i] {
			wg.Go(func() {
				target := 1
				if j == 0 {
					target = 2
				}
				for revision := 26; revision < 38; {
					r, err := post(&players[i][j], paths[i]+"/actions", map[string]any{"type": "vote", "targetSeat": target, "expectedRevision": revision})
					if err == nil {
						return
					}
					if r.Error.Code != "STALE_REVISION" || r.Error.CurrentRevision <= revision {
						t.Error(err)
						return
					}
					revision = r.Error.CurrentRevision
					mu.Lock()
					retries++
					mu.Unlock()
				}
				t.Error("vote lost")
			})
		}
	}
	wg.Wait()
	for i := range players {
		for j := range players[i] {
			ws := players[i][j].ws
			ws.SetReadDeadline(time.Now().Add(4 * time.Second))
			public := false
			for {
				var frame struct {
					Type string
					Data json.RawMessage
				}
				if ws.ReadJSON(&frame) != nil {
					t.Fatal("socket failed to converge")
				}
				var data struct{ Revision, Seat int }
				if json.Unmarshal(frame.Data, &data) != nil {
					t.Fatal("bad frame")
				}
				if frame.Type == "self.snapshot" {
					if data.Seat != j+1 {
						t.Fatal("seat mismatch")
					}
					if data.Revision == 38 && public {
						break
					}
				} else {
					for _, field := range []string{"card", "word", "votes", "targetSeat"} {
						if bytes.Contains(frame.Data, []byte("\""+field+"\":")) {
							t.Fatal("private field")
						}
					}
					if frame.Type == "room.snapshot" && data.Revision == 38 {
						public = true
					}
				}
			}
		}
	}
	slices.Sort(durations)
	p95 := durations[int(math.Ceil(.95*float64(len(durations))))-1]
	t.Logf("%d rooms, %d sockets, 10%% reconnects, %d accepted writes, %d stale retries, p95 %s", rooms, len(players)*12, len(durations), retries, p95)
	if p95 > 300*time.Millisecond {
		t.Error("local latency target missed")
	}
}
