package main

import (
	"kyra/internal/catalog"
	"kyra/internal/server"
	"log"
	"os"
)

func main() {
	packs, err := catalog.Load(os.Getenv("DATABASE_URL"), false)
	if err != nil {
		log.Fatal("release metadata unavailable or incompatible")
	}
	server.Run(server.PackDeal(packs))
}
