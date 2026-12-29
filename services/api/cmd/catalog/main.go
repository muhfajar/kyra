package main

import (
	"kyra/internal/catalog"
	"log"
	"os"
)

func main() {
	if len(os.Args) != 2 || (os.Args[1] != "migrate" && os.Args[1] != "status") {
		log.Fatal("expected migrate or status")
	}
	_, err := catalog.Load(os.Getenv("DATABASE_URL"), os.Args[1] == "migrate")
	if err != nil {
		log.Fatal("release metadata unavailable or incompatible")
	}
	log.Print("rules v1 and both pack releases verified")
}
