//go:build windows

package tools

import (
	"os"
	"os/exec"
	"strconv"
)

func shell(command string) (string, []string) {
	name := os.Getenv("ComSpec")
	if name == "" {
		name = "cmd.exe"
	}
	return name, []string{"/d", "/s", "/c", command}
}

func ownGroup(*exec.Cmd) {}

// killTree asks taskkill for the process and everything under it.
func killTree(cmd *exec.Cmd) {
	if cmd.Process == nil {
		return
	}
	_ = exec.Command("taskkill", "/pid", strconv.Itoa(cmd.Process.Pid), "/t", "/f").Run()
	_ = cmd.Process.Kill()
}
