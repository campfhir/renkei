//go:build !windows

package tools

import (
	"os"
	"os/exec"
	"syscall"
)

func shell(command string) (string, []string) {
	name := os.Getenv("SHELL")
	if name == "" {
		name = "/bin/sh"
	}
	return name, []string{"-c", command}
}

// ownGroup puts the process in a group of its own, so that what it starts
// can be killed with it.
func ownGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func killTree(cmd *exec.Cmd) {
	if cmd.Process != nil {
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
}
