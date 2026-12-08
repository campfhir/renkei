//go:build !darwin && !windows

package keychain

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

// The Secret Service (GNOME Keyring, KWallet), through libsecret's
// secret-tool. A secret is handed to it on its standard input. A machine
// without the tool, or with no desktop session for the service to run
// in, has no keychain.

func tool() (string, error) {
	path, err := exec.LookPath("secret-tool")
	if err != nil || os.Getenv("DBUS_SESSION_BUS_ADDRESS") == "" {
		return "", ErrUnavailable
	}
	return path, nil
}

func attributes(server string) []string {
	return []string{"service", service, "account", server}
}

func set(server, secret string) error {
	path, err := tool()
	if err != nil {
		return err
	}
	store := exec.Command(path, append([]string{"store", "--label", service + " (" + server + ")"}, attributes(server)...)...)
	store.Stdin = strings.NewReader(secret)
	if out, err := store.CombinedOutput(); err != nil {
		// No service answering (no keyring daemon) reads as no keychain.
		if strings.Contains(string(out), "org.freedesktop") {
			return ErrUnavailable
		}
		return fmt.Errorf("the keychain refused: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func get(server string) (string, error) {
	path, err := tool()
	if err != nil {
		return "", err
	}
	out, err := exec.Command(path, append([]string{"lookup"}, attributes(server)...)...).Output()
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit) && len(exit.Stderr) == 0:
		return "", ErrNotFound // secret-tool says nothing when there is nothing.
	case err != nil:
		return "", ErrUnavailable
	case len(out) == 0:
		return "", ErrNotFound
	}
	return string(out), nil
}

func remove(server string) error {
	path, err := tool()
	if err != nil {
		return err
	}
	// Clearing what is not there is not an error to secret-tool either.
	return exec.Command(path, append([]string{"clear"}, attributes(server)...)...).Run()
}
