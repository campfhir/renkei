// Package tools runs one code_* tool call on this machine: what the tools
// of a local code project come down to (apps/web/lib/code/local/tools.ts
// names them and their inputs). Each answers the text the model reads, in
// the form the same tool answers in a code project on the sandbox, so the
// model works one way wherever the files are.
package tools

import (
	"errors"
	"fmt"
	"io/fs"
	"strings"
)

// Answer is what a tool call answers: the text the model reads, and
// whether it is a failure.
type Answer struct {
	Text    string `json:"text"`
	IsError bool   `json:"isError"`
}

func done(format string, args ...any) Answer {
	return Answer{Text: fmt.Sprintf(format, args...)}
}

func failed(format string, args ...any) Answer {
	return Answer{Text: fmt.Sprintf(format, args...), IsError: true}
}

// Input is a tool's input as the model wrote it. The server checked its
// shape; it is still read leniently, a missing or mistyped field as empty.
type Input map[string]any

func (in Input) str(key string) string {
	text, _ := in[key].(string)
	return text
}

func (in Input) flag(key string) bool {
	on, _ := in[key].(bool)
	return on
}

// num is the field as a whole number; ok is false when it is not there.
func (in Input) num(key string) (value int, ok bool) {
	number, ok := in[key].(float64)
	return int(number), ok
}

func (in Input) strs(key string) []string {
	items, _ := in[key].([]any)
	var texts []string
	for _, item := range items {
		if text, ok := item.(string); ok {
			texts = append(texts, text)
		}
	}
	return texts
}

func sizeOf(bytes int64) string {
	switch {
	case bytes < 1<<20:
		return fmt.Sprintf("%d KB", max(1, (bytes+512)/1024))
	case bytes < 1<<30:
		return fmt.Sprintf("%.1f MB", float64(bytes)/(1<<20))
	default:
		return fmt.Sprintf("%.2f GB", float64(bytes)/(1<<30))
	}
}

// clip leaves the middle out of long output, so its start and its end
// both survive.
func clip(text string, maxChars int) string {
	if len(text) <= maxChars {
		return text
	}
	head := maxChars * 2 / 5
	tail := maxChars - head
	return fmt.Sprintf("%s\n\n[... %d characters omitted ...]\n\n%s",
		text[:head], len(text)-head-tail, text[len(text)-tail:])
}

func plural(count int, word string) string {
	if count == 1 {
		return fmt.Sprintf("%d %s", count, word)
	}
	return fmt.Sprintf("%d %ss", count, word)
}

func trimEnd(text string) string {
	return strings.TrimRight(text, " \t\r\n")
}

// asPathError is errors.As for a file error, kept beside the other small
// helpers so files.go reads as the tools and nothing else.
func asPathError(err error, target **fs.PathError) bool {
	return errors.As(err, target)
}
