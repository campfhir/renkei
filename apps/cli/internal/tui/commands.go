package tui

import (
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/campfhir/renkei/apps/cli/internal/chat"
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
	{"tools", "[on|off <name>]", "the connectors this chat may use, or switch one", ""},
	{"bots", "[add|remove <name>]", "the bots to ask with @name, or change who is in this chat", ""},
	{"queue", "[drop <n>|edit <n>|clear]", "the messages waiting behind the reply", ""},
	{"compact", "", "fold the older part of the chat into a summary", ""},
	{"stop", "", "stop the reply", "esc"},
	{"new", "", "start a new chat in this folder", ""},
	{"resume", "<code>", "carry on another chat of this folder", ""},
	{"rename", "<title>", "name this chat, to know it again in the list renkei shows", ""},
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

// pathSign starts a file of the space in a message, and botSign, at the
// start of one, the bot it is for.
const (
	pathSign = "#"
	botSign  = "@"
)

// meant is which of the things listed a typed name means: the one that
// has it as a name, else the only one with a name it begins, whatever
// the case. names are each thing's own (a connector's key and its label).
// at is -1 when it is none or could be several, and could says which.
func meant(typed string, names [][]string) (at int, could []int) {
	typed = strings.ToLower(strings.TrimSpace(typed))
	for at, each := range names {
		begins := false
		for _, name := range each {
			name = strings.ToLower(name)
			if name == typed {
				return at, nil
			}
			begins = begins || strings.HasPrefix(name, typed)
		}
		if begins && typed != "" {
			could = append(could, at)
		}
	}
	if len(could) == 1 {
		return could[0], nil
	}
	return -1, could
}

// connectorNames and botNames are what each may be called by in a command.
func connectorNames(all []chat.Connector) [][]string {
	names := make([][]string, 0, len(all))
	for _, each := range all {
		names = append(names, []string{each.Label, each.Key})
	}
	return names
}

func botNames(all []chat.Bot) [][]string {
	names := make([][]string, 0, len(all))
	for _, each := range all {
		names = append(names, []string{each.Name})
	}
	return names
}

// addressed is the bot a message is for: the message starts with an @
// and the bot's name, whatever its case, then a space or nothing. A name
// may hold spaces, so the longest that fits is the one meant. nil for an
// ordinary message, which an @ that names no bot is too.
func addressed(text string, bots []chat.Bot) *chat.Bot {
	if !strings.HasPrefix(text, botSign) {
		return nil
	}
	rest := strings.ToLower(text[len(botSign):])
	var found *chat.Bot
	longest := 0
	for at, each := range bots {
		name := strings.ToLower(each.Name)
		if len(name) <= longest || !strings.HasPrefix(rest, name) {
			continue
		}
		if after := rest[len(name):]; after == "" || after[0] == ' ' || after[0] == '\n' {
			found, longest = &bots[at], len(name)
		}
	}
	return found
}

// beginning are the names that begin with what is typed, whatever the
// case, each after before: what Tab offers for a connector or a bot.
func beginning(before, typed string, names []string) []string {
	var offers []string
	for _, name := range names {
		if strings.HasPrefix(strings.ToLower(name), strings.ToLower(typed)) {
			offers = append(offers, before+name)
		}
	}
	return offers
}

// argument is the name being typed after a command's verb, as in
// "/tools off ji": which command and verb, and the name so far. ok is
// false while the box holds anything else.
func argument(text string) (name, verb, partial string, ok bool) {
	head, rest, _ := strings.Cut(text, " ")
	verb, partial, ok = strings.Cut(rest, " ")
	if !ok || !strings.HasPrefix(head, "/") || strings.Contains(text, "\n") {
		return "", "", "", false
	}
	found := named(strings.ToLower(head[1:]))
	if found == nil {
		return "", "", "", false
	}
	return found.name, strings.ToLower(verb), partial, true
}

// completions are what Tab offers for the word the cursor is in: command
// names after a slash at the start of the box, a connector or a bot
// after the command that takes one, a bot after an @ at the start, files
// of the space after a #. Each is the whole word, as it would stand in
// the box.
func completions(root, text string, connectors []chat.Connector, bots []chat.Bot) (word string, offers []string) {
	at := strings.LastIndexAny(text, " \n") + 1
	if open := quoted(text); open >= 0 {
		at = open
	}
	word = text[at:]
	if name, verb, partial, ok := argument(text); ok {
		var names []string
		switch {
		case name == "tools" && (verb == "on" || verb == "off"):
			for _, each := range connectors {
				names = append(names, each.Label)
			}
		case name == "bots" && (verb == "add" || verb == "remove"):
			for _, each := range bots {
				// Only those the verb can do something with.
				if each.InChat == (verb == "remove") {
					names = append(names, each.Name)
				}
			}
		}
		return partial, beginning("", partial, names)
	}
	if strings.HasPrefix(text, botSign) {
		names := make([]string, 0, len(bots))
		for _, each := range bots {
			names = append(names, each.Name)
		}
		if offers = beginning(botSign, text[len(botSign):], names); len(offers) > 0 {
			return text, offers
		}
	}
	switch {
	case at == 0 && strings.HasPrefix(word, "/") && !strings.Contains(word[1:], "/"):
		for _, command := range commands {
			if strings.HasPrefix(command.name, word[1:]) {
				offers = append(offers, "/"+command.name)
			}
		}
	case strings.HasPrefix(word, pathSign):
		partial := word[len(pathSign):]
		inQuotes := strings.HasPrefix(partial, `"`)
		found := files(root, strings.TrimPrefix(partial, `"`))
		for _, file := range found {
			inQuotes = inQuotes || strings.Contains(file, " ")
		}
		for _, file := range found {
			offers = append(offers, written(file, inQuotes))
		}
	}
	return word, offers
}

// quoted is where the path the cursor is in begins when it was opened
// with #" and not closed yet, so the spaces in it are part of it; -1
// when the cursor is in no such path.
func quoted(text string) int {
	open := strings.LastIndex(text, pathSign+`"`)
	if open < 0 || strings.ContainsAny(text[open+len(pathSign)+1:], "\"\n") {
		return -1
	}
	if open > 0 && !strings.ContainsRune(" \n", rune(text[open-1])) {
		return -1
	}
	return open
}

// written is a path as it stands in the box. One with a space in it is
// in quotes, #"my notes/plan.md"; a folder's quote stays open, so the
// next Tab goes on inside it.
func written(file string, inQuotes bool) string {
	switch {
	case !inQuotes:
		return pathSign + file
	case folder(file):
		return pathSign + `"` + file
	}
	return pathSign + `"` + file + `"`
}

// backslashes says whether paths are written with \ here, as on
// Windows. There a path may be typed with either slash, and a folder is
// completed with the one last typed.
var backslashes = os.PathSeparator == '\\'

// folder says whether an offer is a folder, which ends in a slash.
func folder(offer string) bool {
	return strings.HasSuffix(offer, "/") || (backslashes && strings.HasSuffix(offer, `\`))
}

const offersMax = 40

// files are the space's files and folders that begin with partial, a
// path relative to root; a folder ends in a slash. The slashes are
// forward ones, except where backslashes holds.
func files(root, partial string) []string {
	slashes, slash := "/", "/"
	if backslashes {
		slashes, slash = `/\`, `\`
	}
	dir, begins := "", partial
	if cut := strings.LastIndexAny(partial, slashes); cut >= 0 {
		dir, begins = partial[:cut+1], partial[cut+1:]
		slash = partial[cut : cut+1]
	}
	within := dir
	if backslashes {
		within = strings.ReplaceAll(dir, `\`, "/")
	}
	entries, err := os.ReadDir(filepath.Join(root, filepath.FromSlash(within)))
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
			name += slash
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
