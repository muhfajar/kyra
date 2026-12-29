package server

import (
	"context"
	"errors"
	"github.com/redis/go-redis/v9"
	"slices"
	"strconv"
	"strings"
	"time"
)

const deadlines = prefix + "deadlines"

func leaseKey(rid string) string   { return prefix + "presence:" + rid }
func absenceKey(rid string) string { return prefix + "absent:" + rid }
func hasMember(v *view, seat int) bool {
	return slices.ContainsFunc(v.Members, func(m member) bool { return m.Seat == seat })
}

func onlineSeats(ctx context.Context, db redis.Cmdable, rid string, now time.Time) ([]int, error) {
	leases, err := db.ZRangeByScore(ctx, leaseKey(rid), &redis.ZRangeBy{Min: "(" + strconv.FormatInt(now.UnixMilli(), 10), Max: "+inf"}).Result()
	seats := []int{}
	for _, entry := range leases {
		raw, _, _ := strings.Cut(entry, ":")
		if seat, err := strconv.Atoi(raw); err == nil && !slices.Contains(seats, seat) {
			seats = append(seats, seat)
		}
	}
	slices.Sort(seats)
	return seats, err
}
func (s *Server) renew(ctx context.Context, v view, connection string) error {
	now, err := s.db.Time(ctx).Result()
	if err != nil {
		return err
	}
	due := min(now.Add(45*time.Second).UnixMilli(), v.Expiry.UnixMilli())
	key := leaseKey(v.ID)
	_, err = s.db.TxPipelined(ctx, func(p redis.Pipeliner) error {
		p.ZAdd(ctx, key, redis.Z{Score: float64(due), Member: connection})
		p.PExpireAt(ctx, key, time.UnixMilli(due))
		return nil
	})
	return err
}
func (s *Server) sweep(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		now, err := s.db.Time(ctx).Result()
		if err != nil {
			continue
		}
		// Scan the deadline index only. Redis TTLs also reclaim state during downtime.
		var cursor uint64
		for {
			entries, next, err := s.db.ZScan(ctx, deadlines, cursor, "*", 100).Result()
			if err != nil {
				break
			}
			for i := 0; i < len(entries); i += 2 {
				_ = s.reconcile(ctx, entries[i], now)
			}
			if next == 0 {
				break
			}
			cursor = next
		}
	}
}
func (s *Server) reconcile(ctx context.Context, rid string, now time.Time) error {
	key, leases, absence := prefix+"room:"+rid, leaseKey(rid), absenceKey(rid)
	if n, err := s.db.ZRemRangeByScore(ctx, leases, "-inf", strconv.FormatInt(now.UnixMilli(), 10)).Result(); err != nil {
		return err
	} else if n > 0 {
		s.publish(rid)
	}
	changed := false
	closed := false
	err := s.db.Watch(ctx, func(tx *redis.Tx) error {
		r, err := get[room](ctx, tx, key, redis.Nil)
		if errors.Is(err, redis.Nil) || err == nil && !r.Public.Expiry.After(now) {
			// A code has the same absolute TTL as its room. Never remove a reused code.
			closed = true
			_, err = tx.TxPipelined(ctx, func(p redis.Pipeliner) error {
				p.ZRem(ctx, deadlines, rid)
				p.Del(ctx, leases, absence, secretKey(rid), key)
				return nil
			})
			return err
		}
		if err != nil {
			return err
		}
		online, err := onlineSeats(ctx, tx, rid, now)
		if err != nil {
			return err
		}
		due, err := tx.Get(ctx, absence).Int64()
		if err != nil && err != redis.Nil {
			return err
		}
		connected := slices.Contains(online, r.Public.Host)
		if connected && due == 0 {
			return nil
		}
		if !connected && due != 0 && (due > now.UnixMilli() || len(online) == 0) {
			return nil
		}
		_, err = tx.TxPipelined(ctx, func(p redis.Pipeliner) error {
			switch {
			case connected:
				p.Del(ctx, absence)
			case due == 0:
				p.SetArgs(ctx, absence, now.Add(time.Minute).UnixMilli(), redis.SetArgs{ExpireAt: r.Public.Expiry})
			default:
				for _, m := range r.Public.Members {
					if slices.Contains(online, m.Seat) {
						r.Public.Host = m.Seat
						r.Public.Rev++
						p.SetArgs(ctx, key, encode(r), redis.SetArgs{ExpireAt: r.Public.Expiry})
						p.Del(ctx, absence)
						changed = true
						break
					}
				}
			}
			return nil
		})
		return err
	}, key, leases, absence)
	if err == nil && (changed || closed) {
		s.publish(rid)
		if closed {
			events.Add(ctx, 1, expiryEvent)
		}
	}
	return err
}
