package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestAnyOtherVersionIsOfferedButNotToADevBuild(t *testing.T) {
	cases := []struct {
		current, latest string
		offered         bool
	}{
		{"1.3.0", "1.4.0", true},
		{"1.4.0", "1.3.0", true},
		{"1.4.0", "1.4.0", false},
		{"1.4.0", "", false},
		{Dev, "1.4.0", false},
	}
	for _, c := range cases {
		if got := Offered(c.current, c.latest); got != c.offered {
			t.Errorf("%s → %q: %v", c.current, c.latest, got)
		}
	}
}

func TestTheServerIsAskedOnceADay(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	if !Due(time.Time{}, now) || Due(now.Add(-time.Hour), now) || !Due(now.Add(-25*time.Hour), now) {
		t.Fatal("asked at the wrong times")
	}
	// A clock set back does not silence it for ever.
	if !Due(now.Add(time.Hour), now) {
		t.Fatal("a check from the future was taken as recent")
	}
}

func server(t *testing.T, build []byte, sum string) *httptest.Server {
	t.Helper()
	file := FileFor(runtime.GOOS, runtime.GOARCH)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/cli/version", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(Release{Version: "2.0.0", SHA256: map[string]string{file: sum}})
	})
	mux.HandleFunc("/api/cli/downloads/"+file, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(build)
	})
	stand := httptest.NewServer(mux)
	t.Cleanup(stand.Close)
	return stand
}

func TestApplyReplacesTheCommandWithTheCheckedBuild(t *testing.T) {
	build := []byte("the new build")
	digest := sha256.Sum256(build)
	stand := server(t, build, hex.EncodeToString(digest[:]))
	exe := filepath.Join(t.TempDir(), "renkei")
	if err := os.WriteFile(exe, []byte("the old build"), 0o755); err != nil {
		t.Fatal(err)
	}
	release, err := Check(context.Background(), stand.URL)
	if err != nil || release.Version != "2.0.0" {
		t.Fatalf("check: %v %v", release, err)
	}
	if err := Apply(context.Background(), stand.URL, release, exe); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "the new build" {
		t.Fatalf("the command is now %q", got)
	}
	if info, _ := os.Stat(exe); runtime.GOOS != "windows" && info.Mode().Perm()&0o100 == 0 {
		t.Fatal("the new build cannot be run")
	}
}

func TestABuildThatDoesNotMatchItsChecksumReplacesNothing(t *testing.T) {
	stand := server(t, []byte("tampered"), hex.EncodeToString(make([]byte, 32)))
	dir := t.TempDir()
	exe := filepath.Join(dir, "renkei")
	if err := os.WriteFile(exe, []byte("the old build"), 0o755); err != nil {
		t.Fatal(err)
	}
	release, _ := Check(context.Background(), stand.URL)
	if err := Apply(context.Background(), stand.URL, release, exe); err == nil {
		t.Fatal("a mismatched build was taken")
	}
	if got, _ := os.ReadFile(exe); string(got) != "the old build" {
		t.Fatalf("the command was changed to %q", got)
	}
	if left, _ := os.ReadDir(dir); len(left) != 1 {
		t.Fatalf("the download was left behind: %v", left)
	}
}
