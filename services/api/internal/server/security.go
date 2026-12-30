package server

import (
	"context"
	"github.com/redis/go-redis/v9"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const limited = failure("RATE_LIMITED")

func validOrigin(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Hostname() != "" && raw == u.Scheme+"://"+u.Host && (u.Scheme == "https" || u.Scheme == "http" && u.Hostname() == "localhost")
}

func (s *Server) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("X-Frame-Options", "DENY")
		ws := strings.Replace(s.origin, "http", "ws", 1)
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' "+ws+"; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
		if strings.HasPrefix(s.origin, "https://") {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/"):
			h.Set("Cache-Control", "no-store")
			if r.Header.Get("Origin") != "" && r.Header.Get("Origin") != s.origin {
				reject(w, failure("ORIGIN_DENIED"))
				return
			}
		case strings.HasPrefix(r.URL.Path, "/_expo/static/"):
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		default:
			h.Set("Cache-Control", "no-cache")
		}
		next.ServeHTTP(w, r)
	})
}

// Fixed 60-second windows. No forwarded addresses from untrusted clients.
func (s *Server) limit(ctx context.Context, r *http.Request, sid, op string) error {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = "unknown"
	}
	network := s.digest("network/" + host)
	type bucket struct {
		key string
		max int64
	}
	var buckets []bucket
	switch op {
	case "session":
		buckets = []bucket{{network, 180}}
	case "join":
		buckets = []bucket{{network, 120}, {sid, 30}}
	case "create":
		buckets = []bucket{{network, 120}, {sid, 10}}
	case "action", "start":
		buckets = []bucket{{sid, 120}}
	case "stream":
		buckets = []bucket{{sid, 30}}
	default:
		buckets = []bucket{{sid, 300}}
	}
	if op != "session" {
		if sid == "" {
			return expired
		}
		n, err := s.db.Exists(ctx, prefix+"session:"+sid).Result()
		if err != nil {
			return unavailable
		}
		if n == 0 {
			return expired
		}
	}
	p := s.db.TxPipeline()
	counts := make([]*redis.IntCmd, len(buckets))
	for i, b := range buckets {
		key := prefix + "rate:" + op + ":" + b.key
		counts[i] = p.Incr(ctx, key)
		p.ExpireNX(ctx, key, time.Minute)
	}
	if _, err = p.Exec(ctx); err != nil {
		return unavailable
	}
	for i, b := range buckets {
		if counts[i].Val() > b.max {
			return limited
		}
	}
	return nil
}

func (s *Server) acquire(sid string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.connections[sid] >= 3 {
		return false
	}
	s.connections[sid]++
	return true
}
func (s *Server) release(sid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.connections[sid]--
	if s.connections[sid] == 0 {
		delete(s.connections, sid)
	}
}
