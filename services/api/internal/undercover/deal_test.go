package undercover

import "testing"

func TestDistribution(t *testing.T) {
	for n := 5; n <= 13; n++ {
		order := make([]int, n)
		for i := range order {
			order[i] = n - i
		}
		for _, white := range []bool{false, true} {
			s, err := Start(n, order, white, Pair{"A", "B"})
			if n < 6 || n > 12 {
				if err == nil {
					t.Fatal(n)
				}
				continue
			}
			if err != nil {
				t.Fatal(err)
			}
			count := map[string]int{}
			for _, i := range order {
				c, ok := s.Self(i)
				if !ok {
					t.Fatal(i)
				}
				count[c.Role]++
				if c.Role == "mrWhite" {
					if c.Word != nil {
						t.Fatal("white word")
					}
				} else if *c.Word != map[string]string{"civilian": "A", "undercover": "B"}[c.Role] {
					t.Fatal("wrong word")
				}
			}
			if count["undercover"] != 1+n/9 || count["mrWhite"] > 1 || (count["mrWhite"] == 1) != white {
				t.Fatal(count)
			}
			if _, ok := s.Self(0); ok {
				t.Fatal("foreign seat")
			}
		}
		order[0] = 1
		if _, err := Start(n, order, false, Pair{"A", "B"}); err == nil {
			t.Fatal("duplicate")
		}
	}
}
