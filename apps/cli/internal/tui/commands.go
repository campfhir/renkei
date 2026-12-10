package tui

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// command is one slash command: what is typed, what it takes, what it
// does in a line, and the key that does the same.
type command struct {
	name string
	args string
	does string
	key  string
}

// commands are the message box's controls, in the order /help lists
// them: what the page's composer has, less voice.
var commands = []command{
	{"model", "[name]", "pick the model, or switch to the one named", "ctrl+o"},
	{"thinking", "[on|off]", "let the model think before it answers", "ctrl+t"},
	{"auto", "[on|off]", "auto mode: tools run without asking until the task is done", ""},
	{"retry", "", "send your last message again, dropping the replies after it", "ctrl+r"},
	{"edit", "", "put your last message back in the box to correct and resend", ""},
	{"attach", "<file>", "attach a file or screenshot to the next message", ""},
	{"paste", "", "attach the image on the clipboard", "ctrl+v"},
	{"detach", "", "drop the files waiting to be sent", ""},
	{"queue", "[drop <n>|edit <n>|clear]", "the messages waiting behind the reply", ""},
	{"compact", "", "fold the older part of the chat into a summary", ""},
	{"stop", "", "stop the reply", "esc"},
	{"new", "", "start a new chat in this folder", ""},
	{"resume", "<code>", "carry on another chat of this folder", ""},
	{"update", "", "replace renkei with the version the server hands out", ""},
	{"help", "", "this list", ""},
	{"exit", "", "leave Renkei", "ctrl+d"},
}

// typed is a line read as a command: its name without the slash, and the
// rest. ok is false for an ordinary message.
func typed(line string) (name, rest string, ok bool) {
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, "/") || strings.HasPrefix(line, "//") {
		return "", "", false
	}
	name, rest, _ = strings.Cut(line[1:], " ")
	// A path is a message, not a command: /usr/bin is not "/usr".
	if strings.Contains(name, "/") {
		return "", "", false
	}
	return strings.ToLower(name), strings.TrimSpace(rest), true
}

// named is the command a typed name means: itself, or the one command it
// begins. nil when it is none, or could be several.
func named(name string) *command {
	var found *command
	for at := range commands {
		switch {
		case commands[at].name == name:
			return &commands[at]
		case strings.HasPrefix(commands[at].name, name) && found == nil:
			found = &commands[at]
		case strings.HasPrefix(commands[at].name, name):
			return nil
		}
	}
	switch name {
	case "quit":
		return named("exit")
	case "models":
		return named("model")
	}
	return found
}

// suggestions are the commands listed over the box while one is being
// typed: the box holds a slash and the start of a name, nothing else.
func suggestions(text string) []command {
	if !strings.HasPrefix(text, "/") || strings.ContainsAny(text, " \n") {
		return nil
	}
	begins := strings.ToLower(text[1:])
	var found []command
	for _, each := range commands {
		if strings.HasPrefix(each.name, begins) {
			found = append(found, each)
		}
	}
	return found
}

// onOff reads a switch's argument: the word given, else the opposite of
// what it is now.
func onOff(word string, now bool) (bool, bool) {
	switch strings.ToLower(word) {
	case "":
		return !now, true
	case "on", "yes", "true":
		return true, true
	case "off", "no", "false":
		return false, true
	}
	return now, false
}

// completions are what Tab offers for the word the cursor is in: command
// names after a slash at the start of the box, files of the project
// after an @. Each is the whole word, as it would stand in the box.
func completions(root, text string) (word string, offers []string) {
	at := strings.LastIndexAny(text, " \n") + 1
	word = text[at:]
	switch {
	case at == 0 && strings.HasPrefix(word, "/") && !strings.Contains(word[1:], "/"):
		for _, command := range commands {
			if strings.HasPrefix(command.name, word[1:]) {
				offers = append(offers, "/"+command.name)
			}
		}
	case strings.HasPrefix(word, "@"):
		for _, file := range files(root, word[1:]) {
			offers = append(offers, "@"+file)
		}
	}
	return word, offers
}

const offersMax = 40

// files are the project's files and folders that begin with partial, a
// path relative to root with forward slashes; a folder ends in a slash.
func files(root, partial string) []string {
	dir, begins := "", partial
	if cut := strings.LastIndex(partial, "/"); cut >= 0 {
		dir, begins = partial[:cut+1], partial[cut+1:]
	}
	entries, err := os.ReadDir(filepath.Join(root, filepath.FromSlash(dir)))
	if err != nil {
		return nil
	}
	var found []string
	for _, entry := range entries {
		name := entry.Name()
		// Hidden files are offered only once a dot is typed.
		if !strings.HasPrefix(name, begins) || (strings.HasPrefix(name, ".") && begins == "") {
			continue
		}
		if entry.IsDir() {
			name += "/"
		}
		found = append(found, dir+name)
	}
	sort.Strings(found)
	if len(found) > offersMax {
		found = found[:offersMax]
	}
	return found
}

// common is the longest beginning all the offers share: what one press
// of Tab can fill in when there are several.
func common(offers []string) string {
	if len(offers) == 0 {
		return ""
	}
	shared := offers[0]
	for _, offer := range offers[1:] {
		for !strings.HasPrefix(offer, shared) {
			shared = shared[:len(shared)-1]
		}
	}
	return shared
}

// imageFile says whether a path names an image by its ending: a
// screenshot dragged into the terminal is attached, not typed.
func imageFile(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp":
		return true
	}
	return false
}

// droppedFile is the file a paste names, when the paste is nothing but
// the path of one image that exists: terminals paste a dragged file as
// its path, quoted or with its spaces escaped.
func droppedFile(pasted string) string {
	path := strings.TrimSpace(pasted)
	if strings.ContainsAny(path, "\n") {
		return ""
	}
	path = strings.Trim(path, `'"`)
	path = strings.ReplaceAll(path, `\ `, " ")
	path = strings.TrimPrefix(path, "file://")
	if !imageFile(path) {
		return ""
	}
	if info, err := os.Stat(path); err != nil || info.IsDir() {
		return ""
	}
	return path
}
