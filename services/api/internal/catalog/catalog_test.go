package catalog

import (
	"bytes"
	"database/sql"
	"os"
	"testing"
)

func TestPacks(t *testing.T) {
	for _, locale := range locales {
		b, _ := files.ReadFile(locale + ".json")
		p, err := embedded(locale)
		if err != nil || len(p.pairs) != 24 {
			t.Fatal(locale)
		}
		offline, err := os.ReadFile("../../../../apps/client/assets/packs/" + locale + ".json")
		if err != nil || !bytes.Equal(b, offline) {
			t.Fatal("pack drift")
		}
		for _, word := range []string{" ", p.pairs[0].Undercover, "  " + p.pairs[0].Undercover + "  "} {
			invalidData := bytes.Replace(b, []byte(p.pairs[0].Civilian), []byte(word), 1)
			if _, err := decode(invalidData); err == nil {
				t.Fatal("accepted invalid content")
			}
		}
	}
	if _, err := embedded("other"); err == nil {
		t.Fatal("unsupported locale")
	}
}
func TestMigration(t *testing.T) {
	if os.Getenv("KYRA_INTEGRATION") != "1" {
		t.Skip("requires disposable postgres")
	}
	url := os.Getenv("DATABASE_URL")
	for _, write := range []bool{true, true, false} {
		if _, err := Load(url, write); err != nil {
			t.Fatal(err)
		}
	}
	db, err := sql.Open("postgres", url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var count int
	if err = db.QueryRow("SELECT COUNT(*) FROM pack_release").Scan(&count); err != nil || count != 2 {
		t.Fatal("duplicate metadata")
	}
	if _, err = db.Exec("UPDATE pack_release SET artifact_sha256=decode(repeat('00',32),'hex') WHERE locale='id'"); err != nil {
		t.Fatal(err)
	}
	if _, err = Load(url, false); err == nil {
		t.Fatal("bad checksum")
	}
}
