// Package transcript is a turn as the terminal shows it: the stream's
// events in, what to print out. The web app sends a turn two ways (its
// stream route says why): live deltas when the turn runs in the process
// the stream reached, and whole snapshots of the turn's rows, re-read
// every second, when it does not. Both arrive here, sometimes one after
// the other on a reconnect, so what was already printed is remembered per
// message and block, and each event prints only what is new.
//
// No terminal in here: Take answers plain items and the caller draws
// them.
package transcript

import (
	"encoding/json"
	"fmt"
	"strings"
)

type Kind int

const (
	// Text is the model's words, as they come: no newline of its own.
	Text Kind = iota
	Tool
	Result
	Ask
	End
)

// Printed is one thing to show. Which fields say something depends on its
// kind.
type Printed struct {
	Kind Kind
	// Text: the words. Tool and Result: a line about the call or its
	// answer. End: the turn's error, if it had one.
	Text string
	// Tool and Ask: the tool's name.
	Name string
	// Result: the tool failed.
	Failed bool
	// Ask: which call is waiting on the person, and whether the
	// organization locks the tool (it can be allowed once or denied,
	// never remembered).
	ToolUseID string
	Locked    bool
	// End: how the turn ended ("completed", "failed", "canceled", …).
	Status string
}

const summaryChars = 120

// OneLine is the first line of a text, cut to what fits on one.
func OneLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	if runes := []rune(line); len(runes) > summaryChars {
		return string(runes[:summaryChars]) + "…"
	}
	return line
}

// ToolSummary is what a tool call is about, in a line: what a program of
// tool calls (execute_tools) is for in the model's own words, its
// command, its path, the task handed to a bot, else its input.
func ToolSummary(input any) string {
	fields, _ := input.(map[string]any)
	for _, key := range []string{"summary", "command", "path", "pattern", "glob", "message", "from", "action", "task"} {
		if text, _ := fields[key].(string); text != "" {
			return OneLine(text)
		}
	}
	if len(fields) == 0 {
		return ""
	}
	text, _ := json.Marshal(fields)
	return OneLine(string(text))
}

type Transcript struct {
	// textShown is how much was printed of each text block, by
	// "messageId:index".
	textShown map[string]int
	// shown are the tool calls and results already printed, by the same.
	shown map[string]bool
	asked map[string]bool
	// silent are the rows that are not the model's or its tools': the
	// prompt, a nudge, a note.
	silent map[string]bool
	ended  bool
}

func New() *Transcript {
	return &Transcript{
		textShown: map[string]int{}, shown: map[string]bool{},
		asked: map[string]bool{}, silent: map[string]bool{},
	}
}

func str(fields map[string]any, key string) string {
	text, _ := fields[key].(string)
	return text
}

func (t *Transcript) block(messageID string, index int, value any, complete bool) []Printed {
	block, ok := value.(map[string]any)
	if !ok || t.silent[messageID] {
		return nil
	}
	key := fmt.Sprintf("%s:%d", messageID, index)
	kind := str(block, "type")
	if kind == "text" {
		whole := str(block, "text")
		shown := t.textShown[key]
		if len(whole) <= shown {
			return nil
		}
		t.textShown[key] = len(whole)
		return []Printed{{Kind: Text, Text: whole[shown:]}}
	}
	if t.shown[key] {
		return nil
	}
	switch {
	case kind == "tool_use" && str(block, "name") != "" && complete:
		t.shown[key] = true
		return []Printed{{Kind: Tool, Name: str(block, "name"), Text: ToolSummary(block["input"])}}
	case kind == "tool_result":
		content, isText := block["content"].(string)
		if !isText {
			return nil
		}
		t.shown[key] = true
		return []Printed{{Kind: Result, Text: OneLine(content), Failed: block["isError"] == true}}
	}
	return nil
}

func (t *Transcript) ask(value any) []Printed {
	permission, _ := value.(map[string]any)
	id, name := str(permission, "toolUseId"), str(permission, "name")
	if id == "" || name == "" || t.asked[id] {
		return nil
	}
	t.asked[id] = true
	return []Printed{{Kind: Ask, ToolUseID: id, Name: name, Locked: permission["locked"] == true}}
}

func (t *Transcript) end(status, problem any) []Printed {
	how, _ := status.(string)
	if t.ended || how == "" || how == "running" {
		return nil
	}
	t.ended = true
	why, _ := problem.(string)
	return []Printed{{Kind: End, Status: how, Text: why}}
}

func ofTheModel(kind any) bool {
	return kind == "assistant" || kind == "tool_results"
}

// Take is one event of the turn's stream, as parsed JSON, and what it
// adds to the screen.
func (t *Transcript) Take(event map[string]any) []Printed {
	messageID := str(event, "messageId")
	index := 0
	if at, ok := event["index"].(float64); ok {
		index = int(at)
	}
	switch str(event, "type") {
	case "message_start":
		if !ofTheModel(event["kind"]) {
			t.silent[messageID] = true
		}
	case "text_delta":
		text, ok := event["text"].(string)
		if !ok {
			return nil
		}
		t.textShown[fmt.Sprintf("%s:%d", messageID, index)] += len(text)
		return []Printed{{Kind: Text, Text: text}}
	case "block_start":
		// A tool call starts empty and fills as it streams: wait for its stop.
		return t.block(messageID, index, event["block"], false)
	case "block_stop":
		return t.block(messageID, index, event["block"], true)
	case "tool_permission_request":
		return t.ask(event["permission"])
	case "snapshot":
		var out []Printed
		messages, _ := event["messages"].([]any)
		for _, value := range messages {
			message, _ := value.(map[string]any)
			blocks, _ := message["blocks"].([]any)
			// The person's own prompt is not echoed back at them, nor the
			// app's notes to the model.
			if str(message, "id") == "" || !ofTheModel(message["kind"]) {
				continue
			}
			complete := message["status"] != "streaming"
			for at, block := range blocks {
				out = append(out, t.block(str(message, "id"), at, block, complete)...)
			}
		}
		turn, _ := event["turn"].(map[string]any)
		out = append(out, t.ask(turn["pendingPermission"])...)
		return append(out, t.end(turn["status"], turn["error"])...)
	case "turn_end":
		return t.end(event["status"], event["error"])
	}
	return nil
}
