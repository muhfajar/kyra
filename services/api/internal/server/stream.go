package server

import (
	"context"
	"errors"
	"github.com/gorilla/websocket"
	"net/http"
	"slices"
	"strconv"
	"time"
)

// A slow reader holds at most one dirty bit. No card or session travels on the bus.
func (s *Server) publish(rid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.subs[rid] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
func (s *Server) stream(w http.ResponseWriter, r *http.Request, sid, rid string) error {
	if !slices.Contains(websocket.Subprotocols(r), "kyra.v1") {
		return failure("INVALID_INPUT")
	}
	if !s.acquire(sid) {
		return limited
	}
	defer s.release(sid)
	upgrade := websocket.Upgrader{Subprotocols: []string{"kyra.v1"}, CheckOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == s.origin }}
	conn, err := upgrade.Upgrade(w, r, nil)
	if err != nil {
		return nil
	}
	defer conn.Close()
	sockets.Add(r.Context(), 1)
	defer sockets.Add(r.Context(), -1)
	connection := ""
	defer func() {
		if connection != "" {
			ctx, cancel := context.WithTimeout(context.Background(), time.Second)
			defer cancel()
			s.db.ZRem(ctx, leaseKey(rid), connection)
			s.publish(rid)
		}
	}()
	dirty := make(chan struct{}, 1)
	s.mu.Lock()
	if s.subs[rid] == nil {
		s.subs[rid] = map[chan struct{}]bool{}
	}
	s.subs[rid][dirty] = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.subs[rid], dirty)
		if len(s.subs[rid]) == 0 {
			delete(s.subs, rid)
		}
		s.mu.Unlock()
	}()
	done := make(chan struct{})
	ping := make(chan struct{}, 1)
	go func() {
		defer close(done)
		conn.SetReadLimit(256)
		var lastPing time.Time
		for {
			conn.SetReadDeadline(time.Now().Add(50 * time.Second))
			kind, data, err := conn.ReadMessage()
			if err != nil {
				return
			}
			if time.Since(lastPing) < 250*time.Millisecond || kind != websocket.TextMessage || string(data) != `{"v":1,"type":"ping"}` {
				conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1008, ""), time.Now().Add(time.Second))
				return
			}
			select {
			case ping <- struct{}{}:
				lastPing = time.Now()
			default:
			}
		}
	}()
	var previous []int
	last := 0
	pong := false
	for {
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		v, me, err := s.read(ctx, sid, rid)
		if err == nil && (connection == "" || pong) {
			first := connection == ""
			if first {
				connection = strconv.Itoa(me.Seat) + ":" + id()
			}
			err = s.renew(ctx, v, connection)
			if first {
				s.publish(rid)
			}
		}
		var online []int
		if err == nil {
			now, e := s.db.Time(ctx).Result()
			if e != nil {
				err = e
			} else {
				online, err = onlineSeats(ctx, s.db, rid, now)
			}
			online = slices.DeleteFunc(online, func(seat int) bool { return !hasMember(&v, seat) })
		}
		cancel()
		if err != nil {
			code := 1013
			switch {
			case errors.Is(err, expired):
				code = 4401
			case errors.Is(err, missing):
				code = 4403
			case errors.Is(err, failure("ROOM_EXPIRED")):
				code = 4410
			}
			conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, ""), time.Now().Add(time.Second))
			return nil
		}
		conn.SetWriteDeadline(time.Now().Add(4 * time.Second))
		write := func(data any) error {
			started := time.Now()
			err := conn.WriteJSON(data)
			s.stats.record(started, true, err != nil)
			if err != nil {
				events.Add(r.Context(), 1, deliveryEvent)
			}
			return err
		}
		if pong && write(map[string]any{"v": 1, "type": "pong"}) != nil {
			return nil
		}
		if v.Rev > last {
			if write(map[string]any{"v": 1, "type": "room.snapshot", "data": v}) != nil {
				return nil
			}
			if write(map[string]any{"v": 1, "type": "self.snapshot", "data": me}) != nil {
				return nil
			}
			last = v.Rev
		}
		if previous == nil || !slices.Equal(previous, online) {
			if write(map[string]any{"v": 1, "type": "presence.snapshot", "data": map[string]any{"roomId": rid, "onlineSeats": online}}) != nil {
				return nil
			}
			previous = online
		}
		pong = false
		select {
		case <-s.stop:
			conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1012, ""), time.Now().Add(time.Second))
			return nil
		case <-done:
			return nil
		case <-dirty:
		case <-ping:
			pong = true
		}
	}
}
