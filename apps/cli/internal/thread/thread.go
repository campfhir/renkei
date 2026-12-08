// Package thread is a chat's thread as a screen holds it: the messages in
// order, each with its blocks, kept current from two sources — the chat
// as the server has it (Load) and a running turn's stream (Apply). It is
// the terminal's copy of the page's own reducer
// (apps/web/lib/chat/stream-events.ts): the same events, the same result.
//
// No terminal and no network in here: events in, state out.
package thread

import (
	"encoding/json"
	"sort"
)

// Block is one piece of a message. Which fields say something depends on
// its type: "text" (Text), "thinking" (Thinking), "tool_use" (ID, Name,
// Input) and "tool_result" (ToolUseID, Content, IsError); a kind this
// build does not draw keeps only its type.
type Block struct {
	Type      string         `json:"type"`
	Text      string         `json:"text,omitempty"`
	Thinking  string         `json:"thinking,omitempty"`
	ID        string         `json:"id,omitempty"`
	Name      string         `json:"name,omitempty"`
	Input     map[string]any `json:"-"`
	ToolUseID string         `json:"toolUseId,omitempty"`
	Content   string         `json:"content,omitempty"`
	IsError   bool           `json:"isError,omitempty"`
}

// UnmarshalJSON takes a tool call's input only when it is an object: it
// is `{}` until the call's arguments have streamed.
func (b *Block) UnmarshalJSON(data []byte) error {
	type plain Block
	var read struct {
		plain
		Input json.RawMessage `json:"input"`
	}
	if err := json.Unmarshal(data, &read); err != nil {
		return err
	}
	*b = Block(read.plain)
	_ = json.Unmarshal(read.Input, &b.Input)
	return nil
}

// Attachment is a file sent with a prompt, as the server lists it. Every
// field goes back as it came when a queued message is written again.
type Attachment struct {
	ID            string `json:"id"`
	Filename      string `json:"filename"`
	ContentType   string `json:"contentType"`
	SizeBytes     int64  `json:"sizeBytes"`
	ExtractStatus string `json:"extractStatus"`
}

// Message is one row of the thread. Kind is "prompt" for the person's
// own words, "assistant" and "tool_results" for the model's and its
// tools', and "nudge", "note" or "decision" for the app's.
type Message struct {
	ID          string       `json:"id"`
	TurnID      string       `json:"turnId"`
	Seq         int          `json:"seq"`
	Kind        string       `json:"kind"`
	Status      string       `json:"status"`
	Error       string       `json:"error"`
	Model       string       `json:"model"`
	Blocks      []Block      `json:"blocks"`
	Attachments []Attachment `json:"attachments"`
}

// OfTheModel says whether the row is the model's or its tools'.
func (m Message) OfTheModel() bool {
	return m.Kind == "assistant" || m.Kind == "tool_results"
}

// Ask is a tool call the turn will not run until the person says so.
// Locked: the organization lists the tool as high risk, so it can be
// allowed once or denied, never remembered.
type Ask struct {
	ToolUseID string `json:"toolUseId"`
	Name      string `json:"name"`
	Locked    bool   `json:"locked"`
}

// Turn is a turn as a snapshot carries it.
type Turn struct {
	ID                string `json:"id"`
	Status            string `json:"status"`
	Kind              string `json:"kind"`
	Error             string `json:"error"`
	PendingPermission *Ask   `json:"pendingPermission"`
}

// Event is one event of a turn's stream. The fields an event's type does
// not use are empty.
type Event struct {
	Type       string    `json:"type"`
	MessageID  string    `json:"messageId"`
	TurnID     string    `json:"turnId"`
	Seq        int       `json:"seq"`
	Kind       string    `json:"kind"`
	Model      string    `json:"model"`
	Index      int       `json:"index"`
	Block      *Block    `json:"block"`
	Text       string    `json:"text"`
	Thinking   string    `json:"thinking"`
	Status     string    `json:"status"`
	Error      string    `json:"error"`
	ToolUseID  string    `json:"toolUseId"`
	Permission *Ask      `json:"permission"`
	Turn       *Turn     `json:"turn"`
	Messages   []Message `json:"messages"`
}

// End is how a turn ended: "completed", "failed", "canceled" or
// "interrupted", and why when it did not complete.
type End struct {
	Status string
	Error  string
}

type Thread struct {
	Messages []Message
	// Ask is the call waiting on the person, if one is.
	Ask *Ask
	// Calling are the tool calls being carried out now, by tool_use id.
	Calling map[string]bool
}

func New() *Thread {
	return &Thread{Calling: map[string]bool{}}
}

func (t *Thread) find(id string) *Message {
	for at := range t.Messages {
		if t.Messages[at].ID == id {
			return &t.Messages[at]
		}
	}
	return nil
}

func (t *Thread) put(message Message) {
	if found := t.find(message.ID); found != nil {
		*found = message
		return
	}
	t.Messages = append(t.Messages, message)
	sort.SliceStable(t.Messages, func(a, b int) bool { return t.Messages[a].Seq < t.Messages[b].Seq })
}

// Load replaces the thread with the chat's rows as the server has them.
// following is the turn whose stream is about to be read from its start,
// or empty: that turn's model rows are left out, because the stream
// brings them again and a half-written row would be written twice.
func (t *Thread) Load(messages []Message, following string) {
	t.Messages = t.Messages[:0]
	for _, message := range messages {
		if following != "" && message.TurnID == following && message.OfTheModel() {
			continue
		}
		t.put(message)
	}
	t.Ask = nil
	t.Calling = map[string]bool{}
}

// block is the message's block at index, made if it is not there yet:
// blocks are addressed by the provider's index, and a gap is filled with
// empty text so later ones line up.
func block(message *Message, index int) *Block {
	if index < 0 {
		return nil
	}
	for len(message.Blocks) <= index {
		message.Blocks = append(message.Blocks, Block{Type: "text"})
	}
	return &message.Blocks[index]
}

func settled(status string) bool {
	return status != "" && status != "running"
}

// Apply takes one event of a turn's stream. It answers how the turn
// ended when the event says it has.
func (t *Thread) Apply(event Event) *End {
	message := t.find(event.MessageID)
	switch event.Type {
	case "message_start":
		if message == nil {
			t.put(Message{
				ID: event.MessageID, TurnID: event.TurnID, Seq: event.Seq,
				Kind: event.Kind, Model: event.Model, Status: "streaming",
			})
		}
	case "block_start", "block_stop":
		// A stop without a block closes it as it stands.
		if message != nil && event.Block != nil {
			if at := block(message, event.Index); at != nil {
				*at = *event.Block
			}
		}
	case "text_delta":
		if message != nil && event.Index < len(message.Blocks) && message.Blocks[event.Index].Type == "text" {
			message.Blocks[event.Index].Text += event.Text
		}
	case "thinking_delta":
		if message != nil && event.Index < len(message.Blocks) && message.Blocks[event.Index].Type == "thinking" {
			message.Blocks[event.Index].Thinking += event.Thinking
		}
	case "message_end":
		if message != nil {
			message.Status, message.Error = event.Status, event.Error
		}
	case "tool_call_start":
		t.Calling[event.ToolUseID] = true
	case "tool_permission_request":
		t.Ask = event.Permission
	case "tool_permission_decided":
		if t.Ask != nil && t.Ask.ToolUseID == event.ToolUseID {
			t.Ask = nil
		}
	case "snapshot":
		for _, row := range event.Messages {
			t.put(row)
		}
		if event.Turn == nil {
			return nil
		}
		t.Ask = event.Turn.PendingPermission
		if settled(event.Turn.Status) {
			return t.end(event.Turn.Status, event.Turn.Error)
		}
	case "turn_end":
		return t.end(event.Status, event.Error)
	}
	return nil
}

func (t *Thread) end(status, problem string) *End {
	t.Ask = nil
	t.Calling = map[string]bool{}
	return &End{Status: status, Error: problem}
}

// Answered says whether a tool call has its result in the thread.
func (t *Thread) Answered(toolUseID string) bool {
	for _, message := range t.Messages {
		for _, block := range message.Blocks {
			if block.Type == "tool_result" && block.ToolUseID == toolUseID {
				return true
			}
		}
	}
	return false
}

// LastPrompt is the person's newest message, or nil: what Retry resends.
func (t *Thread) LastPrompt() *Message {
	for at := len(t.Messages) - 1; at >= 0; at-- {
		if t.Messages[at].Kind == "prompt" {
			return &t.Messages[at]
		}
	}
	return nil
}

// Text is a message's words: its text blocks, joined.
func (m Message) Text() string {
	text := ""
	for _, block := range m.Blocks {
		if block.Type == "text" {
			text += block.Text
		}
	}
	return text
}
