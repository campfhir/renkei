// Package update keeps the renkei command at the version its server hands
// out: the server says which version its builds are and each one's
// SHA-256 (`GET /api/cli/version`, written by build.sh), and Apply
// downloads the build for this machine, checks it, and puts it in place
// of the running file.
//
// A command built from a checkout says it is "dev" and is never offered
// one: whoever built it chose what it is.
package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Dev is the version of a command not built for a release.
const Dev = "dev"

// CheckEvery is how often the command asks its server on its own.
const CheckEvery = 24 * time.Hour

// Release is the server's answer: the version of its builds (empty when
// it has none) and each build's SHA-256 by file name.
type Release struct {
	Version string            `json:"version"`
	SHA256  map[string]string `json:"sha256"`
}

// Offered says whether a command at current should offer the server's
// version: any version other than its own, newer or older, since the
// command speaks the server's API and should be the one it hands out.
func Offered(current, latest string) bool {
	return current != Dev && latest != "" && latest != current
}

// Due says whether the command should ask its server again, having last
// asked at last.
func Due(last, now time.Time) bool {
	return last.IsZero() || now.Sub(last) >= CheckEvery || now.Before(last)
}

// FileFor is the name of the build for a system and processor, as
// build.sh writes it.
func FileFor(goos, goarch string) string {
	name := "renkei-" + goos + "-" + goarch
	if goos == "windows" {
		name += ".exe"
	}
	return name
}

// Check asks the server which version it hands out.
func Check(ctx context.Context, server string) (Release, error) {
	var release Release
	response, err := get(ctx, strings.TrimRight(server, "/")+"/api/cli/version")
	if err != nil {
		return release, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return release, fmt.Errorf("the server answered %d", response.StatusCode)
	}
	err = json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&release)
	return release, err
}

func get(ctx context.Context, address string) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	return http.DefaultClient.Do(request)
}

// most is the largest build Apply will take.
const most = 256 << 20

// Apply downloads the build for this machine from the server, checks it
// against the release's SHA-256, and replaces the file at exe with it.
// The running command goes on as it was; the next start is the new one.
func Apply(ctx context.Context, server string, release Release, exe string) error {
	file := FileFor(runtime.GOOS, runtime.GOARCH)
	want := release.SHA256[file]
	if want == "" {
		return fmt.Errorf("the server has no build for this machine (%s)", file)
	}
	response, err := get(ctx, strings.TrimRight(server, "/")+"/api/cli/downloads/"+file)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("the download answered %d", response.StatusCode)
	}
	// Beside the running file, so the last step is a rename on one disk.
	dir := filepath.Dir(exe)
	temp, err := os.CreateTemp(dir, ".renkei-update-*")
	if err != nil {
		return fmt.Errorf("cannot write beside %s: %w", exe, err)
	}
	defer os.Remove(temp.Name())
	hash := sha256.New()
	written, err := io.Copy(io.MultiWriter(temp, hash), io.LimitReader(response.Body, most+1))
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	switch {
	case err != nil:
		return err
	case written > most:
		return errors.New("the download is larger than any build")
	case hex.EncodeToString(hash.Sum(nil)) != strings.ToLower(want):
		return errors.New("the download does not match the server's checksum; nothing was replaced")
	}
	if err := os.Chmod(temp.Name(), 0o755); err != nil {
		return err
	}
	return replace(temp.Name(), exe)
}

// replace puts the file at from in place of exe. Windows will not
// overwrite a running program but lets it be renamed, so it is moved
// aside first (and cleared away at the next start, by Tidy).
func replace(from, exe string) error {
	if runtime.GOOS != "windows" {
		return os.Rename(from, exe)
	}
	aside := exe + ".old"
	_ = os.Remove(aside)
	if err := os.Rename(exe, aside); err != nil {
		return err
	}
	if err := os.Rename(from, exe); err != nil {
		_ = os.Rename(aside, exe)
		return err
	}
	return nil
}

// Tidy removes what an update on Windows set aside.
func Tidy(exe string) {
	_ = os.Remove(exe + ".old")
}

// Executable is the path of the running command, links followed.
func Executable() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(exe)
}
