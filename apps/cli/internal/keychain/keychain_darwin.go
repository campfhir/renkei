package keychain

import (
	"bytes"
	"errors"
	"fmt"
	"os/exec"
	"strings"
)

// The macOS Keychain, through /usr/bin/security. A secret is handed to it
// on its standard input (its interactive mode), never as an argument,
// where any process on the machine could read it.

const security = "/usr/bin/security"

// notFound is security's exit status for an item that is not there.
const notFound = 44

// quoted is a value as security's interactive mode reads one.
func quoted(value string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(value) + `"`
}

func run(args ...string) (string, error) {
	out, err := exec.Command(security, args...).Output()
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit) && exit.ExitCode() == notFound:
		return "", ErrNotFound
	case errors.Is(err, exec.ErrNotFound):
		return "", ErrUnavailable
	case err != nil:
		return "", fmt.Errorf("the keychain refused: %w", err)
	}
	return strings.TrimRight(string(out), "\n"), nil
}

func set(server, secret string) error {
	// -U replaces the item if it is there.
	command := fmt.Sprintf("add-generic-password -U -s %s -a %s -w %s\n",
		quoted(service), quoted(server), quoted(secret))
	add := exec.Command(security, "-i")
	add.Stdin = bytes.NewBufferString(command)
	if out, err := add.CombinedOutput(); err != nil {
		return fmt.Errorf("the keychain refused: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func get(server string) (string, error) {
	return run("find-generic-password", "-s", service, "-a", server, "-w")
}

func remove(server string) error {
	_, err := run("delete-generic-password", "-s", service, "-a", server)
	return err
}
