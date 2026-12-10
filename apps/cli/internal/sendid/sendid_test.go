package sendid

import (
	"regexp"
	"testing"
)

func TestNewIsAVersionFourUUIDAndNeverTheSame(t *testing.T) {
	shape := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	seen := map[string]bool{}
	for range 100 {
		id := New()
		if !shape.MatchString(id) {
			t.Fatalf("not a version 4 UUID: %s", id)
		}
		if seen[id] {
			t.Fatalf("drawn twice: %s", id)
		}
		seen[id] = true
	}
}
