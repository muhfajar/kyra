package server

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"
	"kyra/internal/undercover"
	"slices"
)

type staleRevision int

func (r staleRevision) Error() string { return "STALE_REVISION" }
func (r staleRevision) Unwrap() error { return failure("STALE_REVISION") }

type failure string

func (f failure) Error() string { return string(f) }

const sessionLifetime = 24 * time.Hour
const expired = failure("SESSION_EXPIRED")
const missing = failure("ROOM_UNAVAILABLE")
const unavailable = failure("TEMPORARILY_UNAVAILABLE")

type receipt struct {
	Digest string
	Status int
	Body   json.RawMessage
}

func encode(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic("invalid internal value")
	}
	return b
}
func (s *Server) digest(raw string) string {
	mac := hmac.New(sha256.New, s.key)
	mac.Write([]byte(raw))
	return hex.EncodeToString(mac.Sum(nil))
}
func get[T any](ctx context.Context, c redis.Cmdable, key string, absent error) (T, error) {
	var v T
	b, err := c.Get(ctx, key).Bytes()
	if errors.Is(err, redis.Nil) {
		return v, absent
	}
	if err != nil {
		return v, err
	}
	return v, json.Unmarshal(b, &v)
}
func (s *Server) identity(ctx context.Context, sid string) (session, error) {
	var a session
	if sid == "" {
		return a, expired
	}
	b, err := s.db.Get(ctx, prefix+"session:"+sid).Bytes()
	if errors.Is(err, redis.Nil) {
		return a, expired
	}
	if err != nil {
		return a, err
	}
	return a, json.Unmarshal(b, &a)
}
func (s *Server) read(ctx context.Context, sid, rid string) (view, self, error) {
	a, err := s.identity(ctx, sid)
	if err != nil {
		return view{}, self{}, err
	}
	if a.ID != rid || rid == "" {
		return view{}, self{}, missing
	}
	// Read a coherent snapshot. Project only this member’s private fields below.
	pipe := s.db.TxPipeline()
	raw := pipe.Get(ctx, prefix+"room:"+rid)
	card := pipe.Get(ctx, secretKey(rid))
	now := pipe.Time(ctx)
	_, err = pipe.Exec(ctx)
	if err != nil && !errors.Is(err, redis.Nil) {
		return view{}, self{}, err
	}
	if raw.Err() == redis.Nil {
		return view{}, self{}, failure("ROOM_EXPIRED")
	}
	var r room
	if raw.Err() != nil || now.Err() != nil || json.Unmarshal([]byte(raw.Val()), &r) != nil {
		return view{}, self{}, unavailable
	}
	v := r.Public
	if a.Seat == 0 || r.Owners[sid] != a.Seat || v.ID != rid {
		return view{}, self{}, missing
	}
	if !v.Expiry.After(now.Val()) {
		return view{}, self{}, failure("ROOM_EXPIRED")
	}
	me := self{V: 1, ID: rid, Rev: v.Rev, Seat: a.Seat}
	if v.Game != nil && v.Game.Phase != "finished" {
		var state live
		if card.Err() != nil || json.Unmarshal([]byte(card.Val()), &state) != nil || state.GameID != v.Game.ID {
			return view{}, self{}, unavailable
		}
		if own, ok := state.Cards[a.Seat]; ok {
			me.Card = &own
		}
		_, me.Voted = state.Votes[a.Seat]
		me.Guess = v.Game.CanGuess(a.Seat)
	}
	return v, me, nil
}
func secretKey(rid string) string { return prefix + "secret:" + rid }
func (s *Server) commit(ctx context.Context, sid, key, op, rid string, in intent) (res receipt, retErr error) {
	ctx, finish := operation(ctx, "room.commit")
	defer func() {
		result := "ok"
		if retErr != nil {
			var code failure
			if errors.As(retErr, &code) {
				result = string(code)
			} else {
				result = string(unavailable)
			}
		}
		finish(result)
	}()
	if op == "create" {
		in.Settings.Categories = slices.Clone(in.Settings.Categories)
		slices.Sort(in.Settings.Categories)
		if len(s.deal.packs.Pool(in.Settings.Locale, in.Settings.Categories)) == 0 {
			return receipt{}, failure("INVALID_INPUT")
		}
	}
	sk := prefix + "session:" + sid
	rk := prefix + "receipt:" + sid + ":" + key
	hash := s.digest(op + "/" + rid + "/" + string(encode(in)))
	for attempt := 0; attempt < 10; attempt++ {
		var result receipt
		var notify string
		err := s.db.Watch(ctx, func(tx *redis.Tx) error {
			a, err := get[session](ctx, tx, sk, expired)
			if err != nil {
				return err
			}
			// WATCH invalidates this transaction if the session expires before EXEC.
			deadline, err := tx.PExpireTime(ctx, sk).Result()
			if err != nil {
				return err
			}
			if deadline <= 0 {
				return expired
			}
			sessionEnd := time.UnixMilli(deadline.Milliseconds()).UTC()
			old, err := get[receipt](ctx, tx, rk, redis.Nil)
			if err == nil {
				if old.Digest != hash {
					return failure("KEY_REUSED")
				}
				result = old
				return nil
			}
			if err != redis.Nil {
				return err
			}
			roomID := rid
			c := in.Code
			if op == "create" {
				roomID = "r_" + id()
				c = s.newCode()
			}
			if op == "create" || op == "join" {
				ck := prefix + "code:" + c
				if err := tx.Watch(ctx, ck).Err(); err != nil {
					return err
				}
				mapped, err := tx.Get(ctx, ck).Result()
				if op == "create" {
					if err == nil {
						return redis.TxFailedErr
					}
					if err != redis.Nil {
						return err
					}
				} else {
					if err == redis.Nil {
						return missing
					}
					if err != nil {
						return err
					}
					roomID = mapped
				}
				if a.ID != "" && a.ID != roomID {
					count, err := tx.Exists(ctx, prefix+"room:"+a.ID).Result()
					if err != nil {
						return err
					}
					if count > 0 {
						return failure("ROOM_BUSY")
					}
				}
			} else if a.ID != roomID {
				return missing
			}
			roomKey := prefix + "room:" + roomID
			if err := tx.Watch(ctx, roomKey).Err(); err != nil {
				return err
			}
			r := room{Public: view{V: 1, ID: roomID, Code: c, Host: 1, Settings: in.Settings}, Owners: map[string]int{}}
			if op != "create" {
				r, err = get[room](ctx, tx, roomKey, missing)
				if err != nil {
					return err
				}
				if op == "join" && r.Public.Code != c {
					return missing
				}
			}
			now, err := tx.Time(ctx).Result()
			if err != nil {
				return err
			}
			v := &r.Public
			if !sessionEnd.After(now) {
				return expired
			}
			receiptEnd := now.Add(time.Hour)
			if sessionEnd.Before(receiptEnd) {
				receiptEnd = sessionEnd
			}
			saveReceipt := func(p redis.Pipeliner) { p.Do(ctx, "SET", rk, encode(result), "PXAT", receiptEnd.UnixMilli()) }
			if op != "create" && !v.Expiry.After(now) {
				return failure("ROOM_EXPIRED")
			}
			status := 200
			var state live
			if op == "action" || op == "start" {
				if a.Seat == 0 || r.Owners[sid] != a.Seat {
					return missing
				}
				if op == "start" && a.Seat != v.Host {
					return failure("FORBIDDEN")
				}
				if in.Revision != v.Rev {
					return staleRevision(v.Rev)
				}
			}
			if op == "start" {
				if v.Game != nil {
					return failure("GAME_STARTED")
				}
				n := len(v.Members)
				if n < 6 || n > 12 {
					return failure("PLAYER_COUNT")
				}
				pool := s.deal.packs.Pool(v.Settings.Locale, v.Settings.Categories)
				if len(pool) == 0 {
					return unavailable
				}
				order, pair := s.deal.draw(n, pool)
				seats := make([]int, n)
				for i, m := range v.Members {
					seats[i] = m.Seat
				}
				board, sec, err := undercover.Begin(seats, order, v.Settings.White, pair)
				if err != nil {
					return unavailable
				}
				v.Game = &game{ID: "g_" + id(), Rules: 1, Board: board}
				state = live{v.Game.ID, sec}
			} else if op == "action" {
				if v.Game != nil && v.Game.Phase != "finished" {
					state, err = get[live](ctx, tx, secretKey(roomID), unavailable)
					if err != nil || state.GameID != v.Game.ID {
						return unavailable
					}
				}
				switch in.Kind {
				case "leave", "transfer":
					if err := tx.Watch(ctx, leaseKey(roomID)).Err(); err != nil {
						return err
					}
					online, err := onlineSeats(ctx, tx, roomID, now)
					if err != nil {
						return err
					}
					if in.Kind == "transfer" {
						if a.Seat != v.Host {
							return failure("FORBIDDEN")
						}
						if in.Target == a.Seat || !slices.Contains(online, in.Target) || !hasMember(v, in.Target) {
							return failure("INVALID_TARGET")
						}
						v.Host = in.Target
					} else {
						if v.Game != nil && v.Game.Phase != "finished" {
							return failure("INVALID_PHASE")
						}
						v.Members = slices.DeleteFunc(v.Members, func(m member) bool { return m.Seat == a.Seat })
						delete(r.Owners, sid)
						if a.Seat == v.Host && len(v.Members) > 0 {
							v.Host = v.Members[0].Seat
							for _, m := range v.Members {
								if slices.Contains(online, m.Seat) {
									v.Host = m.Seat
									break
								}
							}
						}
						a = session{}
					}
				default:
					if v.Game == nil {
						return failure("INVALID_PHASE")
					}
					board, updated, reason := undercover.Apply(v.Game.Board, state.Secrets, v.Host, undercover.Command{Kind: in.Kind, Actor: a.Seat, Target: in.Target, Text: in.Text})
					if reason != "" {
						return failure(reason)
					}
					state.Secrets = updated
					v.Game.Board = board
					if board.Phase == "finished" {
						end := now.UTC()
						v.Game.Ended = &end
					}
					for _, reveal := range board.Reveals {
						for i, m := range v.Members {
							if m.Seat == reveal.Seat {
								v.Members[i].Active = false
							}
						}
					}
				}
			} else {
				if v.Game != nil {
					return failure("GAME_STARTED")
				}
				if existing := r.Owners[sid]; existing > 0 {
					result = membership(hash, status, *v, existing)
					_, err = tx.TxPipelined(ctx, func(p redis.Pipeliner) error { saveReceipt(p); return nil })
					return err
				}
				if len(v.Members) >= 12 {
					return failure("ROOM_FULL")
				}
				for _, m := range v.Members {
					if compare(m.Name) == compare(in.Name) {
						return failure("NAME_TAKEN")
					}
				}
				if op == "create" {
					status = 201
				}
				r.NextSeat++
				a = session{roomID, r.NextSeat}
				r.Owners[sid] = a.Seat
				v.Members = append(v.Members, member{a.Seat, in.Name, true})
			}
			v.Rev++
			// A room cannot survive its first session deadline, even during continuous play.
			if r.HardEnd.IsZero() || sessionEnd.Before(r.HardEnd) {
				r.HardEnd = sessionEnd
			}
			v.Expiry = now.Add(30 * time.Minute).UTC().Truncate(time.Millisecond)
			if v.Expiry.After(r.HardEnd) {
				v.Expiry = r.HardEnd
			}
			result = membership(hash, status, *v, a.Seat)
			if op == "action" || op == "start" {
				var gid any
				if v.Game != nil {
					gid = v.Game.ID
				}
				result.Body = encode(map[string]any{"v": 1, "roomId": roomID, "revision": v.Rev, "gameId": gid, "accepted": true})
			}
			_, err = tx.TxPipelined(ctx, func(p redis.Pipeliner) error {
				save := func(k string, value any) { p.Do(ctx, "SET", k, value, "PXAT", v.Expiry.UnixMilli()) }
				if len(v.Members) == 0 {
					p.Del(ctx, roomKey, prefix+"code:"+v.Code, secretKey(roomID), leaseKey(roomID), absenceKey(roomID))
					p.ZRem(ctx, deadlines, roomID)
				} else {
					save(roomKey, encode(r))
					save(prefix+"code:"+v.Code, roomID)
					p.ZAdd(ctx, deadlines, redis.Z{Score: float64(v.Expiry.UnixMilli()), Member: roomID})
					if v.Game != nil && v.Game.Phase != "finished" {
						save(secretKey(roomID), encode(state))
					} else {
						p.Del(ctx, secretKey(roomID))
					}
					if in.Kind == "transfer" || in.Kind == "leave" {
						p.Del(ctx, absenceKey(roomID))
					}
				}
				p.Set(ctx, sk, encode(a), redis.KeepTTL)
				saveReceipt(p)
				return nil
			})
			if err == nil {
				notify = roomID
			}
			return err
		}, sk, rk)
		if errors.Is(err, redis.TxFailedErr) {
			events.Add(ctx, 1, retryEvent)
			continue
		}
		if err == nil && notify != "" {
			s.publish(notify)
		}
		return result, err
	}
	return receipt{}, unavailable
}
func membership(hash string, status int, v view, seat int) receipt {
	return receipt{hash, status, encode(map[string]any{"v": 1, "roomId": v.ID, "code": v.Code, "seat": seat, "revision": v.Rev})}
}
