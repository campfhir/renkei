package tui

import (
	"fmt"
	"path/filepath"
	"strings"
	"time"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"

	"github.com/campfhir/renkei/apps/cli/internal/chat"
	"github.com/campfhir/renkei/apps/cli/internal/thread"
	"github.com/campfhir/renkei/apps/cli/internal/transcript"
)

// The looks, in the terminal's own sixteen colours so they follow its
// theme, light or dark.
var (
	accent  = lipgloss.NewStyle().Foreground(lipgloss.Magenta)
	strong  = lipgloss.NewStyle().Bold(true)
	faint   = lipgloss.NewStyle().Faint(true)
	failing = lipgloss.NewStyle().Foreground(lipgloss.Red)
	good    = lipgloss.NewStyle().Foreground(lipgloss.Green)
	boxed   = lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(lipgloss.Magenta).Padding(0, 1)
	asking  = lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).BorderForeground(lipgloss.Yellow).Padding(0, 1)
)

// banner is what opens the screen: nobody should take it for their shell.
const banner = `██████╗ ███████╗███╗   ██╗██╗  ██╗███████╗██╗
██╔══██╗██╔════╝████╗  ██║██║ ██╔╝██╔════╝██║
██████╔╝█████╗  ██╔██╗ ██║█████╔╝ █████╗  ██║
██╔══██╗██╔══╝  ██║╚██╗██║██╔═██╗ ██╔══╝  ██║
██║  ██║███████╗██║ ╚████║██║  ██╗███████╗██║
╚═╝  ╚═╝╚══════╝╚═╝  ╚═══╝╚═╝  ╚═╝╚══════╝╚═╝`

const bannerWidth = 46

func (m *model) opening() string {
	art := accent.Render(banner)
	if m.width < bannerWidth+2 {
		art = accent.Bold(true).Render("R E N K E I")
	}
	lines := []string{
		art,
		"",
		strong.Render("Renkei") + faint.Render(" "+m.options.Version+" · working in ") + m.options.Root,
		faint.Render(m.options.Server+" · this chat: ") + m.chatTitle() + faint.Render(" · renkei resume "+Code(m.options.Chat.ChatID)+" · /rename names it"),
		faint.Render("Enter sends · Shift+Enter for a new line · / for commands · # for files · @ for a bot · Ctrl+D leaves"),
		"",
	}
	return strings.Join(lines, "\n")
}

// wrapped is text folded to the screen's width, each line indented.
func wrapped(text string, width, indent int) string {
	return lipgloss.NewStyle().Width(max(width-indent, 10)).MarginLeft(indent).Render(strings.TrimRight(text, "\n"))
}

const thinkingLines = 4

// tail is the last lines of a text: the model's thinking is shown as it
// goes, not kept on screen.
func tail(text string, lines int) string {
	all := strings.Split(strings.TrimSpace(text), "\n")
	if len(all) > lines {
		all = all[len(all)-lines:]
	}
	return strings.Join(all, "\n")
}

func firstLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return line
}

func (m *model) drawMessage(message thread.Message) string {
	var parts []string
	add := func(part string) {
		if strings.TrimSpace(part) != "" {
			parts = append(parts, part)
		}
	}
	switch message.Kind {
	case "prompt":
		text := accent.Render("› ") + strings.TrimPrefix(wrapped(message.Text(), m.width, 2), "  ")
		for _, attachment := range message.Attachments {
			text += "\n" + faint.Render("  + "+attachment.Filename)
		}
		return "\n" + strong.Render(text) + "\n"
	case "assistant", "tool_results":
		for _, block := range message.Blocks {
			switch block.Type {
			case "text":
				add(wrapped(block.Text, m.width, 2))
			case "thinking":
				// Thinking shows while it is being thought, and gives way to the answer.
				if message.Status == "streaming" {
					add(faint.Italic(true).Render(wrapped(tail(block.Thinking, thinkingLines), m.width, 2)))
				}
			case "tool_use":
				mark := faint.Render("●")
				if m.thread.Calling[block.ID] && !m.thread.Answered(block.ID) {
					mark = accent.Render(m.spin.View())
				}
				line := "  " + mark + " " + m.calling(block)
				if about := transcript.ToolSummary(block.Input); about != "" {
					line += faint.Render("  " + about)
				}
				add(line)
			case "tool_result":
				mark, look := "↳", faint
				if block.IsError {
					mark, look = "✗", failing
				}
				if !block.IsError && m.replied(block.ToolUseID) {
					add(wrapped(reply(block.Content), m.width, 4))
					continue
				}
				add(look.Render(fmt.Sprintf("    %s %s", mark, transcript.OneLine(block.Content))))
			}
		}
		if message.Error != "" {
			add(failing.Render(wrapped(message.Error, m.width, 2)))
		}
	default:
		// The app's own rows: a nudge, a note, a recorded decision.
		add(faint.Render(wrapped(firstLine(message.Text()), m.width, 2)))
	}
	return strings.Join(parts, "\n")
}

// askTool is the model's tool that hands a bot in a chat a task, and
// codeAskTool the one a code space's chat has: there the bot works on the
// folder and its reply is the call's own answer.
const (
	askTool     = "chat_ask_agent"
	codeAskTool = "code_ask_bot"
)

// scriptTool is the model's tool that runs one program of tool calls on
// the server's sandbox: what it calls of this folder's tools comes down
// the line to this machine like any other call.
const scriptTool = "execute_tools"

// calling is how a tool call reads: the tool's name, for a program of
// tool calls what it is doing, or for a task handed to a bot, whom it
// was handed to.
func (m *model) calling(block thread.Block) string {
	if block.Name == scriptTool {
		return "Working through steps"
	}
	if block.Name != askTool && block.Name != codeAskTool {
		return block.Name
	}
	id, _ := block.Input["agent_id"].(string)
	for _, each := range m.bots {
		if each.ID == id {
			return "Asked " + each.Name
		}
	}
	if name, _ := block.Input["name"].(string); strings.TrimSpace(name) != "" {
		return "Asked " + strings.TrimSpace(name)
	}
	return "Asked a bot"
}

// replied says whether an answer is a bot's reply to a task of this
// folder's chat: it is read whole, not cut to a line.
func (m *model) replied(toolUseID string) bool {
	for _, message := range m.thread.Messages {
		for _, block := range message.Blocks {
			if block.Type == "tool_use" && block.ID == toolUseID {
				return block.Name == codeAskTool
			}
		}
	}
	return false
}

// reply is what a bot said, out of its call's answer: the server puts a
// line of counts first and the bot's words under "Report:".
func reply(content string) string {
	if _, said, found := strings.Cut(content, "\nReport:\n"); found {
		return said
	}
	return content
}

// drawThread is the thread as text. A row that will not change again is
// drawn once and kept.
func (m *model) drawThread() string {
	parts := []string{m.opening()}
	for _, message := range m.thread.Messages {
		settled := message.TurnID != m.turn && message.Status != "streaming"
		drawn, kept := m.drawn[message.ID]
		if !settled || !kept {
			drawn = m.drawMessage(message)
			if settled {
				m.drawn[message.ID] = drawn
			}
		}
		if drawn != "" {
			parts = append(parts, drawn)
		}
	}
	return strings.Join(parts, "\n")
}

func (m *model) modelLabel() string {
	for _, each := range m.models {
		if each.ID == m.chat.ModelID || (m.chat.ModelID == "" && each.IsDefault) {
			return each.Label
		}
	}
	return "default model"
}

// working is the line that says a reply is on its way, and what it is
// doing; empty when none is.
func (m *model) working() string {
	if !m.busy() {
		return ""
	}
	doing := "Working"
	switch {
	case m.stopping:
		doing = "Stopping"
	case m.thread.Ask != nil:
		doing = "Waiting for your answer"
	case m.sending:
		doing = "Sending"
	default:
		for id := range m.thread.Calling {
			if !m.thread.Answered(id) {
				doing = "Running a tool"
			}
		}
	}
	elapsed := ""
	if m.turn != "" {
		elapsed = fmt.Sprintf(" %s", time.Since(m.since).Round(time.Second))
	}
	return accent.Render(m.spin.View()+" "+doing+"…") + faint.Render(elapsed+" · Esc stops")
}

const queueShown = 3

func queuedLine(at int, queued chat.Queued) string {
	what := "compact the chat"
	if queued.Input != nil {
		what = transcript.OneLine(queued.Input.Text)
		if count := len(queued.Input.Attachments); count > 0 {
			what += fmt.Sprintf("  (+%d file%s)", count, plural(count))
		}
	}
	return fmt.Sprintf("  %d  %s", at+1, what)
}

func plural(count int) string {
	if count == 1 {
		return ""
	}
	return "s"
}

const suggestionsShown = 8

// waiting is what sits between the thread and the box: the reply in
// progress, the queue, the files attached, the news, Tab's offers.
func (m *model) waiting() []string {
	var lines []string
	if line := m.working(); line != "" {
		lines = append(lines, line)
	}
	if len(m.queue) > 0 {
		lines = append(lines, faint.Render(fmt.Sprintf("Queued behind the reply (%d) · /queue to change", len(m.queue))))
		for at, queued := range m.queue {
			if at == queueShown {
				lines = append(lines, faint.Render(fmt.Sprintf("  … and %d more", len(m.queue)-queueShown)))
				break
			}
			lines = append(lines, faint.Render(queuedLine(at, queued)))
		}
	}
	if len(m.attached) > 0 {
		names := make([]string, 0, len(m.attached))
		for _, attachment := range m.attached {
			names = append(names, attachment.Filename)
		}
		lines = append(lines, good.Render("+ "+strings.Join(names, ", "))+faint.Render(" · /detach drops"))
	}
	if m.newer != "" {
		lines = append(lines, good.Render("renkei "+m.newer+" is available")+faint.Render(" (this is "+m.options.Version+") · /update installs it"))
	}
	if len(m.held) > 0 {
		lines = append(lines, faint.Render(fmt.Sprintf("Waiting for the server (%d) · sent when it is back", len(m.held))))
		for at, held := range m.held {
			if at == queueShown {
				lines = append(lines, faint.Render(fmt.Sprintf("  … and %d more", len(m.held)-queueShown)))
				break
			}
			lines = append(lines, faint.Render(queuedLine(at, held)))
		}
	}
	switch {
	case m.unreachable:
		lines = append(lines, failing.Render("Cannot reach "+m.options.Server+"; trying again. What you send waits here, and the chat is read again when it is back."))
	case m.offLine != "":
		lines = append(lines, failing.Render("Off the line: "+m.offLine+"; trying again. What you send waits in the queue until it is back."))
	}
	if m.notice != "" {
		look := faint
		if m.bad {
			look = failing
		}
		lines = append(lines, look.Render(lipgloss.NewStyle().Width(m.width).Render(m.notice)))
	}
	if listed := suggestions(m.input.Value()); len(listed) > 0 {
		picked := min(m.suggested, len(listed)-1)
		// No more than suggestionsShown rows, moving with the pick.
		first := min(max(picked-suggestionsShown+1, 0), max(len(listed)-suggestionsShown, 0))
		for at, each := range listed {
			if at < first || at >= first+suggestionsShown {
				continue
			}
			name := "/" + each.name
			if each.args != "" {
				name += " " + each.args
			}
			line := fmt.Sprintf("  %-28s %s", name, each.does)
			if at == picked {
				lines = append(lines, strong.Render(lipgloss.NewStyle().MaxWidth(m.width).Render("›"+line[1:])))
				continue
			}
			lines = append(lines, faint.Render(lipgloss.NewStyle().MaxWidth(m.width).Render(line)))
		}
	}
	if len(m.offers) > 0 {
		lines = append(lines, faint.Render(lipgloss.NewStyle().Width(m.width).Render(strings.Join(m.offers, "  "))))
	}
	return lines
}

func (m *model) askBox() string {
	ask := m.thread.Ask
	if ask == nil || m.turn == "" {
		return ""
	}
	choices := "[y] once   [c] for this chat   [a] always   [n] no"
	if ask.Locked {
		choices = "[y] once   [n] no    (your organization asks every time for this tool)"
	}
	return asking.Width(m.width).Render("Renkei wants to run " + strong.Render(ask.Name) + ".\n" + choices)
}

// chatTitle is what the chat is called: its title, or "New chat" until
// it has one (the server names it after the first reply, or /rename).
func (m *model) chatTitle() string {
	if title := strings.TrimSpace(m.chat.Title); title != "" {
		return title
	}
	return "New chat"
}

// bar is the last line: which chat this is, and what the next message
// will be sent with.
func (m *model) bar() string {
	parts := []string{m.chatTitle(), m.modelLabel(), "thinking " + onWord(m.chat.Thinking)}
	if m.chat.Auto {
		parts = append(parts, "auto mode")
	}
	if tokens := m.chat.ContextTokens; tokens != nil {
		parts = append(parts, fmt.Sprintf("%dk tokens", (*tokens+500)/1000))
	}
	parts = append(parts, filepath.Base(m.options.Root), "/help")
	line := strings.Join(parts, " · ")
	if m.editing != "" {
		line = "correcting your last message · " + line
	}
	return faint.Render(lipgloss.NewStyle().MaxWidth(m.width).Render(line))
}

func (m *model) footer() string {
	parts := m.waiting()
	if box := m.askBox(); box != "" {
		parts = append(parts, box)
	}
	parts = append(parts, boxed.Width(m.width).Render(m.input.View()), m.bar())
	return strings.Join(parts, "\n")
}

func (m *model) helpText() string {
	lines := []string{strong.Render("Commands"), ""}
	for _, each := range commands {
		name := "/" + each.name
		if each.args != "" {
			name += " " + each.args
		}
		line := fmt.Sprintf("  %-34s %s", name, each.does)
		if each.key != "" {
			line += faint.Render("  (" + each.key + ")")
		}
		lines = append(lines, line)
	}
	return strings.Join(append(lines,
		"",
		strong.Render("Keys"),
		"",
		"  Enter sends; Shift+Enter, Alt+Enter or Ctrl+J starts a new line.",
		"  While a reply runs, what you send is queued behind it.",
		"  Up and Down bring back what you sent before, as a shell's do.",
		"  Typing / lists the commands: Up and Down pick one, Tab or Enter takes it.",
		"  Tab completes a #file of this folder, and an @bot at a message's start.",
		"  A message that starts with @ and a bot's name is for that bot.",
		"  PgUp and PgDn (on a Mac, Shift+Fn+Up and Shift+Fn+Down), or Shift+Up",
		"  and Shift+Down, scroll the thread; Shift+Home and Shift+End go to its",
		"  top and bottom.",
		"  Drag an image into the terminal, or /paste one, to attach it.",
		"",
		faint.Render("Esc closes this."),
	), "\n")
}

func (m *model) modelsText() string {
	lines := []string{strong.Render("Models"), ""}
	for at, each := range m.models {
		mark := "  "
		if at == m.pick {
			mark = accent.Render("› ")
		}
		line := each.Label
		if each.ID == m.chat.ModelID || (m.chat.ModelID == "" && each.IsDefault) {
			line += good.Render("  in use")
		}
		if each.IsDefault {
			line += faint.Render("  default")
		}
		if each.LimitReached != "" {
			line = faint.Render(each.Label + "  " + each.LimitReached)
		}
		lines = append(lines, mark+line)
	}
	return strings.Join(append(lines, "", faint.Render("Up and Down choose · Enter uses it · Esc closes")), "\n")
}

// toolsText is the chat's connectors, a line each: what /tools says.
func (m *model) toolsText() string {
	if len(m.connectors) == 0 {
		return "You have no connectors for this chat to use."
	}
	lines := []string{"The connectors this chat may use · /tools on <name> · /tools off <name>"}
	for _, each := range m.connectors {
		mark, state := "●", "on"
		switch {
		case each.Locked:
			state = "this space keeps it on"
		case !each.On:
			mark, state = "○", "off"
		}
		lines = append(lines, fmt.Sprintf("  %s %s · %d tool%s · %s", mark, each.Label, each.Tools, plural(each.Tools), state))
	}
	return strings.Join(lines, "\n")
}

// botsText is the bots to ask, a line each: what /bots says.
func (m *model) botsText() string {
	if len(m.bots) == 0 {
		return "You have no bots to ask."
	}
	lines := []string{"Bots · @name at the start of a message asks one · /bots add <name> · /bots remove <name>"}
	for _, each := range m.bots {
		mark, line := "○", each.Name
		if each.OwnerName != "" {
			line = each.OwnerName + "'s " + line
		}
		switch {
		case each.InChat:
			mark, line = "●", line+" · in this chat"
		case each.OnTeam:
			line += " · on the team"
		}
		if about := transcript.OneLine(each.Description); about != "" {
			line += " · " + about
		}
		lines = append(lines, "  "+mark+" "+line)
	}
	return strings.Join(lines, "\n")
}

func (m *model) queueText() string {
	lines := []string{strong.Render("Queued behind the reply"), ""}
	if len(m.queue) == 0 {
		lines = append(lines, faint.Render("  Nothing is queued. What you send while a reply runs waits here."))
	}
	for at, queued := range m.queue {
		lines = append(lines, queuedLine(at, queued))
	}
	return strings.Join(append(lines, "",
		faint.Render("/queue drop <n> · /queue edit <n> · /queue clear · Esc closes")), "\n")
}

// layout sizes the box and the thread to the screen, and fills the
// thread's window with what it shows now.
func (m *model) layout() {
	m.input.SetWidth(max(m.width-4, 10))
	m.scroll.SetWidth(m.width)
	m.scroll.SetHeight(max(m.height-lipgloss.Height(m.footer()), 3))
	switch m.overlay {
	case "help":
		m.scroll.SetContent(m.helpText())
	case "models":
		m.scroll.SetContent(m.modelsText())
	case "queue":
		m.scroll.SetContent(m.queueText())
	default:
		m.scroll.SetContent(m.drawThread())
	}
}

func (m *model) View() tea.View {
	view := tea.NewView(m.scroll.View() + "\n" + m.footer())
	view.AltScreen = true
	view.WindowTitle = "Renkei · " + m.chatTitle() + " · " + filepath.Base(m.options.Root)
	return view
}
