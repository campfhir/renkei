// Package keychain keeps this machine's sign-in in the operating system's
// own store for secrets — the macOS Keychain, the Windows Credential
// Manager, the Secret Service on Linux — under the server it belongs to.
// Each system's file says how it is reached; none needs anything but
// what the system ships.
//
// A machine without one (a server with no desktop session) answers
// ErrUnavailable, and the caller keeps the secret in its own file
// instead (package store).
package keychain

import (
	"errors"
	"os"
)

// service is the name the items are kept under, beside the server's
// address as the account.
const service = "Renkei CLI"

var (
	// ErrUnavailable: this machine has no keychain to use.
	ErrUnavailable = errors.New("this machine has no keychain")
	// ErrNotFound: the keychain holds nothing for that server.
	ErrNotFound = errors.New("nothing is kept for that server")
)

// off says the person (or a test) asked for the file instead:
// RENKEI_KEYCHAIN=file.
func off() bool { return os.Getenv("RENKEI_KEYCHAIN") == "file" }

// Set keeps a secret for a server, replacing the one already there.
func Set(server, secret string) error {
	if off() {
		return ErrUnavailable
	}
	return set(server, secret)
}

// Get is the secret kept for a server.
func Get(server string) (string, error) {
	if off() {
		return "", ErrUnavailable
	}
	return get(server)
}

// Delete forgets a server's secret; one that is not there is no error.
func Delete(server string) error {
	if off() {
		return ErrUnavailable
	}
	if err := remove(server); err != nil && !errors.Is(err, ErrNotFound) {
		return err
	}
	return nil
}
