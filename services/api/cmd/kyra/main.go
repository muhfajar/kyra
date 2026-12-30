package main

import (
	"kyra/internal/catalog"
	"kyra/internal/server"
	"log"
)

func main() {
	packs, err := catalog.Load()
	if err != nil {
		log.Fatal("invalid embedded word pack")
	}
	server.Run(server.PackDeal(packs))
}
