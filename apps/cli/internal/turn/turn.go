// Package turn is one turn, from this terminal: the prompt goes up as it
// would from the page (POST /api/chat/chats/:id/turns), the turn runs on
// the server, and its stream is followed here until it ends. The model's
// file and command calls come back to this machine on its own line
// (package machine); this only watches, answers what the turn asks the
// person, and passes on a Stop.
package turn

import (
	"context"
	"encoding/json"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/sendid"
	"github.com/campfhir/renkei/apps/cli/internal/sse"
	"github.com/campfhir/renkei/apps/cli/internal/transcript"
)

// IO is the terminal, as a turn needs it.
type IO struct {
	Print func(transcript.Printed)
	// Decide answers a turn waiting on the person — may this tool run? —
	// with "once", "chat", "always" or "deny".
	Decide func(ask transcript.Printed) string
}

// End is how a turn ended. A message the server did not take never
// started: Error says why.
type End struct {
	Started bool
	Status  string
	Error   string
}

const (
	reconnect = time.Second
	// sendTries is how many times a send is posted while the server
	// cannot be reached, a growing pause apart, before it is given up.
	sendTries = 4
)

// start posts the message, again while the server cannot be reached
// (no answer, or a 5xx): every try names the same id, so one that did
// reach the server and lost its answer starts one turn, not two.
func start(ctx context.Context, client *api.Client, chatID, text string) (api.Answer, error) {
	body := map[string]string{"text": text, "sendId": sendid.New()}
	var sent api.Answer
	var err error
	for try := 1; ; try++ {
		sent, err = client.Request(ctx, "POST", "/api/chat/chats/"+chatID+"/turns", body)
		down := err != nil || sent.Status >= 500
		if !down || try == sendTries || ctx.Err() != nil {
			return sent, err
		}
		select {
		case <-time.After(reconnect * time.Duration(try)):
		case <-ctx.Done():
			return sent, ctx.Err()
		}
	}
}

// Run sends the message and follows its turn to the end. stop is done
// when the person stops the turn (Ctrl-C).
func Run(ctx context.Context, stop <-chan struct{}, client *api.Client, chatID, text string, io IO) End {
	sent, err := start(ctx, client, chatID, text)
	if err != nil {
		return End{Error: err.Error()}
	}
	turnID := sent.Text("turnId")
	if !sent.OK() || turnID == "" {
		return End{Error: sent.Why()}
	}
	path := "/api/chat/chats/" + chatID + "/turns/" + turnID

	watching, done := context.WithCancel(ctx)
	defer done()
	go func() {
		select {
		case <-stop:
			// Stop is the server's to carry out: the turn ends there, and
			// its end arrives on the stream.
			_, _ = client.Request(watching, "POST", path+"/cancel", nil)
		case <-watching.Done():
		}
	}()

	shown := transcript.New()
	lastEventID := ""
	var end *End
	for ctx.Err() == nil {
		// An error here is the line dropping: the turn is still running
		// there, and is picked up again from the last event seen.
		_ = client.Stream(watching, "GET", path+"/stream", nil, lastEventID, func(event sse.Event) error {
			if event.ID != "" {
				lastEventID = event.ID
			}
			var parsed map[string]any
			if json.Unmarshal([]byte(event.Data), &parsed) != nil {
				return nil
			}
			for _, item := range shown.Take(parsed) {
				if item.Kind == transcript.End {
					end = &End{Started: true, Status: item.Status, Error: item.Text}
					return context.Canceled
				}
				io.Print(item)
				if item.Kind == transcript.Ask {
					// Answered beside the stream: the turn's own events
					// keep arriving meanwhile.
					go func() {
						answer := map[string]string{"toolUseId": item.ToolUseID, "decision": io.Decide(item)}
						_, _ = client.Request(watching, "POST", path+"/permission", answer)
					}()
				}
			}
			return nil
		})
		if end != nil {
			return *end
		}
		select {
		case <-time.After(reconnect):
		case <-ctx.Done():
		}
	}
	return End{Started: true, Status: "canceled"}
}
