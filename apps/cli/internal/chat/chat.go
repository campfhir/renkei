// Package chat is one chat on the server, as a terminal works with it:
// its thread and settings, the models to pick from, and what the page's
// message box does — send, queue, resend, stop, attach — each the page's
// own request (apps/web/app/api/chat). Nothing is drawn here.
package chat

import (
	"context"
	"encoding/json"
	"errors"
	"mime"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/sse"
	"github.com/campfhir/renkei/apps/cli/internal/thread"
)

// Chat is a chat's settings and state as the server answers them.
type Chat struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// SpaceID is the space the chat belongs to, whose team of bots comes
	// first among those to ask.
	SpaceID  string `json:"spaceId"`
	ModelID  string `json:"llmModelId"`
	Thinking bool   `json:"thinkingEnabled"`
	Auto     bool   `json:"autoMode"`
	// ActiveTurn is the turn running when the chat was read, if one was.
	ActiveTurn *thread.Turn `json:"activeTurn"`
	Queue      []Queued     `json:"queue"`
	// ContextTokens is what the next request will carry; nil before any reply.
	ContextTokens *int `json:"contextTokens"`
}

// Queued is a send held behind the running turn: a message, or a
// compaction pass (Kind "compact", no Input). ID is the handle the
// client that queued it gave it.
type Queued struct {
	ID    int64        `json:"id"`
	Kind  string       `json:"kind"`
	Input *QueuedInput `json:"input,omitempty"`
	// From is "machine" for what was queued here: sent before the page's
	// when both wait, so the person at the machine wins a tie.
	From string `json:"from,omitempty"`
	// SendID is the id it goes out with, drawn when it was queued: whoever
	// sends it — this machine or a page — names the same id, so it starts
	// one turn however many try.
	SendID string `json:"sendId,omitempty"`
}

type QueuedInput struct {
	Text        string              `json:"text"`
	Attachments []thread.Attachment `json:"attachments"`
	// Voice is the page's: kept so a queue written back loses nothing.
	Voice bool `json:"voice,omitempty"`
}

// Model is a model the person may pick. LimitReached says why they
// cannot start a turn on it right now, when they cannot.
type Model struct {
	ID               string `json:"id"`
	Label            string `json:"label"`
	Provider         string `json:"provider"`
	Model            string `json:"model"`
	IsDefault        bool   `json:"isDefault"`
	SupportsThinking bool   `json:"supportsThinking"`
	LimitReached     string `json:"limitReached"`
}

// Connector is one connector the chat may use, with how many tools it
// brings. Locked: the space keeps it on.
type Connector struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Tools  int    `json:"tools"`
	On     bool   `json:"on"`
	Locked bool   `json:"locked"`
}

// Bot is a bot the person may ask from the chat. OwnerName is whose it
// is when it is not the person's own; OnTeam, that it is on the space's
// team; InChat, that the chat hands it work without asking again.
type Bot struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	OwnerName   string `json:"ownerName"`
	OnTeam      bool   `json:"onTeam"`
	InChat      bool   `json:"inChat"`
}

type Client struct {
	API    *api.Client
	ChatID string
}

func (c Client) path(rest string) string {
	return "/api/chat/chats/" + c.ChatID + rest
}

// Load reads the chat and its thread.
func (c Client) Load(ctx context.Context) (Chat, []thread.Message, error) {
	var read struct {
		Chat     Chat             `json:"chat"`
		Messages []thread.Message `json:"messages"`
	}
	err := c.API.JSON(ctx, "GET", c.path(""), nil, &read)
	return read.Chat, read.Messages, err
}

func (c Client) Models(ctx context.Context) ([]Model, error) {
	var read struct {
		Models []Model `json:"models"`
	}
	err := c.API.JSON(ctx, "GET", "/api/chat/models", nil, &read)
	return read.Models, err
}

// Set changes one of the chat's settings: "title", "llmModelId", "thinkingEnabled"
// or "autoMode".
func (c Client) Set(ctx context.Context, setting string, value any) error {
	return c.API.JSON(ctx, "PATCH", c.path(""), map[string]any{setting: value}, nil)
}

// Tools are the connectors the chat may use, by label.
func (c Client) Tools(ctx context.Context) ([]Connector, error) {
	var read struct {
		Connectors []Connector `json:"connectors"`
	}
	err := c.API.JSON(ctx, "GET", c.path("/tools"), nil, &read)
	return read.Connectors, err
}

// SetTool switches one connector on or off for the chat, from its next
// message on, and answers the list as it then is.
func (c Client) SetTool(ctx context.Context, key string, on bool) ([]Connector, error) {
	var read struct {
		Connectors []Connector `json:"connectors"`
	}
	err := c.API.JSON(ctx, "PUT", c.path("/tools"), map[string]any{"connector": key, "on": on}, &read)
	return read.Connectors, err
}

// Bots are the bots the person may ask from the chat: those in it first,
// then the team of the space (spaceID, which may be empty), then the rest.
func (c Client) Bots(ctx context.Context, spaceID string) ([]Bot, error) {
	query := url.Values{"chatId": {c.ChatID}}
	if spaceID != "" {
		query.Set("spaceId", spaceID)
	}
	var read struct {
		Agents []Bot `json:"agents"`
	}
	err := c.API.JSON(ctx, "GET", "/api/chat/agents?"+query.Encode(), nil, &read)
	return read.Agents, err
}

// AddBot puts a bot in the chat; RemoveBot takes it out.
func (c Client) AddBot(ctx context.Context, botID string) error {
	return c.API.JSON(ctx, "POST", c.path("/members"), map[string]string{"agentId": botID}, nil)
}

func (c Client) RemoveBot(ctx context.Context, botID string) error {
	return c.API.JSON(ctx, "DELETE", c.path("/members/"+url.PathEscape(botID)), nil, nil)
}

// Refusal is the server's own word for why it would not do something
// ("locked", "read-only", …), empty when err is not its refusal.
func Refusal(err error) string {
	var refused *api.Refused
	if errors.As(err, &refused) {
		return refused.Code
	}
	return ""
}

// Running says whether err is the server refusing a send because a reply
// is already in progress: the message is to be queued instead.
func Running(err error) bool {
	var refused *api.Refused
	return errors.As(err, &refused) && refused.Code == "turn-running"
}

// MachineOffline is a turn refused because this machine is not on the
// line as far as the server can tell: the message waits in the queue.
func MachineOffline(err error) bool {
	var refused *api.Refused
	return errors.As(err, &refused) && refused.Code == "machine-offline"
}

type started struct {
	TurnID string `json:"turnId"`
}

// Send starts a turn with the message and answers its id. sendID is the
// message's own, the same on every try: a try whose answer was lost and
// that did start a turn is answered with that turn. botID, when not
// empty, is the bot the message is addressed to.
func (c Client) Send(ctx context.Context, sendID, text, botID string, attachments []thread.Attachment) (string, error) {
	ids := make([]string, 0, len(attachments))
	for _, attachment := range attachments {
		ids = append(ids, attachment.ID)
	}
	body := map[string]any{"text": text, "attachmentIds": ids, "sendId": sendID}
	if botID != "" {
		body["agentId"] = botID
	}
	// The machine's time zone, when Go knows its name: "Local" is not one.
	if zone := time.Local.String(); zone != "Local" {
		body["timeZone"] = zone
	}
	var turn started
	err := c.API.JSON(ctx, "POST", c.path("/turns"), body, &turn)
	return turn.TurnID, err
}

// Resend sends a prompt again, with new words when text is not empty,
// removing every reply after it; it answers the new turn's id.
func (c Client) Resend(ctx context.Context, sendID, messageID, text string) (string, error) {
	body := map[string]any{"sendId": sendID}
	if text != "" {
		body["text"] = text
	}
	var turn started
	err := c.API.JSON(ctx, "POST", c.path("/messages/"+messageID+"/resend"), body, &turn)
	return turn.TurnID, err
}

// Compact starts a compaction pass and answers its turn's id.
func (c Client) Compact(ctx context.Context, sendID string) (string, error) {
	var turn started
	err := c.API.JSON(ctx, "POST", c.path("/compact"), map[string]any{"sendId": sendID}, &turn)
	return turn.TurnID, err
}

// Stop asks the server to end the turn; its end arrives on its stream.
func (c Client) Stop(ctx context.Context, turnID string) error {
	return c.API.JSON(ctx, "POST", c.path("/turns/"+turnID+"/cancel"), nil, nil)
}

// Decide answers a turn's ask: "once", "chat", "always" or "deny".
func (c Client) Decide(ctx context.Context, turnID, toolUseID, decision string) error {
	return c.API.JSON(ctx, "POST", c.path("/turns/"+turnID+"/permission"),
		map[string]string{"toolUseId": toolUseID, "decision": decision}, nil)
}

// SaveQueue writes the whole queue, as the page does: the last write wins.
func (c Client) SaveQueue(ctx context.Context, queue []Queued) error {
	if queue == nil {
		queue = []Queued{}
	}
	return c.API.JSON(ctx, "PUT", c.path("/queue"), map[string]any{"queue": queue}, nil)
}

// Attach uploads a file of this machine as the chat's own, to go with the
// next message.
func (c Client) Attach(ctx context.Context, file string) (thread.Attachment, error) {
	bytes, err := os.ReadFile(file)
	if err != nil {
		return thread.Attachment{}, err
	}
	kind := mime.TypeByExtension(filepath.Ext(file))
	if kind == "" {
		kind = "application/octet-stream"
	}
	query := url.Values{"chatId": {c.ChatID}, "filename": {filepath.Base(file)}, "contentType": {kind}}
	var read struct {
		Attachment thread.Attachment `json:"attachment"`
	}
	err = c.API.Upload(ctx, "/api/chat/attachments?"+query.Encode(), bytes, &read)
	return read.Attachment, err
}

const reconnect = time.Second

// held reads a stream until ctx is done, opening it again after a pause
// whenever it drops. each answers true when there is nothing more to
// wait for. A stream the server refuses ends it with that refusal.
// dropped, when given, hears each time the stream drops before it is
// opened again.
func (c Client) held(ctx context.Context, path string, resume bool, each func(sse.Event) bool, dropped func()) error {
	lastEventID := ""
	done := false
	for ctx.Err() == nil {
		err := c.API.Stream(ctx, "GET", path, nil, lastEventID, func(event sse.Event) error {
			if resume && event.ID != "" {
				lastEventID = event.ID
			}
			if done = each(event); done {
				return context.Canceled
			}
			return nil
		})
		var refused *api.Refused
		if done {
			return nil
		}
		if errors.As(err, &refused) {
			return refused
		}
		if dropped != nil && ctx.Err() == nil {
			dropped()
		}
		select {
		case <-time.After(reconnect):
		case <-ctx.Done():
		}
	}
	return ctx.Err()
}

// Follow reads a turn's stream to its end, handing each event to each. A
// dropped line is picked up from the last event seen.
func (c Client) Follow(ctx context.Context, turnID string, each func(thread.Event)) error {
	return c.held(ctx, c.path("/turns/"+turnID+"/stream"), true, func(raw sse.Event) bool {
		var event thread.Event
		if json.Unmarshal([]byte(raw.Data), &event) != nil {
			return false
		}
		each(event)
		// The server closes the stream after the turn's end; nothing follows it.
		return event.Type == "turn_end"
	}, nil)
}

// Watched is what the chat's watch says: the turn now running ("" for
// none), the queue as it now is, or that the thread has grown — a reply
// came and went between two of the server's looks. Or Dropped: the watch
// lost the server, so what it said last may no longer hold; it opens
// again on its own, and says the turn and the queue first. Exactly one
// is set.
type Watched struct {
	Turn    *string
	Queue   *[]Queued
	Thread  bool
	Dropped bool
}

// Watch holds the chat's watch open (…/watch) until ctx is done: which
// turn is running and what is queued, at the start and as they change —
// whoever changed them.
func (c Client) Watch(ctx context.Context, each func(Watched)) error {
	return c.held(ctx, c.path("/watch"), false, func(raw sse.Event) bool {
		var event struct {
			TurnID string   `json:"turnId"`
			Queue  []Queued `json:"queue"`
		}
		if json.Unmarshal([]byte(raw.Data), &event) != nil {
			return false
		}
		switch raw.Name {
		case "turn":
			each(Watched{Turn: &event.TurnID})
		case "queue":
			each(Watched{Queue: &event.Queue})
		case "thread":
			each(Watched{Thread: true})
		}
		return false
	}, func() { each(Watched{Dropped: true}) })
}
