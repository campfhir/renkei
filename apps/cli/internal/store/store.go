// Package store is what this machine remembers between runs, in the
// person's own config folder and nowhere in the project: which server it
// is signed in to, which key service it trusts, and which local code
// project each folder belongs to. The chats themselves are the server's;
// nothing of them is kept here.
//
// The sign-in itself — the session, as good as the person's own, and the
// user key that opens what Renkei keeps encrypted for them — is kept in
// the system's keychain (package keychain), not in the file. Only a
// machine with no keychain keeps it in the file, which is written
// readable by its owner only. "renkei logout" removes it from either.
package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/keychain"
)

// Trust is which key service this machine seals the person's key to: the
// instance keys it has sealed to before, and the signing keys whose word
// it takes for a new one.
type Trust struct {
	InstanceKeys []string `json:"instanceKeys"`
	SigningKeys  []string `json:"signingKeys"`
}

// SignIn is the secret part of what is remembered: the session and the
// person's user key (base64), which lets this machine connect the key to
// its session again after the key service restarts.
type SignIn struct {
	Session string `json:"session"`
	UserKey string `json:"userKey"`
}

type Stored struct {
	Server string `json:"server"`
	// SignIn is here only on a machine with no keychain; see SignedIn.
	SignIn
	Trust Trust `json:"trust"`
	// Projects is the local code project of each folder, by the folder's
	// absolute path.
	Projects map[string]string `json:"projects"`
	// Accepted are the folders whose "this runs on your machine" notice
	// was accepted.
	Accepted []string `json:"accepted"`
	// UpdateCheckedAt is when the server was last asked which version it
	// hands out, and UpdateSeen what it said (package update).
	UpdateCheckedAt time.Time `json:"updateCheckedAt,omitzero"`
	UpdateSeen      string    `json:"updateSeen,omitempty"`
}

// SignedIn is the sign-in for the remembered server: the keychain's,
// else the file's.
func (s Stored) SignedIn() SignIn {
	if kept, err := keychain.Get(s.Server); err == nil {
		var signIn SignIn
		if json.Unmarshal([]byte(kept), &signIn) == nil {
			return signIn
		}
	}
	return s.SignIn
}

// KeepSignIn puts the sign-in in the keychain and takes it out of the
// file; inKeychain is false on a machine with none, where it stays in the
// file. Write still has to be called.
func (s *Stored) KeepSignIn(signIn SignIn) (inKeychain bool, err error) {
	secret, err := json.Marshal(signIn)
	if err != nil {
		return false, err
	}
	switch err := keychain.Set(s.Server, string(secret)); {
	case err == nil:
		s.SignIn = SignIn{}
		return true, nil
	case errors.Is(err, keychain.ErrUnavailable):
		s.SignIn = signIn
		return false, nil
	default:
		return false, err
	}
}

// ForgetSignIn removes the sign-in from the keychain and from the file.
func (s *Stored) ForgetSignIn() {
	_ = keychain.Delete(s.Server)
	s.SignIn = SignIn{}
}

func dir() string {
	if set := os.Getenv("RENKEI_CONFIG_DIR"); set != "" {
		return set
	}
	if roaming := os.Getenv("APPDATA"); runtime.GOOS == "windows" && roaming != "" {
		return filepath.Join(roaming, "renkei")
	}
	if config := os.Getenv("XDG_CONFIG_HOME"); config != "" {
		return filepath.Join(config, "renkei")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "renkei")
}

func file() string { return filepath.Join(dir(), "cli.json") }

// Read is what is remembered; no file yet, or one that does not parse,
// reads as nothing.
func Read() Stored {
	var stored Stored
	if content, err := os.ReadFile(file()); err == nil {
		_ = json.Unmarshal(content, &stored)
	}
	if stored.Projects == nil {
		stored.Projects = map[string]string{}
	}
	return stored
}

func Write(stored Stored) error {
	if err := os.MkdirAll(dir(), 0o700); err != nil {
		return err
	}
	content, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return err
	}
	// Written beside and moved into place, so a run that is interrupted
	// never leaves half a file; 0600 from the start, not after.
	beside := file() + ".new"
	if err := os.WriteFile(beside, append(content, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(beside, file())
}
