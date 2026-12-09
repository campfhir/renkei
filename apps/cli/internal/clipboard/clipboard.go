// Package clipboard reads the image on the system's clipboard — a
// screenshot just taken — into a file, with the system's own tools: there
// is no one way to ask a terminal for it.
package clipboard

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

// ErrNoImage: the clipboard holds no image, or this machine has no tool
// to read one with; the error's text says which.
var ErrNoImage = errors.New("no image on the clipboard")

// run runs a tool; when stdoutTo is set, what it prints is the image.
func run(stdoutTo string, name string, args ...string) error {
	tool := exec.Command(name, args...)
	if stdoutTo == "" {
		return tool.Run()
	}
	image, err := tool.Output()
	if err != nil {
		return err
	}
	return os.WriteFile(stdoutTo, image, 0o600)
}

func has(tool string) bool {
	_, err := exec.LookPath(tool)
	return err == nil
}

// Image writes the clipboard's image to a new PNG file in dir and
// answers its path.
func Image(dir string) (string, error) {
	file := filepath.Join(dir, "clipboard.png")
	var err error
	switch runtime.GOOS {
	case "darwin":
		script := fmt.Sprintf(
			`set png to (the clipboard as «class PNGf»)
set out to open for access POSIX file %q with write permission
write png to out
close access out`, file)
		err = run("", "osascript", "-e", script)
	case "windows":
		script := fmt.Sprintf(
			`Add-Type -AssemblyName System.Windows.Forms; $image = [System.Windows.Forms.Clipboard]::GetImage(); if ($image -eq $null) { exit 1 }; $image.Save('%s')`, file)
		err = run("", "powershell", "-NoProfile", "-Command", script)
	default:
		switch {
		case os.Getenv("WAYLAND_DISPLAY") != "" && has("wl-paste"):
			err = run(file, "wl-paste", "--type", "image/png")
		case has("xclip"):
			err = run(file, "xclip", "-selection", "clipboard", "-t", "image/png", "-o")
		default:
			return "", fmt.Errorf("%w: install wl-clipboard or xclip to paste images, or use /attach <file>", ErrNoImage)
		}
	}
	if info, statErr := os.Stat(file); err != nil || statErr != nil || info.Size() == 0 {
		_ = os.Remove(file)
		return "", ErrNoImage
	}
	return file, nil
}
