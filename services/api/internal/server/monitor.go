package server

import (
	"context"
	"html/template"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var telemetryFailure atomic.Int64
var bounds = [...]int64{10, 25, 50, 100, 200, 300, 500, 750, 1000, 2000, 4000, 15000}

type sample struct {
	total, failed int
	bins          [len(bounds)]int
}

func (s *sample) add(ms int64, failed bool) {
	s.total++
	if failed {
		s.failed++
	}
	for i, b := range bounds {
		if ms <= b || i == len(bounds)-1 {
			s.bins[i]++
			return
		}
	}
}
func (s sample) p95() int64 {
	if s.total == 0 {
		return 0
	}
	n := 0
	for i, v := range s.bins {
		n += v
		if n*100 >= 95*s.total {
			return bounds[i]
		}
	}
	return 0
}

type monitor struct {
	mu       sync.Mutex
	http, ws sample
	since    map[string]time.Time
	panel    report
}
type report struct {
	At                                                time.Time
	Writes, Errors, Frames, FailedFrames, Connections int
	WriteP95, FrameP95, Rooms, Overdue, Memory, Limit int64
	Redis                                             bool
	Alerts                                            []string
}

func (m *monitor) record(start time.Time, socket, failed bool) {
	ms := time.Since(start).Milliseconds()
	m.mu.Lock()
	defer m.mu.Unlock()
	if socket {
		m.ws.add(ms, failed)
	} else {
		m.http.add(ms, failed)
	}
}

// Only completed intervals are evaluated. Every sustained sample must meet its floor.
func (m *monitor) evaluate(r report, collectorDown bool) {
	if m.since == nil {
		m.since = map[string]time.Time{}
	}
	check := func(name string, bad bool, period time.Duration) {
		start, exists := m.since[name]
		if !bad {
			delete(m.since, name)
			if slices.Contains(m.panel.Alerts, name) {
				slog.Info("alert cleared", "indicator", name)
			}
			return
		}
		if !exists {
			start = r.At
			m.since[name] = start
		}
		if r.At.Sub(start) >= period {
			r.Alerts = append(r.Alerts, name)
			if !slices.Contains(m.panel.Alerts, name) {
				slog.Warn("alert firing", "indicator", name)
			}
		}
	}
	check("write-errors", r.Writes >= 100 && r.Errors*100 > r.Writes, 5*time.Minute)
	check("write-latency", r.Writes >= 100 && r.WriteP95 > 300, 5*time.Minute)
	check("socket-latency", r.Frames >= 100 && r.FrameP95 > 1000, 5*time.Minute)
	check("redis-unavailable", !r.Redis, 0)
	check("redis-memory", r.Limit > 0 && r.Memory*4 > 3*r.Limit, 10*time.Minute)
	check("cleanup-overdue", r.Overdue >= 60, 0)
	check("telemetry-loss", collectorDown, 5*time.Minute)
	m.panel = r
}
func (s *Server) sample(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	p := s.db.TxPipeline()
	info := p.Info(ctx, "memory")
	rooms := p.ZCard(ctx, deadlines)
	first := p.ZRangeWithScores(ctx, deadlines, 0, 0)
	now := p.Time(ctx)
	_, err := p.Exec(ctx)
	r := report{At: time.Now().UTC(), Redis: err == nil, Rooms: rooms.Val()}
	if err == nil {
		for _, line := range strings.Split(info.Val(), "\r\n") {
			key, v, _ := strings.Cut(line, ":")
			switch key {
			case "used_memory":
				r.Memory, _ = strconv.ParseInt(v, 10, 64)
			case "maxmemory":
				r.Limit, _ = strconv.ParseInt(v, 10, 64)
			}
		}
		if len(first.Val()) > 0 {
			r.Overdue = max(0, (now.Val().UnixMilli()-int64(first.Val()[0].Score))/1000)
		}
	}
	s.mu.Lock()
	for _, n := range s.connections {
		r.Connections += n
	}
	s.mu.Unlock()
	m := &s.stats
	m.mu.Lock()
	defer m.mu.Unlock()
	r.Writes, r.Errors, r.WriteP95 = m.http.total, m.http.failed, m.http.p95()
	r.Frames, r.FailedFrames, r.FrameP95 = m.ws.total, m.ws.failed, m.ws.p95()
	m.http, m.ws = sample{}, sample{}
	m.evaluate(r, time.Since(time.Unix(telemetryFailure.Load(), 0)) < time.Minute)
}
func (s *Server) monitor(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		s.sample(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

var dashboard = template.Must(template.New("ops").Parse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="60"><title>KYRA · Operations</title>
<style>body{background:#19152d;color:#fff;font:18px system-ui;max-width:850px;margin:6vw}h1,b{color:#e1ff66}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}section{padding:22px;border-radius:20px;background:#39246a}b{display:block;font-size:26px}strong{color:#ff937e}</style>
<h1>✦ KYRA · Operations</h1><p>Last minute · {{.At.Format "15:04:05 UTC"}}</p>
<p>{{range .Alerts}}<strong>{{.}} </strong>{{else}}No active alerts{{end}}</p>
<main><section>Writes · errors<b>{{.Writes}} · {{.Errors}}</b>p95 ≤ {{.WriteP95}} ms</section>
<section>Socket frames · failures<b>{{.Frames}} · {{.FailedFrames}}</b>p95 ≤ {{.FrameP95}} ms</section>
<section>Rooms · connections<b>{{.Rooms}} · {{.Connections}}</b></section>
<section>Redis memory (bytes)<b>{{.Memory}}</b>Limit {{.Limit}}</section>
<section>Cleanup overdue<b>{{.Overdue}} s</b></section><section>Redis<b>{{if .Redis}}Connected{{else}}Unavailable{{end}}</b></section></main></html>`))

func (s *Server) ops(w http.ResponseWriter, r *http.Request) {
	s.stats.mu.Lock()
	data := s.stats.panel
	s.stats.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
	switch r.URL.Path {
	case "/":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_ = dashboard.Execute(w, data)
	case "/status":
		send(w, 200, data)
	default:
		http.NotFound(w, r)
	}
}
