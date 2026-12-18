// The renkei command: Renkei working in the folder it is started in.
//
//	renkei login --server https://renkei.example.com
//	renkei                      your chats in this folder to carry on, or a new one
//	renkei --new                a new chat in this folder, without the list
//	renkei resume 1a2b3c4d      carry on the chat with that resume code
//	renkei -p "run the tests"   one message in a new chat, then exit (also with resume)
//	renkei logout
//
// In a terminal the chat takes the whole screen (package tui). With -p,
// --plain, or input or output that is not a terminal, it is lines printed
// one after another, for a script to read.
//
// The folder becomes a local code space on the first run; a folder
// whose note was lost (a new config folder) is found again by the
// machine's name and the folder's path, so it is not made twice. Plain
// renkei in a folder where the person has chats lists them first, newest
// first, to carry one on; a script's one message (-p), or input that is
// not a person at a terminal, starts a new one as before. While the
// command runs, this machine is on the line (package machine): the turn
// itself runs on the server with the person's connectors and permissions,
// and its file, command and git calls are carried out here. Closing the
// command takes the machine off the line; the chat stays on the server
// and is picked up again by its resume code, from here or from the page.
package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/charmbracelet/x/term"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/chat"
	"github.com/campfhir/renkei/apps/cli/internal/machine"
	"github.com/campfhir/renkei/apps/cli/internal/signin"
	"github.com/campfhir/renkei/apps/cli/internal/store"
	"github.com/campfhir/renkei/apps/cli/internal/tools"
	"github.com/campfhir/renkei/apps/cli/internal/transcript"
	"github.com/campfhir/renkei/apps/cli/internal/tui"
	"github.com/campfhir/renkei/apps/cli/internal/turn"
	"github.com/campfhir/renkei/apps/cli/internal/update"
)

// version is set when a release is built (-ldflags -X main.version=…).
var version = "dev"

const notice = `Renkei will work in this folder on your machine, as you.

  It can read, change and delete files, and run commands in your own
  shell with your own logins. It is told to stay in this folder unless
  the work calls for more, but nothing holds it there: it can reach
  whatever you can. Tools you mark high risk (Preferences › Code
  spaces) ask you first. Stop it at any time with Ctrl-C.
`

const help = `renkei                      your chats in this folder to carry on, or a new one
renkei --new                a new chat in this folder, without the list
renkei resume <code>        carry on the chat with that resume code
renkei -p "<message>"       send one message in a new chat and exit (also after resume <code>)
renkei --plain              the chat as plain lines instead of the full screen
renkei login --server <url> sign this machine in: accept it in your browser
renkei login --code         the same on a remote machine: type the code the page shows
renkei logout               forget the sign-in
renkei update               replace this command with the version the server hands out
renkei version`

// quit ends the command with a message for the person and a failing exit.
type quit string

func (q quit) Error() string { return string(q) }

func quitf(format string, args ...any) error { return quit(fmt.Sprintf(format, args...)) }

func say(text string) { fmt.Println(text) }

func dim(text string) string {
	if info, err := os.Stdout.Stat(); err == nil && info.Mode()&os.ModeCharDevice != 0 {
		return "\x1b[2m" + text + "\x1b[0m"
	}
	return text
}

type session struct {
	args  args
	input *input
	// ctx ends when the command is to end.
	ctx context.Context
	// interrupt is what Ctrl-C does now: stops the turn that is running,
	// else ends the command.
	mu        sync.Mutex
	interrupt func()
}

func (s *session) onInterrupt(do func()) (restore func()) {
	s.mu.Lock()
	before := s.interrupt
	s.interrupt = do
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		s.interrupt = before
		s.mu.Unlock()
	}
}

func (s *session) login() error {
	stored := store.Read()
	server := s.args.server
	if server == "" {
		server = stored.Server
	}
	if server == "" {
		typed, _ := s.input.ask("Renkei address: ")
		server = strings.TrimSpace(typed)
	}
	if address, err := url.Parse(server); err != nil || (address.Scheme != "https" && address.Scheme != "http") || address.Host == "" {
		return quit("The address starts with https://")
	}
	client := api.New(server, "")
	granted, err := s.accepted(client)
	if err != nil {
		return quitf("Not signed in: %s.", err)
	}
	client.Session = granted.Session
	// Straight after the person accepted this server in their browser,
	// its key service is taken as it is.
	trust, connectErr := signin.Connect(s.ctx, client, granted.UserKey, store.Trust{}, true)
	stored.Server, stored.Trust = client.Server, trust
	inKeychain, err := stored.KeepSignIn(store.SignIn{
		Session: granted.Session,
		UserKey: base64.StdEncoding.EncodeToString(granted.UserKey),
	})
	if err == nil {
		err = store.Write(stored)
	}
	if err != nil {
		return quitf("The sign-in could not be kept on this machine: %s", err)
	}
	if !inKeychain {
		say(dim("This machine has no keychain: the sign-in is kept in a file only you can read."))
	}
	if connectErr != nil {
		say("Signed in, but your encryption key could not be connected yet: " + connectErr.Error())
		return nil
	}
	say("Signed in to " + client.Server + ".")
	return nil
}

// accepted starts a sign-in and waits for the person to accept it: the
// browser comes back to this machine by itself, or, with --code, the
// person types the code the page shows.
func (s *session) accepted(client *api.Client) (signin.Granted, error) {
	ask := signin.Ask
	if s.args.typedCode {
		ask = signin.AskForCode
	}
	asked, err := ask(s.ctx, client)
	if err != nil {
		return signin.Granted{}, fmt.Errorf("the sign-in could not be started: %w", err)
	}
	say("Accept this machine in your browser:\n\n  " + asked.URL + "\n")
	say("The page must show the code " + asked.Code + ".")
	if !s.args.typedCode {
		if !s.args.noBrowser {
			signin.OpenBrowser(asked.URL)
		}
		say(dim("Waiting for you to accept in the browser on this machine… (on a remote machine: renkei login --code)"))
		return asked.Wait(s.ctx, client)
	}
	for {
		typed, more := s.input.ask("\nOnce accepted, the page shows another code. Type it here: ")
		if !more {
			return signin.Granted{}, errors.New("no code was typed")
		}
		granted, err := asked.Claim(s.ctx, client, strings.TrimSpace(typed))
		if err == nil || errors.Is(err, signin.ErrClosed) {
			return granted, err
		}
		say(err.Error())
	}
}

func logout() error {
	stored := store.Read()
	if session := stored.SignedIn().Session; session != "" {
		// Best effort: the session is forgotten here whatever the server says.
		_, _ = api.New(stored.Server, session).Request(context.Background(), "POST", "/api/auth/sign-out", nil)
	}
	stored.ForgetSignIn()
	if err := store.Write(stored); err != nil {
		return quitf("The sign-in could not be taken off this machine: %s", err)
	}
	say("Signed out on this machine.")
	return nil
}

// signedIn is the client of the remembered sign-in, with the person's key
// connected to its session.
func (s *session) signedIn() (*api.Client, error) {
	stored := store.Read()
	signIn := stored.SignedIn()
	if stored.Server == "" || signIn.Session == "" {
		return nil, quit("Not signed in. Run: renkei login --server <address>")
	}
	client := api.New(stored.Server, signIn.Session)
	userKey, err := base64.StdEncoding.DecodeString(signIn.UserKey)
	if err != nil || len(userKey) == 0 {
		return client, nil
	}
	trust, err := signin.Connect(s.ctx, client, userKey, stored.Trust, false)
	switch {
	case errors.Is(err, signin.ErrUntrusted):
		return nil, quit(err.Error())
	case err != nil:
		// The turn will say so itself if the key is really missing.
		say(dim("[your encryption key could not be connected: " + err.Error() + "]"))
	case len(trust.InstanceKeys) != len(stored.Trust.InstanceKeys) || len(trust.SigningKeys) != len(stored.Trust.SigningKeys):
		stored.Trust = trust
		_ = store.Write(stored)
	}
	return client, nil
}

var yes = regexp.MustCompile(`(?i)^y(es)?$`)

// spaceFor is the local code space of this folder: the one
// remembered, else a new one.
func (s *session) spaceFor(client *api.Client, root string) (string, error) {
	stored := store.Read()
	if !slices.Contains(stored.Accepted, root) {
		say(notice)
		answer, _ := s.input.ask("Work in " + root + "? [y/N] ")
		if !yes.MatchString(strings.TrimSpace(answer)) {
			return "", quit("Nothing was started.")
		}
		stored.Accepted = append(stored.Accepted, root)
		_ = store.Write(stored)
	}
	if known := stored.Spaces[root]; known != "" {
		return known, nil
	}
	if spaceID, name := s.lastSpace(client, root); spaceID != "" {
		stored.Spaces[root] = spaceID
		_ = store.Write(stored)
		say(dim(fmt.Sprintf("Carrying on in the code space %q, last used from this folder.", name)))
		return spaceID, nil
	}
	name := filepath.Base(root)
	made, err := client.Request(s.ctx, "POST", "/api/code/local/spaces", map[string]string{"name": name})
	if err != nil {
		return "", quitf("The server could not be reached: %s", err)
	}
	spaceID := made.Text("spaceId")
	if !made.OK() || spaceID == "" {
		return "", quitf("The space could not be made: %s", made.Why())
	}
	stored.Spaces[root] = spaceID
	_ = store.Write(stored)
	say(dim(fmt.Sprintf("Made the code space %q for this folder.", name)))
	return spaceID, nil
}

// lastSpace is the local code space this person last connected to from
// this folder of this machine, with its name: what a machine that lost
// its note of the folder's space carries on in. "" when there is none, or
// the server cannot say; a new space is made then.
func (s *session) lastSpace(client *api.Client, root string) (spaceID, name string) {
	label, _ := os.Hostname()
	if label == "" {
		return "", ""
	}
	query := url.Values{"label": {label}, "root": {root}}
	found, err := client.Request(s.ctx, "GET", "/api/code/local/spaces?"+query.Encode(), nil)
	if err != nil || !found.OK() {
		return "", ""
	}
	return found.Text("spaceId"), found.Text("name")
}

// earlierShown is how many of the folder's chats the list offers.
const earlierShown = 10

// earlier are the person's chats in the space, newest first, to offer
// before a new one is started. None when the server cannot say: a new
// chat is started as before.
func earlier(ctx context.Context, client *api.Client, spaceID string) []tui.Prior {
	var listed struct {
		Chats []struct {
			ChatID    string    `json:"chatId"`
			Code      string    `json:"code"`
			Title     string    `json:"title"`
			UpdatedAt time.Time `json:"updatedAt"`
		} `json:"chats"`
	}
	path := fmt.Sprintf("/api/code/local/spaces/%s/chats?limit=%d", spaceID, earlierShown)
	if client.JSON(ctx, "GET", path, nil, &listed) != nil {
		return nil
	}
	priors := make([]tui.Prior, 0, len(listed.Chats))
	for _, each := range listed.Chats {
		priors = append(priors, tui.Prior{ChatID: each.ChatID, Code: each.Code, Title: each.Title, UpdatedAt: each.UpdatedAt})
	}
	return priors
}

// offersEarlier says whether the folder's earlier chats are offered
// before a new one: only to a person at a terminal, who can answer, and
// not with --new or a one-message -p.
func (s *session) offersEarlier() bool {
	return !s.args.fresh && s.args.prompt == nil && term.IsTerminal(os.Stdin.Fd())
}

// listed asks which of the earlier chats to carry on: the full screen's
// list, or numbered lines to answer. picked is false for a new chat.
func (s *session) listed(priors []tui.Prior) (tui.Prior, bool, error) {
	if s.fullScreen() {
		chatID, err := tui.Pick(s.ctx, priors, time.Now())
		switch {
		case errors.Is(err, tui.ErrLeft):
			return tui.Prior{}, false, quit("Nothing was started.")
		case err != nil:
			return tui.Prior{}, false, err
		}
		for _, prior := range priors {
			if prior.ChatID == chatID {
				return prior, true, nil
			}
		}
		return tui.Prior{}, false, nil
	}
	say("\nYour chats in this folder:")
	say("  0  Start a new chat")
	now := time.Now()
	for at, prior := range priors {
		say(fmt.Sprintf("  %d  %s", at+1, tui.PriorLine(prior, now)))
	}
	for {
		typed, more := s.input.ask("Carry on which? Its number or resume code, or Enter for a new chat: ")
		if !more {
			return tui.Prior{}, false, nil
		}
		if picked, ok := tui.Choose(typed, priors); ok {
			if picked < 0 {
				return tui.Prior{}, false, nil
			}
			return priors[picked], true, nil
		}
		say(fmt.Sprintf("%q is none of them: a number from 0 to %d, or a resume code.", strings.TrimSpace(typed), len(priors)))
	}
}

// resuming says which chat is carried on.
func resuming(title, code string) {
	if title == "" {
		title = "the chat"
	} else {
		title = fmt.Sprintf("%q", title)
	}
	say(dim(fmt.Sprintf("Resuming %s (%s).", title, code)))
}

// resumed is the space's chat with that resume code, and its title.
func resumed(ctx context.Context, client *api.Client, spaceID, code string) (chatID, title string, err error) {
	found, err := client.Request(ctx, "GET",
		"/api/code/local/spaces/"+spaceID+"/chats/"+url.PathEscape(code), nil)
	switch {
	case err != nil:
		return "", "", quitf("The server could not be reached: %s", err)
	case found.Status == 404:
		return "", "", quitf("No chat of yours in this space has the code %s.", code)
	case !found.OK() || found.Text("chatId") == "":
		return "", "", quit(found.Why())
	}
	return found.Text("chatId"), found.Text("title"), nil
}

// newChat starts a chat in the space.
func newChat(ctx context.Context, client *api.Client, spaceID string) (string, error) {
	made, err := client.Request(ctx, "POST", "/api/chat/chats", map[string]string{"spaceId": spaceID})
	if err != nil {
		return "", quitf("The server could not be reached: %s", err)
	}
	chatID := made.Text("chatId")
	if !made.OK() || chatID == "" {
		return "", quitf("A chat could not be started: %s", made.Why())
	}
	return chatID, nil
}

func (s *session) chatFor(client *api.Client, spaceID string) (string, error) {
	if code := s.args.code; code != "" {
		chatID, title, err := resumed(s.ctx, client, spaceID, code)
		if err != nil {
			return "", err
		}
		resuming(title, code)
		return chatID, nil
	}
	if s.offersEarlier() {
		if priors := earlier(s.ctx, client, spaceID); len(priors) > 0 {
			prior, picked, err := s.listed(priors)
			if err != nil {
				return "", err
			}
			if picked {
				resuming(prior.Title, prior.Code)
				return prior.ChatID, nil
			}
		}
	}
	chatID, err := newChat(s.ctx, client, spaceID)
	if err != nil {
		return "", err
	}
	say(dim("New chat. Resume it later with: renkei resume " + tui.Code(chatID)))
	return chatID, nil
}

// fullScreen says whether the chat takes the whole screen: a person at a
// terminal, who did not ask for plain lines.
func (s *session) fullScreen() bool {
	return s.args.prompt == nil && !s.args.plain &&
		term.IsTerminal(os.Stdin.Fd()) && term.IsTerminal(os.Stdout.Fd())
}

// printer draws a turn's items, keeping track of whether the model's
// words left the cursor in the middle of a line.
func printer() func(transcript.Printed) {
	midLine := false
	line := func(text string) {
		if midLine {
			fmt.Println()
		}
		fmt.Println(text)
		midLine = false
	}
	return func(item transcript.Printed) {
		switch item.Kind {
		case transcript.Text:
			fmt.Print(item.Text)
			midLine = !strings.HasSuffix(item.Text, "\n")
		case transcript.Tool:
			if item.Text == "" {
				line(dim("● " + item.Name))
			} else {
				line(dim("● " + item.Name + "  " + item.Text))
			}
		case transcript.Result:
			mark := "↳"
			if item.Failed {
				mark = "✗"
			}
			line(dim("  " + mark + " " + item.Text))
		case transcript.Ask:
			line("Renkei wants to run " + item.Name + ".")
		}
	}
}

func (s *session) decide(ask transcript.Printed) string {
	choices := "[y] once  [c] for this chat  [a] always  [n] no"
	if ask.Locked {
		choices = "[y] once  [n] no"
	}
	// No answer to be had (input ended) is a no.
	typed, _ := s.input.ask("Allow " + ask.Name + "? " + choices + " ")
	switch answer := strings.ToLower(strings.TrimSpace(typed)); {
	case answer == "y" || answer == "yes":
		return "once"
	case answer == "c" && !ask.Locked:
		return "chat"
	case answer == "a" && !ask.Locked:
		return "always"
	}
	return "deny"
}

// send runs one turn; it answers whether the turn completed.
func (s *session) send(client *api.Client, chatID, text string) bool {
	stop := make(chan struct{})
	var once sync.Once
	var restore func()
	restore = s.onInterrupt(func() {
		stopped := true
		once.Do(func() {
			stopped = false
			say(dim("\nStopping… (Ctrl-C again to quit)"))
			close(stop)
		})
		if stopped {
			os.Exit(130)
		}
	})
	defer restore()

	end := turn.Run(s.ctx, stop, client, chatID, text, turn.IO{Print: printer(), Decide: s.decide})
	fmt.Println()
	switch {
	case !end.Started:
		say("The message was not sent: " + end.Error)
	case end.Status != "completed" && end.Error != "":
		say(dim("[" + end.Status + ": " + end.Error + "]"))
	case end.Status != "completed":
		say(dim("[" + end.Status + "]"))
	}
	return end.Started && end.Status == "completed"
}

func (s *session) chat() error {
	client, err := s.signedIn()
	if err != nil {
		return err
	}
	root, err := os.Getwd()
	if err != nil {
		return quitf("This folder could not be read: %s", err)
	}
	spaceID, err := s.spaceFor(client, root)
	if err != nil {
		return err
	}
	onLine, hangUp := context.WithCancel(s.ctx)
	defer hangUp()
	// Once the full screen is up it is told of the line itself; until
	// then, and in plain lines, a drop is printed.
	var screen atomic.Bool
	lines := make(chan machine.Line, 8)
	first := machine.Hold(onLine, client, machine.Options{
		SendsQueue: s.args.prompt == nil && s.fullScreen(),
		Watch:      true,
		SpaceID:    spaceID, Root: root, Run: tools.Run,
		OnLine: func(line machine.Line) {
			switch {
			case screen.Load():
				select {
				case lines <- line:
				default:
				}
			case !line.Connected && !line.Refused:
				say(dim("[off the line: " + line.Why + "; trying again]"))
			}
		},
	})
	var line machine.Line
	select {
	case line = <-first:
	case <-s.ctx.Done():
		return nil
	}
	switch {
	case line.Refused && line.Status == 404:
		// The space was deleted on the server: forget it, so the next
		// run makes a new one.
		stored := store.Read()
		delete(stored.Spaces, root)
		_ = store.Write(stored)
		return quit("This folder’s space no longer exists on the server. Run renkei again to make a new one.")
	case line.Refused && line.Status == 401:
		return quit("The sign-in has ended. Run: renkei login")
	case line.Refused:
		return quitf("The server refused this machine: %s", line.Why)
	}
	say(dim("On the line: " + root))
	if latest := latestVersion(s.ctx, client.Server, false); update.Offered(version, latest) && !s.fullScreen() {
		say(dim("renkei " + latest + " is available (this is " + version + "). Run: renkei update"))
	}
	chatID, err := s.chatFor(client, spaceID)
	if err != nil {
		return err
	}
	if s.args.prompt != nil {
		if !s.send(client, chatID, *s.args.prompt) {
			return quit("")
		}
		return nil
	}
	if s.fullScreen() {
		screen.Store(true)
		// The screen reads Ctrl-C as a key and restores the terminal itself.
		defer s.onInterrupt(func() {})()
		return tui.Run(s.ctx, tui.Options{
			Chat: chat.Client{API: client, ChatID: chatID},
			Root: root, Server: client.Server, Version: version,
			Latest:  func(ctx context.Context) string { return latestVersion(ctx, client.Server, false) },
			Update:  func(ctx context.Context) (string, error) { return applyUpdate(ctx, client.Server) },
			NewChat: func(ctx context.Context) (string, error) { return newChat(ctx, client, spaceID) },
			Resume: func(ctx context.Context, code string) (string, error) {
				chatID, _, err := resumed(ctx, client, spaceID, code)
				return chatID, err
			},
		}, lines)
	}
	for {
		typed, more := s.input.ask("\n> ")
		typed = strings.TrimSpace(typed)
		// Ctrl-D, or the end of piped input, ends the session like /exit.
		if !more || typed == "/exit" || typed == "/quit" {
			return nil
		}
		if typed != "" {
			s.send(client, chatID, typed)
		}
	}
}

func run() error {
	parsed, err := parseArgs(os.Args[1:])
	if err != nil {
		return err
	}
	if exe, err := update.Executable(); err == nil {
		update.Tidy(exe)
	}
	ctx, end := context.WithCancel(context.Background())
	defer end()
	s := &session{args: parsed, input: readLines(os.Stdin), ctx: ctx}
	s.interrupt = func() { os.Exit(130) }
	interrupts := make(chan os.Signal, 1)
	signal.Notify(interrupts, os.Interrupt)
	go func() {
		for range interrupts {
			s.mu.Lock()
			do := s.interrupt
			s.mu.Unlock()
			do()
		}
	}()
	switch parsed.command {
	case "help":
		say(help)
	case "version":
		say("renkei " + version)
		if server := store.Read().Server; server != "" {
			if latest := latestVersion(ctx, server, true); update.Offered(version, latest) {
				say(server + " hands out " + latest + ". Run: renkei update")
			}
		}
	case "update":
		return selfUpdate(ctx)
	case "login":
		return s.login()
	case "logout":
		return logout()
	default:
		return s.chat()
	}
	return nil
}

func main() {
	if err := run(); err != nil {
		if message := err.Error(); message != "" {
			fmt.Fprintln(os.Stderr, message)
		}
		os.Exit(1)
	}
}

// latestVersion is the version the server hands out: what it said last,
// asked again once a day, or now when fresh. A server that cannot be
// reached in a moment is asked another time; nothing waits on it.
func latestVersion(ctx context.Context, server string, fresh bool) string {
	stored := store.Read()
	if !fresh && !update.Due(stored.UpdateCheckedAt, time.Now()) && stored.Server == server {
		return stored.UpdateSeen
	}
	ctx, done := context.WithTimeout(ctx, 3*time.Second)
	defer done()
	release, err := update.Check(ctx, server)
	if err != nil {
		return stored.UpdateSeen
	}
	stored = store.Read()
	stored.UpdateCheckedAt, stored.UpdateSeen = time.Now(), release.Version
	_ = store.Write(stored)
	return release.Version
}

// applyUpdate replaces this command with the server's build, and says
// which version it now is.
func applyUpdate(ctx context.Context, server string) (string, error) {
	release, err := update.Check(ctx, server)
	switch {
	case err != nil:
		return "", fmt.Errorf("the server could not be asked: %w", err)
	case release.Version == "":
		return "", errors.New("the server has no builds to hand out")
	case release.Version == version:
		return version, nil
	}
	exe, err := update.Executable()
	if err != nil {
		return "", err
	}
	if err := update.Apply(ctx, server, release, exe); err != nil {
		return "", err
	}
	stored := store.Read()
	stored.UpdateCheckedAt, stored.UpdateSeen = time.Now(), release.Version
	_ = store.Write(stored)
	return release.Version, nil
}

func selfUpdate(ctx context.Context) error {
	server := store.Read().Server
	if server == "" {
		return quit("Sign in first, so renkei knows which server to update from: renkei login")
	}
	if version == update.Dev {
		say("This renkei was built from a checkout (dev); it will be replaced with " + server + "’s build.")
	}
	now, err := applyUpdate(ctx, server)
	switch {
	case err != nil:
		return quitf("Not updated: %s.", err)
	case now == version:
		say("renkei " + version + " is already the version " + server + " hands out.")
	default:
		say("Updated renkei " + version + " → " + now + ".")
	}
	return nil
}
