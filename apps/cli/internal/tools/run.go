package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

const (
	runDefaultTimeout = 120 * time.Second
	runMaxTimeout     = 10 * time.Minute
	runDefaultChars   = 30_000
	// streamBuffer is what is kept of each stream while a command runs;
	// the answer is clipped further.
	streamBuffer = 2_000_000
)

// ran is how a process ended.
type ran struct {
	exitCode  int
	started   bool
	stdout    string
	stderr    string
	timedOut  bool
	stopped   bool
	truncated bool
	took      time.Duration
	timeout   time.Duration
}

func (r ran) ok() bool {
	return r.started && r.exitCode == 0 && !r.timedOut && !r.stopped
}

// capped keeps the first streamBuffer bytes written to it.
type capped struct {
	buf       bytes.Buffer
	truncated bool
}

func (c *capped) Write(p []byte) (int, error) {
	if room := streamBuffer - c.buf.Len(); room < len(p) {
		c.truncated = true
		c.buf.Write(p[:max(room, 0)])
	} else {
		c.buf.Write(p)
	}
	return len(p), nil
}

// runProcess runs a program to its end, its time limit or a Stop (ctx),
// keeping both streams. At either of the last two the whole process tree
// is killed, not only the program: what a command started ends with it.
func runProcess(ctx context.Context, dir string, timeout time.Duration, name string, args ...string) ran {
	limited, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	var stdout, stderr capped
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	ownGroup(cmd)

	result := ran{timeout: timeout}
	begun := time.Now()
	if err := cmd.Start(); err != nil {
		result.stderr = err.Error()
		return result
	}
	result.started = true
	exited := make(chan error, 1)
	go func() { exited <- cmd.Wait() }()

	var err error
	select {
	case err = <-exited:
	case <-limited.Done():
		killTree(cmd)
		err = <-exited
		// The person's Stop wins over the clock when both have come.
		result.stopped = ctx.Err() != nil
		result.timedOut = !result.stopped
	}
	result.took = time.Since(begun)
	result.stdout, result.stderr = stdout.buf.String(), stderr.buf.String()
	result.truncated = stdout.truncated || stderr.truncated
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		result.exitCode = exit.ExitCode()
	}
	return result
}

// renderRun is how a command's answer reads to the model: the verdict
// first, then both streams.
func renderRun(r ran, maxChars int) Answer {
	var head string
	switch {
	case !r.started:
		return failed("The command could not be started: %s", r.stderr)
	case r.stopped:
		head = "STOPPED — the person stopped the turn and the command was killed; it did not finish"
	case r.timedOut:
		head = fmt.Sprintf("TIMED OUT after %.0fs — the process tree was killed", r.timeout.Seconds())
	case r.exitCode < 0:
		head = "killed by a signal"
	default:
		head = fmt.Sprintf("exit %d", r.exitCode)
	}
	stdout := clip(trimEnd(r.stdout), maxChars*7/10)
	stderr := clip(trimEnd(r.stderr), max(200, maxChars-len(stdout)))
	parts := []string{fmt.Sprintf("%s (%.1fs)", head, r.took.Seconds())}
	if r.truncated {
		parts = append(parts, "[output exceeded the buffer and was cut]")
	}
	parts = append(parts, "--- stdout ---\n"+orNone(stdout), "--- stderr ---\n"+orNone(stderr))
	return Answer{Text: strings.Join(parts, "\n"), IsError: !r.ok()}
}

func orNone(text string) string {
	if text == "" {
		return "(none)"
	}
	return text
}

// runCommand is code_run: a command in the project folder, in the
// person's own shell, as the person. Nothing confines it. That is what
// makes it useful — the project's toolchain, its logins, its git — and why
// the server may ask the person first (the high-risk list). What is
// promised here is only that it ends.
func runCommand(ctx context.Context, root string, in Input) Answer {
	timeout := runDefaultTimeout
	if seconds, ok := in.num("timeoutSeconds"); ok && seconds > 0 {
		timeout = min(time.Duration(seconds)*time.Second, runMaxTimeout)
	}
	maxChars := runDefaultChars
	if chars, ok := in.num("maxChars"); ok && chars > 0 {
		maxChars = chars
	}
	name, args := shell(in.str("command"))
	return renderRun(runProcess(ctx, root, timeout, name, args...), maxChars)
}
