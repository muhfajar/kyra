package server

import (
	"context"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"log/slog"
	"os"
	"time"
)

var (
	meter         = otel.Meter("kyra")
	events, _     = meter.Int64Counter("kyra.events")
	sockets, _    = meter.Int64UpDownCounter("kyra.connections")
	latency, _    = meter.Float64Histogram("kyra.operation.duration", metric.WithUnit("s"))
	expiryEvent   = event("room.expired")
	retryEvent    = event("transaction.retry")
	deliveryEvent = event("socket.delivery_failed")
)

func event(kind string) metric.MeasurementOption {
	return metric.WithAttributes(attribute.String("event", kind))
}
func operation(ctx context.Context, op string) (context.Context, func(string)) {
	start := time.Now()
	ctx, span := otel.Tracer("kyra").Start(ctx, op)
	return ctx, func(result string) {
		elapsed := time.Since(start)
		labels := []attribute.KeyValue{attribute.String("operation", op), attribute.String("outcome", result)}
		span.SetAttributes(labels...)
		if result == "TEMPORARILY_UNAVAILABLE" {
			span.SetStatus(codes.Error, "unavailable")
		}
		latency.Record(ctx, elapsed.Seconds(), metric.WithAttributes(labels...))
		slog.Info("operation", "operation", op, "outcome", result, "durationMs", elapsed.Milliseconds(), "traceId", span.SpanContext().TraceID().String())
		span.End()
	}
}

// No request headers, raw URLs, query strings, environment resource detectors or database arguments.
func telemetry(ctx context.Context) error {
	r := resource.NewWithAttributes("", attribute.String("service.name", "kyra"))
	traces := []sdktrace.TracerProviderOption{sdktrace.WithResource(r)}
	metrics := []sdkmetric.Option{sdkmetric.WithResource(r)}
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(error) { telemetryFailure.Store(time.Now().Unix()); slog.Warn("telemetry delivery failed") }))
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != "" {
		te, err := otlptracehttp.New(ctx, otlptracehttp.WithTimeout(2*time.Second))
		if err != nil {
			return err
		}
		me, err := otlpmetrichttp.New(ctx, otlpmetrichttp.WithTimeout(2*time.Second))
		if err != nil {
			return err
		}
		traces = append(traces, sdktrace.WithBatcher(te, sdktrace.WithMaxQueueSize(1024), sdktrace.WithExportTimeout(3*time.Second)))
		metrics = append(metrics, sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(10*time.Second))))
	}
	otel.SetTracerProvider(sdktrace.NewTracerProvider(traces...))
	otel.SetMeterProvider(sdkmetric.NewMeterProvider(metrics...))
	return nil
}
