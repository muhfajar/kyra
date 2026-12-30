package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"go.opentelemetry.io/otel"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

func TestTelemetryCanariesAndOutage(t *testing.T) {
	if os.Getenv("KYRA_INTEGRATION") != "1" {
		t.Skip("requires local OTLP endpoint")
	}
	var mu sync.Mutex
	captured := map[string][]byte{}
	collector := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, _ := io.ReadAll(r.Body)
		mu.Lock()
		captured[r.URL.Path] = append(captured[r.URL.Path], payload...)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/x-protobuf")
		w.WriteHeader(http.StatusOK)
	}))
	defer collector.Close()
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", collector.URL)
	for _, k := range []string{"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT", "OTEL_EXPORTER_OTLP_HEADERS", "OTEL_EXPORTER_OTLP_TRACES_HEADERS", "OTEL_EXPORTER_OTLP_METRICS_HEADERS"} {
		t.Setenv(k, "")
	}
	ctx := t.Context()
	if err := telemetry(ctx); err != nil {
		t.Fatal(err)
	}
	tp := otel.GetTracerProvider().(*sdktrace.TracerProvider)
	mp := otel.GetMeterProvider().(*sdkmetric.MeterProvider)
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = tp.Shutdown(ctx)
		_ = mp.Shutdown(ctx)
	}()
	previous := slog.Default()
	defer slog.SetDefault(previous)
	var logs bytes.Buffer
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
	s := testServer(t)
	sid := player(t, s)
	handler := s.Handler(".")
	r := httptest.NewRequest("POST", "/api/v1/rooms?name=private-canary", strings.NewReader(`{"displayName":"private-canary"}`))
	r.Header.Set("Cookie", "__Host-kyra=private-token")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
	opCtx, done := operation(ctx, "action")
	if _, err := s.commit(opCtx, sid, id(), "create", "", intent{Name: "private-canary", Settings: settings{Game: "undercover", Locale: "en", White: false}}); err != nil {
		t.Fatal(err)
	}
	done("ok")
	events.Add(ctx, 1, retryEvent)
	sockets.Add(ctx, 1)
	sockets.Add(ctx, -1)
	if err := tp.ForceFlush(ctx); err != nil {
		t.Fatal(err)
	}
	if err := mp.ForceFlush(ctx); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	traces := string(captured["/v1/traces"])
	metrics := string(captured["/v1/metrics"])
	mu.Unlock()
	if !strings.Contains(traces, "room.commit") || !strings.Contains(traces, "ORIGIN_DENIED") || !strings.Contains(metrics, "kyra.connections") || !strings.Contains(metrics, "transaction.retry") {
		t.Fatal("expected OTLP instruments")
	}
	for _, marker := range []string{"private-canary", "private-token", sid} {
		if strings.Contains(logs.String()+traces+metrics, marker) {
			t.Fatal("telemetry exposure")
		}
	}
	ids := []string{}
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var data struct {
			TraceID string `json:"traceId"`
		}
		if json.Unmarshal([]byte(line), &data) != nil || len(data.TraceID) != 32 || data.TraceID == strings.Repeat("0", 32) {
			t.Fatal("missing correlation")
		}
		ids = append(ids, data.TraceID)
	}
	if len(ids) != 3 || ids[1] != ids[2] || ids[0] == ids[1] {
		t.Fatal("trace mismatch")
	}
	collector.Close()
	start := time.Now()
	for range 1200 {
		_, end := operation(ctx, "action")
		end("ok")
	}
	if time.Since(start) > time.Second {
		t.Fatal("request path blocked by exporter")
	}
}
