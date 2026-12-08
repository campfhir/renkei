// Package store is what this machine remembers between runs, in the
// person's own config folder and nowhere in the project: which server it
// is signed in to, on what session and with what key, and which local
// code project each folder belongs to. The chats themselves are the
// server's; nothing of them is kept here.
//
// The session is as good as the person's sign-in, and the user key opens
// what Renkei keeps encrypted for them. The file is written readable by
// its owner only; "renkei logout" takes both out of it.
package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
)

// Trust is which key service this machine seals the person's key to: the
// instance keys it has sealed to before, and the signing keys whose word
// it takes for a new one.
type Trust struct {
	InstanceKeys []string `json:"instanceKeys"`
	SigningKeys  []string `json:"signingKeys"`
}

type Stored struct {
	Server  string `json:"server"`
	Session string `json:"session"`
	// UserKey is the person's user key, base64: what lets this machine
	// connect the key to its session again after the key service restarts.
	UserKey string `json:"userKey"`
	Trust   Trust  `json:"trust"`
	// Projects is the local code project of each folder, by the folder's
	// absolute path.
	Projects map[string]string `json:"projects"`
	// Accepted are the folders whose "this runs on your machine" notice
	// was accepted.
	Accepted []string `json:"accepted"`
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
