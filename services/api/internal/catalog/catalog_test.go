package catalog

import (
	"bytes"
	"slices"
	"testing"
)

func TestPacks(t *testing.T) {
	packs, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	for _, locale := range []string{"en", "id"} {
		if len(packs.Pool(locale, nil)) < 300 {
			t.Fatal("missing pairs", locale)
		}
	}
	if _, err := load(bytes.Replace(manifest, []byte("en/animals.json"), []byte("en/missing.json"), 1)); err == nil {
		t.Fatal("missing category accepted")
	}
}

func TestCategoryValidation(t *testing.T) {
	seen := map[string]bool{}
	if _, err := decode([]byte(`[{"civilian":"Blue sky","undercover":"Ocean"}]`), seen); err != nil {
		t.Fatal(err)
	}
	for _, data := range []string{
		`[]`, `{}`, `null`, `[{"civilian":"New"}]`,
		`[{"civilian":"Sand","undercover":"BLUE  SKY"}]`,
		`[{"civilian":"Sea","undercover":"sea"}]`,
		`[{"civilian":" ","undercover":"Lake"}]`,
		`[{"civilian":"Sky","undercover":"Cloud","extra":1}]`,
	} {
		if _, err := decode([]byte(data), seen); err == nil {
			t.Fatal("bad category accepted", data)
		}
	}
}

func TestCategoryPool(t *testing.T) {
	packs, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	for _, language := range []string{"en", "id"} {
		for name, pairs := range packs[language] {
			if !slices.Equal(packs.Pool(language, []string{name}), pairs) {
				t.Fatal(language, name)
			}
		}
		union := packs.Pool(language, []string{"animals", "music"})
		expected := slices.Concat(packs[language]["animals"], packs[language]["music"])
		if !slices.Equal(union, expected) {
			t.Fatal("wrong category pool")
		}
		for _, bad := range [][]string{{}, {"animals", "animals"}, {"missing"}, {"music", "missing"}} {
			if len(packs.Pool(language, bad)) > 0 {
				t.Fatal("invalid selection widened")
			}
		}
	}
}
