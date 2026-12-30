package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"

	"mime"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/redis/go-redis/v9"
)

type Server struct {
	db          *redis.Client
	connections map[string]int
	stop        chan struct{}
	stats       monitor
	autoKey     bool
	origin      string
	key         []byte
	deal        DealSource
	newCode     func() string
	mu          sync.Mutex
	subs        map[string]map[chan struct{}]bool
}

func New(db *redis.Client, origin string, key []byte, deal DealSource) *Server {
	return &Server{connections: map[string]int{}, stop: make(chan struct{}), db: db, origin: origin, key: key, deal: deal, newCode: code, subs: make(map[string]map[chan struct{}]bool)}
}

var uuid = regexp.MustCompile("^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$")
var roomID = regexp.MustCompile("^r_[0-9a-f]{32}$")

func (s *Server) Handler(web string) http.Handler {
	mux := http.NewServeMux()
	for path, op := range map[string]string{
		"POST /rooms/{id}/actions": "action",
		"POST /sessions":           "session", "POST /rooms": "create", "POST /rooms/join": "join", "POST /rooms/{id}/start": "start",
		"GET /rooms/{id}": "room", "GET /rooms/{id}/self": "self", "GET /rooms/{id}/stream": "stream",
		"GET /health/live": "live", "GET /health/ready": "ready",
	} {
		method, route, _ := strings.Cut(path, " ")
		mux.HandleFunc(method+" /api/v1"+route, func(w http.ResponseWriter, r *http.Request) {
			started := time.Now()
			ctx, finish := operation(r.Context(), op)
			r = r.WithContext(ctx)
			w.Header().Set("Cache-Control", "no-store")
			err := s.handle(w, r, op)
			result := "ok"
			if err != nil {
				result = reject(w, err)
			}
			if r.Method == "POST" {
				s.stats.record(started, false, result == string(unavailable))
			}
			finish(result)
		})
	}
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { http.NotFound(w, r) })
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/peek.svg", http.StatusFound) })
	mux.Handle("/", http.FileServer(http.Dir(web)))
	return s.protect(mux)
}
func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(encode(v))
}
func reject(w http.ResponseWriter, err error) string {
	var f failure
	if !errors.As(err, &f) {
		f = unavailable
	}
	status := map[failure]int{limited: 429, expired: 401, missing: 404, "ROOM_EXPIRED": 410, "FORBIDDEN": 403, "ORIGIN_DENIED": 403, "INVALID_INPUT": 400, "TOO_LARGE": 413, "JSON_REQUIRED": 415, "PLAYER_COUNT": 422, "INVALID_TARGET": 422, "INVALID_CLUE": 422, "INVALID_GUESS": 422, unavailable: 503}[f]
	if status == 0 {
		status = 409
	}
	if status == 429 {
		w.Header().Set("Retry-After", "60")
	}
	if status == 503 {
		w.Header().Set("Retry-After", "1")
	}
	detail := map[string]any{"code": f, "retryable": status == 503 || status == 429}
	var stale staleRevision
	if errors.As(err, &stale) {
		detail["currentRevision"] = int(stale)
	}
	send(w, status, map[string]any{"v": 1, "error": detail, "requestId": "req_" + id()})
	return string(f)
}
func parse(r *http.Request, op string) (intent, error) {
	var in intent
	invalid := failure("INVALID_INPUT")
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return in, failure("JSON_REQUIRED")
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 4097))
	if err != nil || !utf8.Valid(b) {
		return in, invalid
	}
	if len(b) > 4096 {
		return in, failure("TOO_LARGE")
	}
	// Decode exact v1 request keys, rejecting duplicate and unknown fields.
	fields := map[string]map[string]any{
		"session": {},
		"create":  {"displayName": &in.Name, "game": &in.Settings.Game, "wordLocale": &in.Settings.Locale, "mrWhite": &in.Settings.White, "categories": &in.Settings.Categories},
		"join":    {"displayName": &in.Name, "code": &in.Code},
		"start":   {"expectedRevision": &in.Revision},
	}[op]
	if op == "action" {
		var tag struct {
			Type string `json:"type"`
		}
		if json.Unmarshal(b, &tag) != nil {
			return in, invalid
		}
		fields = map[string]any{"expectedRevision": &in.Revision, "type": &in.Kind}
		switch tag.Type {
		case "vote", "transfer":
			fields["targetSeat"] = &in.Target
		case "guess", "clue":
			fields["text"] = &in.Text
		case "advance", "passGuess", "leave":
		default:
			return in, invalid
		}
	}
	d := json.NewDecoder(bytes.NewReader(b))
	if t, _ := d.Token(); t != json.Delim('{') {
		return in, invalid
	}
	for d.More() {
		k, err := d.Token()
		if err != nil {
			return in, invalid
		}
		key, ok := k.(string)
		if !ok || fields[key] == nil {
			return in, invalid
		}
		var raw json.RawMessage
		if d.Decode(&raw) != nil || string(raw) == "null" || json.Unmarshal(raw, fields[key]) != nil {
			return in, invalid
		}
		delete(fields, key)
	}
	// An omitted selection preserves the v1 all-categories default.
	if op == "create" {
		delete(fields, "categories")
	}
	if t, _ := d.Token(); t != json.Delim('}') || len(fields) != 0 {
		return in, invalid
	}
	if _, err = d.Token(); err != io.EOF {
		return in, invalid
	}
	if op == "create" || op == "join" {
		in.Name = name(in.Name)
		if in.Name == "" {
			return in, invalid
		}
	}
	if op == "create" && (in.Settings.Game != "undercover" || (in.Settings.Locale != "en" && in.Settings.Locale != "id")) {
		return in, invalid
	}
	if (op == "start" || op == "action") && in.Revision < 1 {
		return in, invalid
	}
	if op == "join" {
		in.Code = strings.ToUpper(strings.TrimSpace(in.Code))
		if len(in.Code) != 6 || strings.Trim(in.Code, alphabet) != "" {
			return in, invalid
		}
	}
	return in, nil
}
func (s *Server) handle(w http.ResponseWriter, r *http.Request, op string) error {
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	if op == "live" || op == "ready" {
		if op == "ready" && !s.ready(ctx) {
			return unavailable
		}
		send(w, 200, map[string]string{"status": "ok"})
		return nil
	}
	var sid string
	if c, err := r.Cookie(cookie); err == nil && len(c.Value) == 64 {
		sid = s.digest(c.Value)
	}
	rid := r.PathValue("id")
	if rid != "" && !roomID.MatchString(rid) {
		return missing
	}
	if (r.Method == "POST" || op == "stream") && r.Header.Get("Origin") != s.origin {
		return failure("ORIGIN_DENIED")
	}
	key := strings.ToLower(r.Header.Get("Idempotency-Key"))
	if r.Method == "POST" && !uuid.MatchString(key) {
		return failure("INVALID_INPUT")
	}
	if err := s.limit(ctx, r, sid, op); err != nil {
		return err
	}
	if r.Method == "POST" {
		in, err := parse(r, op)
		if err != nil {
			return err
		}
		if op == "session" {
			a, err := s.identity(ctx, sid)
			if errors.Is(err, expired) {
				if s.autoKey && !s.ready(ctx) {
					return unavailable
				}
				raw := id() + id()
				sid = s.digest(raw)
				if err = s.db.Set(ctx, prefix+"session:"+sid, encode(session{}), sessionLifetime).Err(); err != nil {
					return err
				}
				http.SetCookie(w, &http.Cookie{Name: cookie, Value: raw, MaxAge: int(sessionLifetime.Seconds()), Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, Path: "/"})
			} else if err != nil {
				return err
			}
			var active, seat any
			if a.ID != "" {
				_, _, err := s.read(ctx, sid, a.ID)
				if err == nil {
					active = a.ID
					seat = a.Seat
				} else if !errors.Is(err, failure("ROOM_EXPIRED")) {
					return err
				}
			}
			ttl, err := s.db.PTTL(ctx, prefix+"session:"+sid).Result()
			if err != nil {
				return err
			}
			if ttl <= 0 {
				return expired
			}
			send(w, 200, map[string]any{"v": 1, "roomId": active, "seat": seat, "idleSeconds": int((ttl + time.Second - 1) / time.Second)})
			return nil
		}
		if sid == "" {
			return expired
		}
		receipt, err := s.commit(ctx, sid, key, op, rid, in)
		if err != nil {
			return err
		}
		send(w, receipt.Status, receipt.Body)
		return nil
	}
	v, me, err := s.read(ctx, sid, rid)
	if err != nil {
		return err
	}
	switch op {
	case "room":
		send(w, 200, v)
	case "self":
		send(w, 200, me)
	case "stream":
		return s.stream(w, r, sid, rid)
	}
	return nil
}
