package server

import (
	"context"
	"github.com/redis/go-redis/v9"
	"log"
	"log/slog"
	"net/http"
	"os"
	"time"
)

func Run(source DealSource) {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	opts, err := redis.ParseURL(os.Getenv("REDIS_URL"))
	origin, key := os.Getenv("PUBLIC_ORIGIN"), os.Getenv("SESSION_DIGEST_KEY")
	if err != nil || len(key) < 32 || origin == "" || os.Getenv("LISTEN_ADDR") == "" || os.Getenv("WEB_DIR") == "" {
		log.Fatal("invalid server configuration")
	}
	db := redis.NewClient(opts)
	defer db.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if telemetry(ctx) != nil {
		log.Fatal("telemetry configuration invalid")
	}
	app := New(db, origin, []byte(key), source)
	go app.sweep(ctx)
	srv := http.Server{Addr: os.Getenv("LISTEN_ADDR"), Handler: app.Handler(os.Getenv("WEB_DIR")), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16384}
	slog.Info("listening", "address", srv.Addr)
	if os.Getenv("TLS_CERT") != "" {
		err = srv.ListenAndServeTLS(os.Getenv("TLS_CERT"), os.Getenv("TLS_KEY"))
	} else {
		err = srv.ListenAndServe()
	}
	if err != nil {
		log.Fatal("server stopped")
	}
}
