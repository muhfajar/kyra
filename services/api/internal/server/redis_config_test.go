package server

import "testing"

func TestRedisOptions(t *testing.T) {
	for host, want := range map[string]string{
		"redis":            "redis:6379",
		"cache.local:6380": "cache.local:6380",
		"127.0.0.1":        "127.0.0.1:6379",
		"::1":              "[::1]:6379",
		"[::1]:6381":       "[::1]:6381",
	} {
		opts, err := redisOptions("", host)
		if err != nil || opts.Addr != want || opts.DB != 0 || opts.Network != "tcp" {
			t.Errorf("host %q should resolve to %q", host, want)
		}
	}
	for _, host := range []string{"", " ", ":6380", "redis:", "redis:0", "redis:65536", "redis:abc", "redis://cache", "user@cache", "redis/1"} {
		if _, err := redisOptions("", host); err == nil {
			t.Errorf("accepted invalid host %q", host)
		}
	}
	opts, err := redisOptions("rediss://user:example@cache.local:25061/2", "redis")
	if err != nil || opts.TLSConfig == nil || opts.Addr != "cache.local:25061" || opts.DB != 2 || opts.Username != "user" || opts.Password != "example" {
		t.Fatal("Redis URL settings lost")
	}
	if _, err := redisOptions("invalid", "redis"); err == nil {
		t.Fatal("invalid URL fell back to plaintext")
	}
}
