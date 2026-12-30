package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestHeartbeatRepairsMissedHintAndRevokesExpiredSession(t *testing.T) {
	s := testServer(t)
	ctx := t.Context()
	raw := id() + id()
	sid := s.digest(raw)
	if err := s.db.Set(ctx, prefix+"session:"+sid, encode(session{}), time.Hour).Err(); err != nil {
		t.Fatal(err)
	}
	if _, err := s.commit(ctx, sid, id(), "create", "", intent{Name: "Host", Settings: settings{Game: "undercover", Locale: "en", White: false}}); err != nil {
		t.Fatal(err)
	}
	a, _ := s.identity(ctx, sid)
	v, _, err := s.read(ctx, sid, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.Handler("."))
	defer srv.Close()
	dial := websocket.Dialer{Subprotocols: []string{"kyra.v1"}}
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/api/v1/rooms/" + a.ID + "/stream"
	headers := http.Header{"Origin": []string{s.origin}, "Cookie": []string{cookie + "=" + raw}}
	conn, _, err := dial.Dial(url, headers)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetReadDeadline(time.Now().Add(4 * time.Second))
	read := func(kind string) {
		t.Helper()
		var frame struct {
			Type string
			Data struct{ Revision int }
		}
		if err := conn.ReadJSON(&frame); err != nil || frame.Type != kind {
			t.Fatal("missing frame", kind, err)
		}
		if frame.Data.Revision > 0 && frame.Data.Revision != v.Rev {
			t.Fatal("wrong revision")
		}
	}
	read("room.snapshot")
	read("self.snapshot")
	read("presence.snapshot")
	// A different registry simulates a successful write with a lost notification.
	other := New(s.db, s.origin, s.key, s.deal)
	join(t, other, v, "Guest")
	v.Rev++
	if err := conn.WriteMessage(websocket.TextMessage, []byte(`{"v":1,"type":"ping"}`)); err != nil {
		t.Fatal(err)
	}
	read("pong")
	read("room.snapshot")
	read("self.snapshot")
	s.db.Del(ctx, prefix+"session:"+sid)
	s.publish(a.ID)
	_, _, err = conn.ReadMessage()
	if !websocket.IsCloseError(err, 4401) {
		t.Fatal("session still allowed", err)
	}
}
