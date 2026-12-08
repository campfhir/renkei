package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A machine with no keychain: the sign-in is kept in the file.
func TestWithNoKeychainTheSignInIsKeptInTheOwnersFile(t *testing.T) {
	t.Setenv("RENKEI_CONFIG_DIR", t.TempDir())
	t.Setenv("RENKEI_KEYCHAIN", "file")

	stored := Read()
	stored.Server = "https://renkei.example.com"
	inKeychain, err := stored.KeepSignIn(SignIn{Session: "a-session", UserKey: "a-key"})
	if err != nil || inKeychain {
		t.Fatalf("in keychain %v, %v", inKeychain, err)
	}
	stored.Projects["/work"] = "p1"
	if err := Write(stored); err != nil {
		t.Fatal(err)
	}

	read := Read()
	if read.SignedIn() != (SignIn{Session: "a-session", UserKey: "a-key"}) || read.Projects["/work"] != "p1" {
		t.Fatalf("read %+v", read)
	}
	if info, _ := os.Stat(filepath.Join(os.Getenv("RENKEI_CONFIG_DIR"), "cli.json")); info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("the file is readable by others: %v", info.Mode().Perm())
	}

	read.ForgetSignIn()
	_ = Write(read)
	content, _ := os.ReadFile(filepath.Join(os.Getenv("RENKEI_CONFIG_DIR"), "cli.json"))
	if Read().SignedIn() != (SignIn{}) || strings.Contains(string(content), "a-session") {
		t.Fatalf("still there: %s", content)
	}
}
