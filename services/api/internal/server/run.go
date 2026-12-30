package server

import (
	"context"
	"errors"
	"github.com/redis/go-redis/v9"
	"log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// go-redis diagnostics can contain hostnames and command details.
type redisLogger struct{}

func (redisLogger) Printf(ctx context.Context, _ string, _ ...any) {
	slog.WarnContext(ctx, "Redis client warning")
}

const bootstrapKey = prefix + "runtime:digest"

// For local Compose only, share an ephemeral key for the lifetime of this Redis.
// A replacement Go process can serve existing sessions without a disk volume.
func runtimeKey(ctx context.Context, db *redis.Client) (string, error) {
	if err := db.SetNX(ctx, bootstrapKey, id()+id(), 0).Err(); err != nil {
		return "", err
	}
	return db.Get(ctx, bootstrapKey).Result()
}
func (s *Server) ready(ctx context.Context) bool {
	select {
	case <-s.stop:
		return false
	default:
	}
	if !s.autoKey {
		return s.db.Ping(ctx).Err() == nil
	}
	if s.db.SetNX(ctx, bootstrapKey, string(s.key), 0).Err() != nil {
		return false
	}
	key, err := s.db.Get(ctx, bootstrapKey).Result()
	return err == nil && key == string(s.key)
}

// A full URL takes precedence so host defaults cannot override TLS or credentials.
func redisOptions(rawURL, host string) (*redis.Options, error) {
	if rawURL != "" {
		return redis.ParseURL(rawURL)
	}
	invalid := errors.New("invalid REDIS_HOST")
	if host == "" || strings.ContainsAny(host, "/@?# \t\r\n") {
		return nil, invalid
	}
	port := "6379"
	if strings.Contains(host, ":") && net.ParseIP(host) == nil {
		var err error
		host, port, err = net.SplitHostPort(host)
		n, parseErr := strconv.ParseUint(port, 10, 16)
		if err != nil || host == "" || parseErr != nil || n == 0 {
			return nil, invalid
		}
	}
	return &redis.Options{Network: "tcp", Addr: net.JoinHostPort(host, port)}, nil
}

func Run(source DealSource) {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	opts, err := redisOptions(os.Getenv("REDIS_URL"), os.Getenv("REDIS_HOST"))
	origin, key := os.Getenv("PUBLIC_ORIGIN"), os.Getenv("SESSION_DIGEST_KEY")
	auto := key == "" && os.Getenv("KYRA_EPHEMERAL_KEY") == "1"
	if err != nil || (!auto && len(key) < 32) || !validOrigin(origin) || os.Getenv("LISTEN_ADDR") == "" || os.Getenv("WEB_DIR") == "" {
		log.Fatal("invalid server configuration")
	}
	opts.DialTimeout = 2 * time.Second
	opts.ContextTimeoutEnabled = true
	opts.MaxRetries = -1
	redis.SetLogger(redisLogger{})
	db := redis.NewClient(opts)
	defer db.Close()
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer cancel()
	if auto {
		key, err = runtimeKey(ctx, db)
		if err != nil || len(key) < 32 {
			log.Fatal("runtime key unavailable")
		}
	}
	for _, name := range []string{"index.html", "sw.js", "manifest.webmanifest"} {
		if file, err := os.Stat(os.Getenv("WEB_DIR") + "/" + name); err != nil || !file.Mode().IsRegular() || file.Size() == 0 {
			log.Fatal("incomplete client export")
		}
	}
	if telemetry(ctx) != nil {
		log.Fatal("telemetry configuration invalid")
	}
	app := New(db, origin, []byte(key), source)
	app.autoKey = auto
	go app.sweep(ctx)
	go app.monitor(ctx)
	srv := http.Server{Addr: os.Getenv("LISTEN_ADDR"), Handler: app.Handler(os.Getenv("WEB_DIR")), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16384}
	ops := http.Server{Addr: os.Getenv("OPS_ADDR"), Handler: http.HandlerFunc(app.ops), ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second}
	if ops.Addr != "" {
		go func() {
			if e := ops.ListenAndServe(); !errors.Is(e, http.ErrServerClosed) {
				log.Fatal("operations listener unavailable")
			}
		}()
	}
	drained := make(chan struct{})
	go func() {
		<-ctx.Done()
		close(app.stop)
		deadline, stop := context.WithTimeout(context.Background(), 12*time.Second)
		defer stop()
		_ = srv.Shutdown(deadline)
		_ = ops.Shutdown(deadline)
		for {
			app.mu.Lock()
			n := len(app.connections)
			app.mu.Unlock()
			if n == 0 || deadline.Err() != nil {
				break
			}
			time.Sleep(20 * time.Millisecond)
		}
		close(drained)
	}()
	slog.Info("listening", "address", srv.Addr)
	if os.Getenv("TLS_CERT") != "" {
		err = srv.ListenAndServeTLS(os.Getenv("TLS_CERT"), os.Getenv("TLS_KEY"))
	} else {
		err = srv.ListenAndServe()
	}
	if !errors.Is(err, http.ErrServerClosed) {
		log.Fatal("server stopped")
	}
	<-drained
}
