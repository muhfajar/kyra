// Package catalog validates immutable embedded word packs. SQL receives only release metadata.
package catalog

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	_ "github.com/lib/pq"
	"kyra/internal/undercover"
	"time"
)

//go:embed *.json 001.sql
var files embed.FS

type pack struct {
	pairs  []undercover.Pair
	digest [32]byte
}

var invalid = errors.New("catalog compatibility check failed")
var locales = []string{"id", "en"}

func decode(data []byte) (pack, error) {
	var pairs []undercover.Pair
	if json.Unmarshal(data, &pairs) != nil || len(pairs) < 20 {
		return pack{}, invalid
	}
	seen := map[string]bool{}
	for _, pair := range pairs {
		for _, word := range []string{pair.Civilian, pair.Undercover} {
			key := undercover.Compare(word)
			if key == "" || seen[key] || undercover.Text(word, 64) != word {
				return pack{}, invalid
			}
			seen[key] = true
		}
	}
	return pack{pairs, sha256.Sum256(data)}, nil
}
func embedded(locale string) (pack, error) {
	if locale != "id" && locale != "en" {
		return pack{}, invalid
	}
	b, err := files.ReadFile(locale + ".json")
	if err != nil {
		return pack{}, invalid
	}
	return decode(b)
}

func Load(url string, migrate bool) (map[string][]undercover.Pair, error) {
	if url == "" {
		return nil, invalid
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	db, err := sql.Open("postgres", url)
	if err != nil {
		return nil, invalid
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: !migrate, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, invalid
	}
	defer tx.Rollback()
	if migrate {
		ddl, _ := files.ReadFile("001.sql")
		if _, err = tx.ExecContext(ctx, string(ddl)); err != nil {
			return nil, invalid
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO rules_release(version) VALUES ($1) ON CONFLICT DO NOTHING", 1); err != nil {
			return nil, invalid
		}
	}
	result := map[string][]undercover.Pair{}
	for i, locale := range locales {
		p, err := embedded(locale)
		if err != nil {
			return nil, invalid
		}
		if migrate {
			ids := []string{"aaede702-cb25-4caf-b429-cfa6c50f15ba", "8bb97da1-244d-492c-93ee-cb22744b5670"}
			_, err = tx.ExecContext(ctx, `INSERT INTO pack_release(pack_id,rules_version,locale,release_no,artifact_sha256,pair_count,active)
    VALUES ($1,$2,$3,$4,$5,$6,true) ON CONFLICT (rules_version,locale,release_no) DO NOTHING`, ids[i], 1, locale, 1, p.digest[:], len(p.pairs))
			if err != nil {
				return nil, invalid
			}
		}
		var digest []byte
		var count, release int
		err = tx.QueryRowContext(ctx, "SELECT artifact_sha256,pair_count,release_no FROM pack_release WHERE rules_version=$1 AND locale=$2 AND active", 1, locale).Scan(&digest, &count, &release)
		if err != nil || release != 1 || !bytes.Equal(p.digest[:], digest) || count != len(p.pairs) {
			return nil, invalid
		}
		result[locale] = p.pairs
	}
	if tx.Commit() != nil {
		return nil, invalid
	}
	return result, nil
}
