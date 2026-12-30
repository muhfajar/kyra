// Package catalog validates the same category files that Metro bundles offline.
package catalog

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"regexp"
	"slices"
	"strings"

	"kyra/internal/undercover"
)

//go:embed en/*.json id/*.json
var files embed.FS

//go:embed packs.lock
var manifest []byte

var invalid = errors.New("catalog compatibility check failed")
var category = regexp.MustCompile(`^[a-z]+(-[a-z]+)*\.json$`)

func decode(data []byte, seen map[string]bool) ([]undercover.Pair, error) {
	var pairs []undercover.Pair
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if dec.Decode(&pairs) != nil || len(pairs) == 0 || dec.Decode(new(any)) != io.EOF {
		return nil, invalid
	}
	for _, pair := range pairs {
		for _, word := range []string{pair.Civilian, pair.Undercover} {
			key := undercover.Compare(word)
			if key == "" || seen[key] || undercover.Text(word, 64) != word {
				return nil, invalid
			}
			seen[key] = true
		}
	}
	return pairs, nil
}

type Packs map[string]map[string][]undercover.Pair

// Omitted selection includes all categories. Never widen an invalid selection.
func (p Packs) Pool(locale string, selected []string) []undercover.Pair {
	groups := p[locale]
	if selected == nil {
		selected = slices.Sorted(maps.Keys(groups))
	}
	seen := make(map[string]bool, len(selected))
	var pairs []undercover.Pair
	for _, slug := range selected {
		if seen[slug] || len(groups[slug]) == 0 {
			return nil
		}
		seen[slug] = true
		pairs = append(pairs, groups[slug]...)
	}
	return pairs
}

func Load() (Packs, error) { return load(manifest) }

func load(lock []byte) (Packs, error) {
	var digests map[string]string
	if json.Unmarshal(lock, &digests) != nil {
		return nil, invalid
	}
	result := Packs{}
	for _, locale := range []string{"en", "id"} {
		entries, err := files.ReadDir(locale)
		if err != nil {
			return nil, invalid
		}
		result[locale] = map[string][]undercover.Pair{}
		seen := map[string]bool{}
		// ReadDir sorts by filename. Category size never affects the odds per pair.
		for _, entry := range entries {
			if !category.MatchString(entry.Name()) {
				return nil, invalid
			}
			name := locale + "/" + entry.Name()
			raw, err := files.ReadFile(name)
			digest := sha256.Sum256(raw)
			if err != nil || hex.EncodeToString(digest[:]) != digests[name] {
				return nil, invalid
			}
			delete(digests, name)
			pairs, err := decode(raw, seen)
			if err != nil {
				return nil, invalid
			}
			result[locale][strings.TrimSuffix(entry.Name(), ".json")] = pairs
		}
		if len(result.Pool(locale, nil)) < 20 {
			return nil, invalid
		}
	}
	if len(digests) != 0 {
		return nil, invalid
	}
	return result, nil
}
