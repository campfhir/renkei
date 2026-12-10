// Package machine holds this machine on the line for a local code
// project.
//
// One event stream stays open to the web app for as long as the CLI runs
// (POST /api/code/local/projects/:id/machine). Down it come the tool calls
// of the person's chats in the project; each is run in the folder
// (package tools) and its answer posted back. A "cancel" — Stop was
// pressed, or the call's time ran out — kills what is running for that
// call.
//
// The line is expected to drop: a deploy, a laptop lid, a train tunnel.
// It is opened again with a growing pause, and the server hands out again
// what was not answered; a call already running here is not started
// twice, and an answer that could not be delivered is offered again.
package machine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/sse"
	"github.com/campfhir/renkei/apps/cli/internal/tools"
	"github.com/campfhir/renkei/apps/cli/internal/watch"
)

const (
	retryFirst     = time.Second
	retryMax       = 15 * time.Second
	answerAttempts = 4
	// answersKept are kept in case the server asks for one again after a
	// dropped line.
	answersKept = 50
)

// Line is the state of the line, as the terminal is told it.
type Line struct {
	// Connected, or Refused (the server will not have this machine: signed
	// out, the project gone; no retry), or neither: off the line and
	// trying again.
	Connected bool
	Refused   bool
	// Status is the refusal's HTTP status.
	Status int
	Why    string
	// Unreachable: off the line because the server could not be reached
	// at all, rather than because it closed the line.
	Unreachable bool
}

// Runner carries out one tool call; tools.Run in the real command.
type Runner func(ctx context.Context, root, tool string, in tools.Input) tools.Answer

type Options struct {
	ProjectID string
	Root      string
	Run       Runner
	// OnLine hears each change of the line's state.
	OnLine func(Line)
	// SendsQueue tells the server this machine sends its chats' queue
	// when a reply ends (the full screen does), so the page holds back.
	SendsQueue bool
	// Watch tells the server when the folder changes, for a project page
	// open on its files (package watch).
	Watch bool
}

type held struct {
	client  *api.Client
	options Options
	ctx     context.Context

	mu        sync.Mutex
	machineID string
	running   map[string]context.CancelFunc
	answers   map[string]tools.Answer
	// order is the kept answers' call ids, oldest first.
	order []string
}

// pause waits, or returns early when ctx is done.
func pause(ctx context.Context, wait time.Duration) {
	select {
	case <-time.After(wait):
	case <-ctx.Done():
	}
}

// deliver posts a call's answer, a few times over if it must.
func (h *held) deliver(callID string, answer tools.Answer) {
	h.mu.Lock()
	path := fmt.Sprintf("/api/code/local/machines/%s/calls/%s", h.machineID, callID)
	h.mu.Unlock()
	for attempt := 1; attempt <= answerAttempts && h.ctx.Err() == nil; attempt++ {
		posted, err := h.client.Request(h.ctx, "POST", path, answer)
		// Taken, or no longer wanted (stopped, timed out, already
		// answered): either way done.
		if err == nil && (posted.OK() || posted.Status == 404 || posted.Status == 409) {
			h.mu.Lock()
			delete(h.answers, callID)
			h.mu.Unlock()
			return
		}
		pause(h.ctx, retryFirst*time.Duration(attempt))
	}
}

// changed tells the server the folder changed, once a burst settles. A
// change while off the line is not told: the page reads the folder
// again when the machine is back.
func (h *held) changed() {
	h.mu.Lock()
	machineID := h.machineID
	h.mu.Unlock()
	if machineID == "" {
		return
	}
	ctx, done := context.WithTimeout(h.ctx, 10*time.Second)
	defer done()
	_, _ = h.client.Request(ctx, "POST", fmt.Sprintf("/api/code/local/machines/%s/changes", machineID), nil)
}

// take is a call the server handed out. It is run unless it is already
// running here or was already answered. The call is on the books before
// take returns, so a cancel that follows it on the line finds it.
func (h *held) take(callID, tool string, in tools.Input) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if kept, answered := h.answers[callID]; answered {
		go h.deliver(callID, kept)
		return
	}
	if _, underway := h.running[callID]; underway {
		return
	}
	ctx, cancel := context.WithCancel(h.ctx)
	h.running[callID] = cancel
	go h.run(ctx, cancel, callID, tool, in)
}

func (h *held) run(ctx context.Context, cancel context.CancelFunc, callID, tool string, in tools.Input) {
	answer := h.options.Run(ctx, h.options.Root, tool, in)

	h.mu.Lock()
	delete(h.running, callID)
	canceled := ctx.Err() != nil
	cancel()
	if !canceled {
		h.answers[callID] = answer
		h.order = append(h.order, callID)
		if len(h.order) > answersKept {
			delete(h.answers, h.order[0])
			h.order = h.order[1:]
		}
	}
	h.mu.Unlock()
	// A canceled call is not answered: the server has already told the
	// model it was stopped.
	if !canceled {
		h.deliver(callID, answer)
	}
}

// event is the data of the line's three events: "machine" carries the id
// this machine was given, "call" a tool call to run, "cancel" a call to
// kill.
type event struct {
	ID    string      `json:"id"`
	Tool  string      `json:"tool"`
	Input tools.Input `json:"input"`
}

func (h *held) on(name string, data event, tell func(Line)) {
	switch {
	case data.ID == "":
	case name == "machine":
		h.mu.Lock()
		h.machineID = data.ID
		h.mu.Unlock()
		tell(Line{Connected: true})
	case name == "call" && data.Tool != "":
		h.take(data.ID, data.Tool, data.Input)
	case name == "cancel":
		h.mu.Lock()
		if cancel, underway := h.running[data.ID]; underway {
			cancel()
		}
		h.mu.Unlock()
	}
}

// Hold keeps the machine on the line until ctx is done; then what is
// running for it is killed. The first state the line settles in —
// connected, or refused — is answered on the channel.
func Hold(ctx context.Context, client *api.Client, options Options) <-chan Line {
	h := &held{
		client: client, options: options, ctx: ctx,
		running: map[string]context.CancelFunc{}, answers: map[string]tools.Answer{},
	}
	first := make(chan Line, 1)
	tell := func(line Line) {
		if options.OnLine != nil {
			options.OnLine(line)
		}
		if line.Connected || line.Refused {
			select {
			case first <- line:
			default:
			}
		}
	}
	if options.Watch {
		_ = watch.Folder(ctx, options.Root, h.changed)
	}
	label, _ := os.Hostname()
	hello := map[string]any{"label": label, "root": options.Root, "sendsQueue": options.SendsQueue}
	path := fmt.Sprintf("/api/code/local/projects/%s/machine", options.ProjectID)

	go func() {
		wait := retryFirst
		for ctx.Err() == nil {
			err := client.Stream(ctx, "POST", path, hello, "", func(received sse.Event) error {
				var data event
				if json.Unmarshal([]byte(received.Data), &data) == nil {
					if received.Name == "machine" {
						wait = retryFirst
					}
					h.on(received.Name, data, tell)
				}
				return nil
			})
			if ctx.Err() != nil {
				return
			}
			why := "the line closed"
			var refused *api.Refused
			if errors.As(err, &refused) && refused.Status >= 400 && refused.Status < 500 {
				tell(Line{Refused: true, Status: refused.Status, Why: refused.Why})
				return
			}
			if err != nil {
				why = err.Error()
			}
			tell(Line{Why: why, Unreachable: api.Unreachable(err)})
			pause(ctx, wait)
			wait = min(wait*2, retryMax)
		}
	}()
	return first
}
