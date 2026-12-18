// Package tui is Renkei in the terminal, full screen: the chat's thread
// above, the message box below, and between them what is waiting — the
// reply in progress, the messages queued behind it, the files to go with
// the next one, a tool asking to run.
//
// The model is the screen's state and Update is its only writer, as a
// reducer is on the page: a key or an answer from the server comes in as
// a message, the state changes, and what has to happen next goes out as a
// command (effects.go). view.go draws the state; commands.go says what
// the slash commands and Tab mean. The thread itself is package thread's.
package tui

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"charm.land/bubbles/v2/key"
	"charm.land/bubbles/v2/spinner"
	"charm.land/bubbles/v2/textarea"
	"charm.land/bubbles/v2/viewport"
	tea "charm.land/bubbletea/v2"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/chat"
	"github.com/campfhir/renkei/apps/cli/internal/machine"
	"github.com/campfhir/renkei/apps/cli/internal/sendid"
	"github.com/campfhir/renkei/apps/cli/internal/thread"
)

// Options is what the screen is started with.
type Options struct {
	Chat chat.Client
	// Root is the space's folder, and Server where Renkei is.
	Root    string
	Server  string
	Version string
	// NewChat starts another chat in the folder's space and answers
	// its id; Resume finds one by its resume code.
	NewChat func(ctx context.Context) (string, error)
	Resume  func(ctx context.Context, code string) (string, error)
	// Latest is the version the server hands out (asked at most once a
	// day); Update replaces this command with it and answers the version
	// now on disk. Either may be nil.
	Latest func(ctx context.Context) string
	Update func(ctx context.Context) (string, error)
}

// titleMax is the longest name the server keeps for a chat.
const titleMax = 200

// Code is a chat's resume code: the head of its id.
func Code(chatID string) string {
	code := strings.ReplaceAll(chatID, "-", "")
	return code[:min(8, len(code))]
}

type model struct {
	options Options
	ctx     context.Context
	// out is how work running beside the screen reports back (effects.go).
	out *outbox
	// unwatch ends the watch of the chat on screen.
	unwatch context.CancelFunc

	chat   chat.Chat
	models []chat.Model
	// connectors are what the chat may use, and bots who it may ask, as
	// last read: nil until they are.
	connectors []chat.Connector
	bots       []chat.Bot
	thread     *thread.Thread
	loaded     bool

	// turn is the reply being followed, empty when none is; sending is
	// the moment between a message leaving and its turn being known.
	turn     string
	since    time.Time
	sending  bool
	stopping bool

	queue []chat.Queued
	// attached are the files to go with the next message.
	attached []thread.Attachment
	// editing is the prompt being corrected: Enter resends it. editingID
	// is the id of a resend of it whose answer was lost, for the next try.
	editing   string
	editingID string

	// notice is the one line of news under the thread; bad when it is a
	// failure.
	notice string
	bad    bool
	// offLine says why the machine is off the line, when it is.
	offLine string
	// owed: the line is (back) on and the queue has not been looked at
	// since; what waited while it was off goes out at the next look.
	owed bool
	// queueHeard: the watch has said what the queue holds.
	queueHeard bool
	// unreachable: the server could not be reached at the last try. What
	// is sent meanwhile is held here (held), since the queue lives on the
	// server; known are the queued ids the server last said it holds.
	unreachable bool
	held        []chat.Queued
	known       map[int64]bool
	// newer is the version the server hands out, when it is not this one;
	// updated is the version /update put on disk.
	newer, updated string

	// overlay is what covers the thread: "", "help", "models" or "queue".
	overlay string
	pick    int
	// offers are Tab's completions, shown until the next key.
	offers []string
	// suggested is the command picked in the list over the box while a
	// /command is typed.
	suggested int
	// sent is what Up and Down recall.
	sent history

	input  textarea.Model
	scroll viewport.Model
	spin   spinner.Model
	width  int
	height int
	drawn  map[string]string
}

func newModel(ctx context.Context, options Options) *model {
	input := textarea.New()
	input.Prompt = "› "
	input.Placeholder = "Message Renkei — / for commands, # for files, @ for a bot"
	input.ShowLineNumbers = false
	input.DynamicHeight = true
	input.MinHeight = 1
	input.MaxHeight = 8
	input.CharLimit = 200_000
	// Enter sends; a new line is typed with one of these.
	input.KeyMap.InsertNewline = key.NewBinding(key.WithKeys("shift+enter", "alt+enter", "ctrl+j"))
	input.Focus()
	m := &model{
		options: options, ctx: ctx, out: &outbox{},
		thread: thread.New(),
		input:  input,
		scroll: viewport.New(),
		spin:   spinner.New(spinner.WithSpinner(spinner.MiniDot)),
		width:  80, height: 24,
		drawn: map[string]string{},
	}
	m.scroll.KeyMap = viewport.KeyMap{}
	m.layout()
	return m
}

func (m *model) Init() tea.Cmd {
	// What the page queued while no machine was here goes out once the
	// queue is first heard.
	m.owed = true
	return tea.Batch(m.load(""), m.loadModels(), m.watch(), m.latest(), m.spin.Tick)
}

// busy: a reply is running, or about to; a message sent now waits its turn.
func (m *model) busy() bool {
	return m.turn != "" || m.sending
}

func (m *model) say(format string, args ...any) {
	m.notice, m.bad = fmt.Sprintf(format, args...), false
}

func (m *model) fail(format string, args ...any) {
	m.notice, m.bad = fmt.Sprintf(format, args...), true
}

func (m *model) Update(message tea.Msg) (tea.Model, tea.Cmd) {
	atBottom, covered, offset := m.scroll.AtBottom(), m.overlay, m.scroll.YOffset()
	command := m.take(message)
	// A key that scrolled the thread is the person scrolling away: it
	// must not be undone by keeping to the newest line below.
	scrolled := m.scroll.YOffset() != offset
	m.layout()
	switch {
	case m.overlay != "" && m.overlay != covered:
		// What covers the thread is read from its top.
		m.scroll.GotoTop()
	case m.overlay == "" && !scrolled && (atBottom || covered != ""):
		// The thread stays on its newest line unless the person scrolled away.
		m.scroll.GotoBottom()
	}
	return m, command
}

func (m *model) take(message tea.Msg) tea.Cmd {
	switch message := message.(type) {
	case tea.WindowSizeMsg:
		if message.Width > 0 && message.Height > 0 {
			m.width, m.height = message.Width, message.Height
			m.drawn = map[string]string{}
		}
	case tea.KeyPressMsg:
		return m.key(message)
	case tea.PasteMsg:
		if file := droppedFile(message.Content); file != "" {
			return m.attach(file)
		}
		return m.typeInto(message)
	case spinner.TickMsg:
		var next tea.Cmd
		m.spin, next = m.spin.Update(message)
		return next
	case loadedMsg:
		return m.onLoaded(message)
	case modelsMsg:
		if message.err == nil {
			m.models = message.models
		}
	case toolsMsg:
		return m.onTools(message)
	case botsMsg:
		return m.onBots(message)
	case watchedMsg:
		if message.Dropped {
			// The queue as last heard may have changed meanwhile: what is
			// held waits for the watch to say again what it holds.
			if message.chatID == m.options.Chat.ChatID {
				m.queueHeard = false
			}
			return nil
		}
		// The watch is open again: the server is there.
		return tea.Batch(m.reached(), m.onWatched(message))
	case eventMsg:
		if message.turnID != m.turn {
			return nil
		}
		if end := m.thread.Apply(message.event); end != nil {
			return m.onEnd(*end)
		}
	case sentMsg:
		return m.onSent(message)
	case attachedMsg:
		if message.err != nil {
			m.fail("%s was not attached: %s", filepath.Base(message.file), message.err)
			return nil
		}
		m.attached = append(m.attached, message.attachment)
		m.say("Attached %s. It goes with your next message.", message.attachment.Filename)
	case doneMsg:
		if message.err != nil {
			m.lost(message.err)
			m.fail("%s: %s", message.what, message.err)
		}
	case savedMsg:
		return m.onSaved(message)
	case chatMsg:
		return m.onChat(message)
	case latestMsg:
		m.newer = ""
		if latest := string(message); latest != "" && latest != m.options.Version && m.options.Version != "dev" {
			m.newer = latest
		}
	case updatedMsg:
		if message.err != nil {
			m.fail("Not updated: %s.", message.err)
			return nil
		}
		m.newer = ""
		if message.version == m.options.Version {
			m.say("renkei %s is already the version the server hands out.", m.options.Version)
			return nil
		}
		m.updated = message.version
		m.say("Updated to renkei %s. It starts the next time you run renkei: /exit, then renkei resume %s.", message.version, Code(m.options.Chat.ChatID))
	case lineMsg:
		wasOff := m.offLine != ""
		m.offLine = ""
		if !message.Connected {
			m.offLine = message.Why
			if message.Unreachable {
				m.unreachable = true
			}
			return nil
		}
		// Back on the line: what waited goes out, the machine's first.
		if wasOff {
			m.owed = true
		}
		return tea.Batch(m.reached(), m.settleOwed())
	default:
		return m.typeInto(message)
	}
	return nil
}

// typeInto hands the message box what is its own: typing, the cursor's blink.
func (m *model) typeInto(message tea.Msg) tea.Cmd {
	var next tea.Cmd
	m.input, next = m.input.Update(message)
	return next
}

func (m *model) onLoaded(message loadedMsg) tea.Cmd {
	if message.chatID != m.options.Chat.ChatID {
		return nil
	}
	if message.err != nil {
		// A server that is not there is said under the thread, and the
		// chat is read again when it is back.
		if !m.lost(message.err) {
			m.fail("The chat could not be read: %s", message.err)
		}
		return nil
	}
	var models tea.Cmd
	if m.unreachable && len(m.models) == 0 {
		models = m.loadModels()
	}
	m.unreachable = false
	m.chat, m.loaded = message.chat, true
	// The chat's connectors and the bots to ask, now that its space is
	// known, until they have been read.
	if m.connectors == nil {
		models = tea.Batch(models, m.loadTools(false))
	}
	if m.bots == nil {
		models = tea.Batch(models, m.loadBots(false))
	}
	// A reading asked for before a reply began would undo what its
	// stream has brought since: the reply's end asks again.
	if message.following != m.turn {
		return models
	}
	m.thread.Load(message.messages, message.following)
	var earlier []string
	for _, each := range m.thread.Messages {
		if text := each.Text(); each.Kind == "prompt" && text != "" {
			earlier = append(earlier, text)
		}
	}
	m.sent.seed(earlier)
	m.drawn = map[string]string{}
	// A reply was already running when the chat was opened.
	if active := message.chat.ActiveTurn; active != nil && m.turn == "" && message.following == "" {
		return tea.Batch(models, m.follow(active.ID))
	}
	return tea.Batch(models, m.settleOwed())
}

// settleOwed sends what waited for the machine, once the chat is read,
// its queue heard, and nothing runs: whichever of those comes last.
func (m *model) settleOwed() tea.Cmd {
	if !m.owed || !m.loaded || !m.queueHeard || m.busy() || m.offLine != "" {
		return nil
	}
	m.owed = false
	return m.drain()
}

func (m *model) onWatched(message watchedMsg) tea.Cmd {
	if message.chatID != m.options.Chat.ChatID {
		return nil
	}
	if message.Queue != nil {
		m.queue, m.queueHeard = *message.Queue, true
		m.known = map[int64]bool{}
		for _, queued := range m.queue {
			m.known[queued.ID] = true
		}
		// What is held joins it before anything goes, so the machine's
		// own still go first.
		if handed := m.handHeld(); handed != nil {
			return handed
		}
		if command := m.settleOwed(); command != nil {
			return command
		}
	}
	// Whatever the watch says, the server is there to hand what is held
	// to: behind a turn it names, which is followed first.
	if len(m.held) > 0 && m.queueHeard {
		var following tea.Cmd
		if message.Turn != nil && *message.Turn != "" && *message.Turn != m.turn {
			following = m.follow(*message.Turn)
		}
		return tea.Batch(following, m.handHeld())
	}
	// A turn this screen did not start: sent from the page, or from the queue there.
	if message.Turn != nil && *message.Turn != "" && *message.Turn != m.turn {
		return m.follow(*message.Turn)
	}
	// A reply that was over before it could be followed; one being
	// followed is read again at its end anyway.
	if message.Thread && !m.busy() {
		return m.load("")
	}
	return nil
}

func (m *model) onEnd(end thread.End) tea.Cmd {
	m.turn, m.stopping = "", false
	switch {
	case end.Status == "completed":
		m.notice = ""
	case end.Status == "canceled":
		m.say("Stopped.")
	case end.Error != "":
		m.fail("The reply %s: %s", end.Status, end.Error)
	default:
		m.fail("The reply was %s.", end.Status)
	}
	// The chat as the server has it now: the rows as they were kept, and its size.
	return tea.Batch(m.load(""), m.drain())
}

// drain sends the next of the queue, now that the reply before it is
// done: what was queued on this machine first, then the oldest. Nothing
// goes while the machine is off the line; it is owed for when it is back.
func (m *model) drain() tea.Cmd {
	if len(m.queue) == 0 {
		return nil
	}
	if m.offLine != "" {
		m.owed = true
		return nil
	}
	at := 0
	for index, queued := range m.queue {
		if queued.From == "machine" {
			at = index
			break
		}
	}
	next := m.queue[at]
	m.queue = append(append([]chat.Queued{}, m.queue[:at]...), m.queue[at+1:]...)
	m.sending = true
	if next.Kind == "compact" {
		return m.send(sending{id: idOf(next), queue: m.queue, compact: true, drained: true})
	}
	return m.send(sending{id: idOf(next), queue: m.queue, text: next.Input.Text, attachments: next.Input.Attachments, drained: true})
}

func (m *model) onSent(message sentMsg) tea.Cmd {
	m.sending = false
	switch {
	case message.err == nil:
		if message.turnID != m.turn {
			return m.follow(message.turnID)
		}
	case m.lost(message.err):
		was := message.was
		switch {
		case was.drained && !message.saved:
			// The server still holds it in its queue, and says so when it is back.
			m.owed = true
		case was.resend != "":
			m.fail("Not resent: the server cannot be reached.")
			if m.input.Value() == "" {
				m.input.SetValue(was.text)
				m.editing, m.editingID = was.resend, was.id
			}
		case was.compact:
			m.hold(chat.Queued{Kind: "compact", SendID: was.id})
		default:
			m.hold(chat.Queued{Kind: "message", SendID: was.id, Input: &chat.QueuedInput{Text: was.text, Attachments: was.attachments}})
		}
	case chat.MachineOffline(message.err):
		// The server lost this machine before it knew: the message waits.
		m.owed = true
		if message.was.compact {
			m.queue = append([]chat.Queued{{ID: time.Now().UnixMilli(), Kind: "compact", From: "machine", SendID: message.was.id}}, m.queue...)
			return m.saveQueue()
		}
		if message.was.resend == "" {
			return m.enqueue(message.was.id, message.was.text, message.was.attachments)
		}
		m.fail("Not resent: %s", message.err)
	case chat.Running(message.err) && message.was.drained:
		// The page had the queue too and sent it first.
	case chat.Running(message.err) && !message.was.compact && message.was.resend == "":
		// A reply started elsewhere in the meantime: the message waits behind it.
		return m.enqueue(message.was.id, message.was.text, message.was.attachments)
	default:
		m.fail("Not sent: %s", message.err)
		if m.input.Value() == "" && message.was.text != "" {
			m.input.SetValue(message.was.text)
			m.attached = message.was.attachments
		}
	}
	return nil
}

func (m *model) onChat(message chatMsg) tea.Cmd {
	if message.err != nil {
		m.fail("%s", message.err)
		return nil
	}
	m.options.Chat.ChatID = message.chatID
	m.chat, m.loaded = chat.Chat{}, false
	m.thread = thread.New()
	if len(m.held) > 0 {
		m.fail("%d message(s) waiting for the server were dropped with the chat before.", len(m.held))
	}
	m.turn, m.sending, m.queue, m.attached, m.editing, m.queueHeard = "", false, nil, nil, "", false
	m.held, m.known = nil, nil
	m.connectors, m.bots = nil, nil
	m.drawn = map[string]string{}
	if !m.bad {
		m.say("%s Resume it later with: renkei resume %s", message.what, Code(message.chatID))
	}
	return tea.Batch(m.load(""), m.watch())
}

// enqueue holds a message behind the running reply, on the server, where
// the page sees it too.
func (m *model) enqueue(id, text string, attachments []thread.Attachment) tea.Cmd {
	if attachments == nil {
		attachments = []thread.Attachment{}
	}
	queued := chat.Queued{
		ID: time.Now().UnixMilli(), Kind: "message", From: "machine", SendID: id,
		Input: &chat.QueuedInput{Text: text, Attachments: attachments},
	}
	if m.unreachable {
		m.hold(queued)
		return nil
	}
	m.queue = append(m.queue, queued)
	return m.saveQueue()
}

// idOf is the id a queued item goes out with: its own, or for one queued
// by an older client without one, a fresh one.
func idOf(queued chat.Queued) string {
	if queued.SendID != "" {
		return queued.SendID
	}
	return sendid.New()
}

// hold keeps what was sent while the server cannot be reached, here,
// until the watch is back with the server's queue to add it to.
func (m *model) hold(queued chat.Queued) {
	if queued.ID == 0 {
		queued.ID = time.Now().UnixMilli()
	}
	if queued.Input != nil && queued.Input.Attachments == nil {
		queued.Input.Attachments = []thread.Attachment{}
	}
	queued.From = "machine"
	if queued.SendID == "" {
		queued.SendID = sendid.New()
	}
	m.held = append(m.held, queued)
}

// handHeld adds what was sent while the server could not be reached to
// its queue as last heard, after what it holds; the machine's go out
// first all the same. Each keeps its id, so one that did start a turn
// before its answer was lost is answered with that turn, not sent twice.
func (m *model) handHeld() tea.Cmd {
	if len(m.held) == 0 || !m.queueHeard {
		return nil
	}
	m.queue = append(m.queue, m.held...)
	m.held = nil
	m.owed = true
	// A drain saves the queue it leaves; otherwise it is saved here.
	if command := m.settleOwed(); command != nil {
		return command
	}
	return m.saveQueue()
}

// lost says whether err is the server not being there, and remembers so.
func (m *model) lost(err error) bool {
	if !api.Unreachable(err) {
		return false
	}
	m.unreachable = true
	return true
}

// reached is the server answering again after it could not be reached:
// the chat is read again, and what the server has replaces what is on
// screen, whatever happened here meanwhile. A reply being followed is
// read again at its end.
func (m *model) reached() tea.Cmd {
	if !m.unreachable {
		return nil
	}
	m.unreachable = false
	if !m.bad {
		m.notice = ""
	}
	var commands []tea.Cmd
	if !m.busy() {
		commands = append(commands, m.load(""))
	}
	if len(m.models) == 0 {
		commands = append(commands, m.loadModels())
	}
	return tea.Batch(commands...)
}

// onSaved: a queue the server could not be reached to save keeps what it
// does not hold yet here, rather than losing it when the watch is back.
func (m *model) onSaved(message savedMsg) tea.Cmd {
	if message.err == nil {
		for _, queued := range message.queue {
			if m.known == nil {
				m.known = map[int64]bool{}
			}
			m.known[queued.ID] = true
		}
		return nil
	}
	if !m.lost(message.err) {
		m.fail("The queue was not saved: %s", message.err)
		return nil
	}
	kept := m.queue[:0:0]
	for _, queued := range m.queue {
		if queued.From == "machine" && !m.known[queued.ID] {
			m.held = append(m.held, queued)
			continue
		}
		kept = append(kept, queued)
	}
	m.queue = kept
	return nil
}

func (m *model) key(press tea.KeyPressMsg) tea.Cmd {
	name := press.String()
	hadOffers := m.offers != nil
	m.offers = nil
	switch name {
	case "ctrl+c":
		switch {
		case m.turn != "":
			return m.stop()
		case m.input.Value() != "":
			m.input.Reset()
			return nil
		}
		return tea.Quit
	case "ctrl+d":
		if m.input.Value() == "" {
			return tea.Quit
		}
	}
	if m.overlay != "" {
		return m.overlayKey(name)
	}
	if ask := m.thread.Ask; ask != nil && m.turn != "" && m.input.Value() == "" {
		if decision := decisionOf(name, ask.Locked); decision != "" {
			m.thread.Ask = nil
			return m.decide(ask.ToolUseID, decision)
		}
		// An answer the ask does not offer is not typed into the box either.
		if decisionOf(name, false) != "" {
			return nil
		}
	}
	if scrollKey(&m.scroll, name) {
		return nil
	}
	switch name {
	case "esc":
		switch {
		case hadOffers:
		case m.turn != "":
			return m.stop()
		case m.editing != "":
			m.editing, m.editingID = "", ""
			m.input.Reset()
			m.say("Left your message as it was.")
		}
		return nil
	case "enter":
		if picked := m.suggestion(); picked != nil && "/"+picked.name != strings.TrimSpace(m.input.Value()) {
			// The list's pick, not the letters typed so far.
			if picked.args != "" {
				m.input.SetValue("/" + picked.name + " ")
				m.input.MoveToEnd()
				return nil
			}
			m.input.SetValue("/" + picked.name)
		}
		return m.submit()
	case "tab":
		if picked := m.suggestion(); picked != nil {
			m.input.SetValue("/" + picked.name + " ")
			m.input.MoveToEnd()
			return nil
		}
		m.complete()
		return nil
	case "up":
		if listed := suggestions(m.input.Value()); len(listed) > 0 {
			m.suggested = (m.suggested - 1 + len(listed)) % len(listed)
			return nil
		}
		// On the box's first line, Up is the shell's: the message before.
		if m.input.Line() == 0 {
			if entry, ok := m.sent.up(m.input.Value()); ok {
				m.recall(entry)
			}
			return nil
		}
	case "down":
		if listed := suggestions(m.input.Value()); len(listed) > 0 {
			m.suggested = (m.suggested + 1) % len(listed)
			return nil
		}
		if m.sent.walking() && m.input.Line() >= m.input.LineCount()-1 {
			if entry, ok := m.sent.down(); ok {
				m.recall(entry)
			}
			return nil
		}
	case "ctrl+o":
		return m.run("model", "")
	case "ctrl+t":
		return m.run("thinking", "")
	case "ctrl+r":
		return m.run("retry", "")
	case "ctrl+v":
		return m.run("paste", "")
	}
	before := m.input.Value()
	command := m.typeInto(press)
	if m.input.Value() != before {
		// What was recalled is now being changed: it is the person's own.
		m.sent.leave()
		m.suggested = 0
	}
	return command
}

// recall puts an earlier message in the box, the cursor at its end.
func (m *model) recall(entry string) {
	m.input.SetValue(entry)
	m.input.MoveToEnd()
}

// suggestion is the command picked in the list over the box, or nil
// when no list is shown.
func (m *model) suggestion() *command {
	listed := suggestions(m.input.Value())
	if len(listed) == 0 {
		return nil
	}
	return &listed[min(m.suggested, len(listed)-1)]
}

// decisionOf is the answer a key gives a tool's ask, empty for a key
// that is not one. A tool the organization locks cannot be remembered.
func decisionOf(name string, locked bool) string {
	switch {
	case name == "y":
		return "once"
	case name == "n":
		return "deny"
	case name == "c" && !locked:
		return "chat"
	case name == "a" && !locked:
		return "always"
	}
	return ""
}

// scrollKey moves the thread for the keys that scroll it, and says
// whether the key was one. A Mac has no Page Up key: Fn+Up is one, but
// the Terminal and iTerm2 keep it (and Fn+Down, Home, End) for their own
// scrollback, which the full screen has none of, and pass only the
// Shift form on — so each is taken with Shift, Ctrl or Alt as well.
func scrollKey(scroll *viewport.Model, name string) bool {
	switch name {
	case "pgup", "shift+pgup", "ctrl+pgup", "alt+pgup":
		scroll.PageUp()
	case "pgdown", "shift+pgdown", "ctrl+pgdown", "alt+pgdown":
		scroll.PageDown()
	case "shift+up", "alt+up":
		scroll.ScrollUp(3)
	case "shift+down", "alt+down":
		scroll.ScrollDown(3)
	case "shift+home", "ctrl+home":
		scroll.GotoTop()
	case "shift+end", "ctrl+end":
		scroll.GotoBottom()
	default:
		return false
	}
	return true
}

func (m *model) overlayKey(name string) tea.Cmd {
	if scrollKey(&m.scroll, name) {
		return nil
	}
	switch name {
	case "esc", "q":
		m.overlay = ""
	case "up", "k":
		m.pick = max(m.pick-1, 0)
	case "down", "j":
		m.pick = min(m.pick+1, max(len(m.models)-1, 0))
	case "enter":
		if m.overlay != "models" || m.pick >= len(m.models) {
			m.overlay = ""
			return nil
		}
		return m.useModel(m.models[m.pick])
	}
	return nil
}

func (m *model) useModel(picked chat.Model) tea.Cmd {
	if picked.LimitReached != "" {
		m.fail("%s cannot be used right now: %s", picked.Label, picked.LimitReached)
		return nil
	}
	m.overlay = ""
	m.chat.ModelID = picked.ID
	m.say("Model: %s", picked.Label)
	return m.set("llmModelId", picked.ID, "The model was not changed")
}

// complete fills in the word under the cursor as far as its offers
// agree, and shows them when there are several.
func (m *model) complete() {
	text := m.input.Value()
	word, offers := completions(m.options.Root, text, m.connectors, m.bots)
	if len(offers) == 0 {
		return
	}
	filled := common(offers)
	if len(offers) == 1 && !folder(filled) {
		filled += " "
	}
	if len(filled) > len(word) {
		m.input.SetValue(strings.TrimSuffix(text, word) + filled)
		m.input.MoveToEnd()
	}
	if len(offers) > 1 {
		m.offers = offers
	}
}

func (m *model) submit() tea.Cmd {
	text := strings.TrimSpace(m.input.Value())
	m.suggested = 0
	if text != "" && m.editing == "" {
		m.sent.add(text)
	}
	if name, rest, ok := typed(text); ok {
		m.input.Reset()
		return m.run(name, rest)
	}
	if text == "" && len(m.attached) == 0 {
		return nil
	}
	if !m.loaded && !m.unreachable {
		m.fail("The chat is not open yet.")
		return nil
	}
	attachments := m.attached
	m.input.Reset()
	m.attached = nil
	m.notice = ""
	if editing := m.editing; editing != "" {
		if m.busy() {
			m.fail("Wait for the reply to end, or stop it, before resending.")
			m.input.SetValue(text)
			return nil
		}
		// A resend whose answer was lost goes again under its own id.
		id := m.editingID
		if id == "" {
			id = sendid.New()
		}
		m.editing, m.editingID = "", ""
		m.sending = true
		return m.send(sending{id: id, resend: editing, text: text})
	}
	if m.busy() || m.offLine != "" || m.unreachable {
		// Behind the reply, or until the line or the server is back.
		return m.enqueue(sendid.New(), text, attachments)
	}
	m.sending = true
	return m.send(sending{id: sendid.New(), text: text, attachments: attachments})
}

// run carries out a slash command.
func (m *model) run(name, rest string) tea.Cmd {
	found := named(name)
	if found == nil {
		m.fail("No command /%s. /help lists them.", name)
		return nil
	}
	switch found.name {
	case "help":
		m.overlay = "help"
	case "exit":
		return tea.Quit
	case "model":
		return m.pickModel(rest)
	case "thinking":
		to, ok := onOff(rest, m.chat.Thinking)
		if !ok {
			m.fail("/thinking on, or /thinking off")
			return nil
		}
		m.chat.Thinking = to
		m.say("Thinking is %s.", onWord(to))
		return m.set("thinkingEnabled", to, "Thinking was not changed")
	case "auto":
		to, ok := onOff(rest, m.chat.Auto)
		if !ok {
			m.fail("/auto on, or /auto off")
			return nil
		}
		m.chat.Auto = to
		m.say("Auto mode is %s.", onWord(to))
		return m.set("autoMode", to, "Auto mode was not changed")
	case "retry", "edit":
		return m.again(found.name == "edit")
	case "attach":
		if rest == "" {
			m.fail("Which file? /attach <file>")
			return nil
		}
		return m.attach(strings.Trim(rest, `'"`))
	case "paste":
		return m.pasteImage()
	case "detach":
		m.attached = nil
		m.say("Nothing is attached.")
	case "tools":
		return m.tools(rest)
	case "bots":
		return m.botsOf(rest)
	case "queue":
		return m.queued(rest)
	case "compact":
		if m.busy() || m.offLine != "" {
			m.queue = append(m.queue, chat.Queued{ID: time.Now().UnixMilli(), Kind: "compact", From: "machine", SendID: sendid.New()})
			return m.saveQueue()
		}
		m.sending = true
		return m.send(sending{id: sendid.New(), compact: true})
	case "update":
		return m.update()
	case "stop":
		if m.turn == "" {
			m.say("Nothing is running.")
			return nil
		}
		return m.stop()
	case "new":
		return m.another("", "New chat.")
	case "resume":
		if rest == "" {
			m.fail("Which chat? /resume <code>")
			return nil
		}
		return m.another(rest, "Resumed.")
	case "rename":
		title := strings.TrimSpace(rest)
		if title == "" {
			m.fail("What is it called? /rename <title>")
			return nil
		}
		if runes := []rune(title); len(runes) > titleMax {
			title = string(runes[:titleMax])
		}
		m.chat.Title = title
		m.say("Renamed this chat %q.", title)
		return m.set("title", title, "The chat was not renamed")
	}
	return nil
}

func onWord(on bool) string {
	if on {
		return "on"
	}
	return "off"
}

// pickModel switches to the model named, or opens the list of them.
func (m *model) pickModel(named string) tea.Cmd {
	if len(m.models) == 0 {
		m.fail("The models could not be read; try again in a moment.")
		return m.loadModels()
	}
	if named == "" {
		m.overlay, m.pick = "models", 0
		for at, each := range m.models {
			if each.ID == m.chat.ModelID || (m.chat.ModelID == "" && each.IsDefault) {
				m.pick = at
			}
		}
		// The limits may have moved since the list was read.
		return m.loadModels()
	}
	var matches []chat.Model
	for _, each := range m.models {
		if strings.EqualFold(each.Label, named) || strings.EqualFold(each.Model, named) {
			return m.useModel(each)
		}
		if strings.Contains(strings.ToLower(each.Label+" "+each.Model), strings.ToLower(named)) {
			matches = append(matches, each)
		}
	}
	if len(matches) != 1 {
		m.fail("Which model is %q? /model lists them.", named)
		return nil
	}
	return m.useModel(matches[0])
}

// candidates are the names a typed one could have meant, in a line: the
// ones it begins, or all of them when it begins none.
func candidates(names [][]string, could []int) string {
	var listed []string
	for at, each := range names {
		if len(could) == 0 {
			listed = append(listed, each[0])
		}
		for _, one := range could {
			if one == at {
				listed = append(listed, each[0])
			}
		}
	}
	return strings.Join(listed, ", ")
}

// tools lists the connectors the chat may use, or switches one: on
// <name>, off <name>.
func (m *model) tools(rest string) tea.Cmd {
	verb, name, _ := strings.Cut(rest, " ")
	on, ok := onOff(verb, false)
	switch {
	case rest == "":
		// Read again: the space or the page may have changed them.
		return m.loadTools(true)
	case !ok || strings.TrimSpace(name) == "":
		m.fail("/tools, /tools on <name> or /tools off <name>")
		return nil
	case m.connectors == nil:
		m.fail("The connectors could not be read; try again in a moment.")
		return m.loadTools(false)
	}
	names := connectorNames(m.connectors)
	at, could := meant(name, names)
	switch {
	case at >= 0:
		return m.setTool(m.connectors[at], on)
	case len(could) > 0:
		m.fail("Which connector is %q? %s.", strings.TrimSpace(name), candidates(names, could))
	case len(names) == 0:
		m.fail("You have no connectors to switch.")
	default:
		m.fail("No connector %q. There is %s.", strings.TrimSpace(name), candidates(names, nil))
	}
	return nil
}

func (m *model) onTools(message toolsMsg) tea.Cmd {
	if message.chatID != m.options.Chat.ChatID {
		return nil
	}
	label := message.switched
	if err := message.err; err != nil {
		lost := m.lost(err)
		switch {
		case label == "" && !message.show:
			// Read behind the screen: /tools asks again.
		case label == "":
			m.fail("The connectors could not be read: %s", err)
		case lost:
			m.fail("%s was not switched: the server cannot be reached.", label)
		case chat.Refusal(err) == "locked":
			m.fail("This space keeps %s on.", label)
		case chat.Refusal(err) == "no-connector":
			m.fail("You no longer have %s to switch.", label)
		case chat.Refusal(err) == "read-only":
			m.fail("Only the chat's owner can change its tools.")
		default:
			m.fail("%s was not switched: %s", label, err)
		}
		return nil
	}
	m.connectors = message.connectors
	if m.connectors == nil {
		m.connectors = []chat.Connector{}
	}
	switch {
	case label != "":
		m.say("%s is %s for this chat, from your next message.", label, onWord(message.on))
	case message.show:
		m.say("%s", m.toolsText())
	}
	return nil
}

// botsOf lists the bots to ask, or changes who is in the chat: add
// <name>, remove <name>.
func (m *model) botsOf(rest string) tea.Cmd {
	verb, name, _ := strings.Cut(rest, " ")
	name = strings.TrimPrefix(strings.TrimSpace(name), botSign)
	switch {
	case rest == "":
		return m.loadBots(true)
	case (verb != "add" && verb != "remove") || name == "":
		m.fail("/bots, /bots add <name> or /bots remove <name>")
		return nil
	case m.bots == nil:
		m.fail("The bots could not be read; try again in a moment.")
		return m.loadBots(false)
	}
	names := botNames(m.bots)
	at, could := meant(name, names)
	switch {
	case at >= 0 && verb == "remove" && !m.bots[at].InChat:
		m.say("%s is not in this chat.", m.bots[at].Name)
	case at >= 0:
		return m.member(m.bots[at], verb == "add")
	case len(could) > 0:
		m.fail("Which bot is %q? %s.", name, candidates(names, could))
	case len(names) == 0:
		m.fail("You have no bots to ask.")
	default:
		m.fail("No bot %q. There is %s.", name, candidates(names, nil))
	}
	return nil
}

func (m *model) onBots(message botsMsg) tea.Cmd {
	if message.chatID != m.options.Chat.ChatID {
		return nil
	}
	name := message.changed.Name
	if err := message.err; err != nil {
		lost := m.lost(err)
		switch {
		case name == "" && !message.show:
			// Read behind the screen: /bots asks again.
		case name == "":
			m.fail("The bots could not be read: %s", err)
		case lost:
			m.fail("Nothing changed for %s: the server cannot be reached.", name)
		case chat.Refusal(err) == "already":
			m.say("%s is already in this chat.", name)
		case chat.Refusal(err) == "read-only":
			m.fail("Only the chat's owner can change who is in it.")
		case message.added:
			m.fail("%s was not added: %s", name, err)
		default:
			m.fail("%s was not removed: %s", name, err)
		}
		return nil
	}
	if name != "" {
		for at := range m.bots {
			if m.bots[at].ID == message.changed.ID {
				m.bots[at].InChat = message.added
			}
		}
		if message.added {
			m.say("%s is in this chat: it can be handed work without asking you again.", name)
		} else {
			m.say("%s is out of this chat. What it answered stays.", name)
		}
		// Those in the chat are listed first: read them in their new order.
		return m.loadBots(false)
	}
	m.bots = message.bots
	if m.bots == nil {
		m.bots = []chat.Bot{}
	}
	// A bot is named where the thread says it was asked.
	m.drawn = map[string]string{}
	if message.show {
		m.say("%s", m.botsText())
	}
	return nil
}

// again resends the person's last message: as it was, or put back in the
// box to correct first.
func (m *model) again(edit bool) tea.Cmd {
	last := m.thread.LastPrompt()
	switch {
	case last == nil:
		m.fail("There is no message of yours to send again.")
	case m.busy():
		m.fail("Wait for the reply to end, or stop it, first.")
	case edit:
		m.editing = last.ID
		m.input.SetValue(last.Text())
		m.input.MoveToEnd()
		m.say("Correct your message and press Enter to resend it; Esc leaves it.")
	default:
		m.sending = true
		return m.send(sending{id: sendid.New(), resend: last.ID})
	}
	return nil
}

// queued shows the queue, or changes it: drop <n>, edit <n>, clear.
func (m *model) queued(rest string) tea.Cmd {
	verb, number, _ := strings.Cut(rest, " ")
	switch verb {
	case "":
		m.overlay = "queue"
		return nil
	case "clear":
		m.queue, m.held = nil, nil
		return m.saveQueue()
	case "drop", "edit":
		at, err := strconv.Atoi(strings.TrimSpace(number))
		if err != nil || at < 1 || at > len(m.queue) {
			m.fail("/queue %s <n>, with n from 1 to %d", verb, len(m.queue))
			return nil
		}
		taken := m.queue[at-1]
		m.queue = append(append([]chat.Queued{}, m.queue[:at-1]...), m.queue[at:]...)
		if verb == "edit" && taken.Input != nil {
			m.input.SetValue(taken.Input.Text)
			m.input.MoveToEnd()
			m.attached = taken.Input.Attachments
		}
		return m.saveQueue()
	}
	m.fail("/queue, /queue drop <n>, /queue edit <n> or /queue clear")
	return nil
}

// Run shows the screen until the person leaves it. lines are the
// machine line's changes of state, shown as they come.
func Run(ctx context.Context, options Options, lines <-chan machine.Line) error {
	ctx, end := context.WithCancel(ctx)
	defer end()
	m := newModel(ctx, options)
	program := tea.NewProgram(m, tea.WithContext(ctx))
	m.out.send = program.Send
	go func() {
		for line := range lines {
			program.Send(lineMsg(line))
		}
	}()
	_, err := program.Run()
	if m.unwatch != nil {
		m.unwatch()
	}
	if err != nil && ctx.Err() == nil {
		return err
	}
	fmt.Fprintln(os.Stdout, "Resume this chat with: renkei resume "+Code(m.options.Chat.ChatID))
	return nil
}
