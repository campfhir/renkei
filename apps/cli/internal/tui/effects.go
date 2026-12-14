package tui

import (
	"context"
	"errors"
	"os"
	"time"

	tea "charm.land/bubbletea/v2"

	"github.com/campfhir/renkei/apps/cli/internal/chat"
	"github.com/campfhir/renkei/apps/cli/internal/clipboard"
	"github.com/campfhir/renkei/apps/cli/internal/machine"
	"github.com/campfhir/renkei/apps/cli/internal/thread"
)

// What comes back to Update from the work that runs beside the screen.
type (
	// loadedMsg is the chat as the server has it. following is the turn
	// about to be read from its start, whose model rows are left out.
	loadedMsg struct {
		chatID    string
		chat      chat.Chat
		messages  []thread.Message
		following string
		err       error
	}
	modelsMsg struct {
		models []chat.Model
		err    error
	}
	// toolsMsg is the chat's connectors as the server lists them. show:
	// the person asked to see them. switched names the one just switched,
	// to on; with err, the one that was not.
	toolsMsg struct {
		chatID     string
		connectors []chat.Connector
		show       bool
		switched   string
		on         bool
		err        error
	}
	// botsMsg is the bots to ask, likewise; or changed, the one just put
	// in the chat (added) or taken out of it, and with err, the one that
	// was not.
	botsMsg struct {
		chatID  string
		bots    []chat.Bot
		show    bool
		changed chat.Bot
		added   bool
		err     error
	}
	watchedMsg struct {
		chatID string
		chat.Watched
	}
	// eventMsg is one event of the stream of the turn being followed.
	eventMsg struct {
		turnID string
		event  thread.Event
	}
	// sentMsg is a send's answer: the turn it started, or why none did.
	// saved: what came off the queue was taken off the server's copy
	// before the send, so the server no longer holds it.
	sentMsg struct {
		was    sending
		turnID string
		saved  bool
		err    error
	}
	// savedMsg is how saving the queue went, with the queue that was sent.
	savedMsg struct {
		queue []chat.Queued
		err   error
	}
	attachedMsg struct {
		file       string
		attachment thread.Attachment
		err        error
	}
	// doneMsg is a change that either worked or is said not to have.
	doneMsg struct {
		what string
		err  error
	}
	// chatMsg is another chat to show: a new one, or one resumed.
	chatMsg struct {
		chatID string
		what   string
		err    error
	}
	lineMsg machine.Line
	// latestMsg is the version the server hands out; updatedMsg how
	// /update went: the version now on disk, or why it is not.
	latestMsg  string
	updatedMsg struct {
		version string
		err     error
	}
)

// sending is one thing to start a turn with: a message, the resending of
// a prompt (with new words when text is set), or a compaction pass.
type sending struct {
	// id is what the server knows this send by, the same on every try.
	id          string
	text        string
	attachments []thread.Attachment
	// bot is the bot a message is addressed to. It is read from the
	// message's words as it leaves (send): the queue has no place for it,
	// so what waited there is read again, whoever queued it.
	bot     string
	resend  string
	compact bool
	// drained: it came off the queue, which is first written as queue.
	drained bool
	queue   []chat.Queued
}

// outbox is how work that outlives one command (a stream being read)
// reports back: the program's own Send, set once it exists.
type outbox struct {
	send func(tea.Msg)
}

func (m *model) load(following string) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		read, messages, err := client.Load(ctx)
		return loadedMsg{chatID: client.ChatID, chat: read, messages: messages, following: following, err: err}
	}
}

func (m *model) loadModels() tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		models, err := client.Models(ctx)
		return modelsMsg{models: models, err: err}
	}
}

// loadTools reads the chat's connectors; show, to list them when they come.
func (m *model) loadTools(show bool) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		connectors, err := client.Tools(ctx)
		return toolsMsg{chatID: client.ChatID, connectors: connectors, show: show, err: err}
	}
}

// setTool switches a connector on or off for the chat.
func (m *model) setTool(connector chat.Connector, on bool) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		connectors, err := client.SetTool(ctx, connector.Key, on)
		return toolsMsg{chatID: client.ChatID, connectors: connectors, switched: connector.Label, on: on, err: err}
	}
}

// loadBots reads the bots to ask from the chat; show, to list them when
// they come.
func (m *model) loadBots(show bool) tea.Cmd {
	client, ctx, space := m.options.Chat, m.ctx, m.chat.SpaceID
	return func() tea.Msg {
		bots, err := client.Bots(ctx, space)
		return botsMsg{chatID: client.ChatID, bots: bots, show: show, err: err}
	}
}

// member puts a bot in the chat (add) or takes it out.
func (m *model) member(bot chat.Bot, add bool) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		change := client.RemoveBot
		if add {
			change = client.AddBot
		}
		return botsMsg{chatID: client.ChatID, changed: bot, added: add, err: change(ctx, bot.ID)}
	}
}

// watch holds the chat's watch open, in place of the one before it.
func (m *model) watch() tea.Cmd {
	if m.unwatch != nil {
		m.unwatch()
	}
	ctx, unwatch := context.WithCancel(m.ctx)
	m.unwatch = unwatch
	client, out := m.options.Chat, m.out
	return func() tea.Msg {
		_ = client.Watch(ctx, func(watched chat.Watched) {
			out.send(watchedMsg{chatID: client.ChatID, Watched: watched})
		})
		return nil
	}
}

// follow reads a turn to its end: first the chat as it stands — the
// prompt that started the turn may have been typed elsewhere — then the
// turn's stream from its start.
func (m *model) follow(turnID string) tea.Cmd {
	m.turn, m.since, m.stopping = turnID, time.Now(), false
	client, ctx, out := m.options.Chat, m.ctx, m.out
	return func() tea.Msg {
		read, messages, err := client.Load(ctx)
		out.send(loadedMsg{chatID: client.ChatID, chat: read, messages: messages, following: turnID, err: err})
		err = client.Follow(ctx, turnID, func(event thread.Event) {
			out.send(eventMsg{turnID: turnID, event: event})
		})
		if err != nil && ctx.Err() == nil {
			return eventMsg{turnID: turnID, event: thread.Event{Type: "turn_end", Status: "interrupted", Error: err.Error()}}
		}
		return nil
	}
}

func (m *model) send(what sending) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	if bot := addressed(what.text, m.bots); bot != nil && !what.compact && what.resend == "" {
		what.bot = bot.ID
	}
	return func() tea.Msg {
		saved := false
		if what.drained {
			// Off the queue before it is sent, so nobody sends it twice.
			if err := client.SaveQueue(ctx, what.queue); err != nil {
				return sentMsg{was: what, err: err}
			}
			saved = true
		}
		var turnID string
		var err error
		switch {
		case what.compact:
			turnID, err = client.Compact(ctx, what.id)
		case what.resend != "":
			turnID, err = client.Resend(ctx, what.id, what.resend, what.text)
		default:
			turnID, err = client.Send(ctx, what.id, what.text, what.bot, what.attachments)
		}
		if err == nil && turnID == "" {
			err = errors.New("the server started no reply")
		}
		return sentMsg{was: what, turnID: turnID, saved: saved, err: err}
	}
}

func (m *model) saveQueue() tea.Cmd {
	client, ctx, queue := m.options.Chat, m.ctx, append([]chat.Queued{}, m.queue...)
	return func() tea.Msg {
		return savedMsg{queue: queue, err: client.SaveQueue(ctx, queue)}
	}
}

func (m *model) set(setting string, value any, failed string) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		return doneMsg{what: failed, err: client.Set(ctx, setting, value)}
	}
}

func (m *model) stop() tea.Cmd {
	if m.stopping {
		return nil
	}
	m.stopping = true
	client, ctx, turnID := m.options.Chat, m.ctx, m.turn
	return func() tea.Msg {
		return doneMsg{what: "The reply was not stopped", err: client.Stop(ctx, turnID)}
	}
}

func (m *model) decide(toolUseID, decision string) tea.Cmd {
	client, ctx, turnID := m.options.Chat, m.ctx, m.turn
	return func() tea.Msg {
		return doneMsg{what: "Your answer did not reach the server", err: client.Decide(ctx, turnID, toolUseID, decision)}
	}
}

func (m *model) attach(file string) tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	m.say("Attaching %s…", file)
	return func() tea.Msg {
		attachment, err := client.Attach(ctx, file)
		return attachedMsg{file: file, attachment: attachment, err: err}
	}
}

// pasteImage attaches the image on the clipboard, by way of a file that
// is removed once it is sent.
func (m *model) pasteImage() tea.Cmd {
	client, ctx := m.options.Chat, m.ctx
	return func() tea.Msg {
		dir, err := os.MkdirTemp("", "renkei-paste-")
		if err != nil {
			return attachedMsg{file: "the clipboard's image", err: err}
		}
		defer os.RemoveAll(dir)
		file, err := clipboard.Image(dir)
		if err != nil {
			return attachedMsg{file: "the clipboard's image", err: err}
		}
		attachment, err := client.Attach(ctx, file)
		return attachedMsg{file: file, attachment: attachment, err: err}
	}
}

// another opens a new chat in the folder (code empty), or the one with
// that resume code.
func (m *model) another(code, what string) tea.Cmd {
	options, ctx := m.options, m.ctx
	return func() tea.Msg {
		var chatID string
		var err error
		if code == "" {
			chatID, err = options.NewChat(ctx)
		} else {
			chatID, err = options.Resume(ctx, code)
		}
		return chatMsg{chatID: chatID, what: what, err: err}
	}
}

// latest asks which version the server hands out, when it can be asked.
func (m *model) latest() tea.Cmd {
	options, ctx := m.options, m.ctx
	if options.Latest == nil {
		return nil
	}
	return func() tea.Msg { return latestMsg(options.Latest(ctx)) }
}

// update replaces the command on disk with the server's build.
func (m *model) update() tea.Cmd {
	options, ctx := m.options, m.ctx
	if options.Update == nil {
		m.fail("This renkei cannot update itself.")
		return nil
	}
	m.say("Updating renkei…")
	return func() tea.Msg {
		version, err := options.Update(ctx)
		return updatedMsg{version: version, err: err}
	}
}
