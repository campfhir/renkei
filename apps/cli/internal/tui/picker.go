package tui

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
)

// Prior is one of the person's earlier chats in the folder's space, as
// the server lists them to resume: newest first.
type Prior struct {
	ChatID    string
	Code      string
	Title     string
	UpdatedAt time.Time
}

// ErrLeft is the person leaving the list without picking: nothing is
// started.
var ErrLeft = errors.New("nothing was started")

// newChatRow is what the list's first row says: a chat of its own.
const newChatRow = "Start a new chat"

// titleShown is how much of a title a row shows.
const titleShown = 48

// Ago is how long before now a moment was, as a person says it.
func Ago(now, then time.Time) string {
	since := now.Sub(then)
	switch {
	case since < time.Minute:
		return "just now"
	case since < time.Hour:
		return count(int(since/time.Minute), "minute") + " ago"
	case since < 24*time.Hour:
		return count(int(since/time.Hour), "hour") + " ago"
	case since < 48*time.Hour:
		return "yesterday"
	case since < 30*24*time.Hour:
		return count(int(since/(24*time.Hour)), "day") + " ago"
	case then.Year() == now.Year():
		return then.Format("Jan 2")
	}
	return then.Format("Jan 2, 2006")
}

func count(n int, what string) string {
	return fmt.Sprintf("%d %s%s", n, what, plural(n))
}

// PriorLine is a chat as the list shows it: its title (or "New chat"
// while it has none), how long ago it was last touched, and its resume
// code.
func PriorLine(prior Prior, now time.Time) string {
	title := strings.TrimSpace(prior.Title)
	if title == "" {
		title = "New chat"
	}
	if runes := []rune(title); len(runes) > titleShown {
		title = string(runes[:titleShown-1]) + "…"
	}
	return fmt.Sprintf("%-*s  %-14s  %s", titleShown, title, Ago(now, prior.UpdatedAt), prior.Code)
}

// Choose reads what was typed at the plain list's question: Enter, 0 or
// "new" is a new chat (-1); a row's number or the start of a resume code
// is that chat. ok is false for anything else.
func Choose(typed string, priors []Prior) (picked int, ok bool) {
	typed = strings.ToLower(strings.TrimSpace(typed))
	switch typed {
	case "", "0", "n", "new":
		return -1, true
	}
	if number, err := strconv.Atoi(typed); err == nil {
		if number >= 1 && number <= len(priors) {
			return number - 1, true
		}
		return 0, false
	}
	found := -1
	for at, prior := range priors {
		if strings.HasPrefix(prior.Code, typed) {
			if found >= 0 {
				return 0, false
			}
			found = at
		}
	}
	return found, found >= 0
}

// picker is the full screen's list, drawn in the terminal's own lines
// before the chat takes the screen: a new chat first, then the earlier
// ones. pick is the row the cursor is on; picked, once the person has
// chosen, -1 for a new chat.
type picker struct {
	priors []Prior
	now    time.Time
	pick   int
	picked int
	done   bool
	left   bool
}

func newPicker(priors []Prior, now time.Time) *picker {
	return &picker{priors: priors, now: now}
}

func (p *picker) Init() tea.Cmd { return nil }

func (p *picker) Update(message tea.Msg) (tea.Model, tea.Cmd) {
	press, isKey := message.(tea.KeyPressMsg)
	if !isKey {
		return p, nil
	}
	rows := len(p.priors) + 1
	switch name := press.String(); name {
	case "up", "k":
		p.pick = (p.pick - 1 + rows) % rows
	case "down", "j":
		p.pick = (p.pick + 1) % rows
	case "home":
		p.pick = 0
	case "end":
		p.pick = rows - 1
	case "enter":
		p.done, p.picked = true, p.pick-1
		return p, tea.Quit
	case "n":
		p.done, p.picked = true, -1
		return p, tea.Quit
	case "esc", "q", "ctrl+c", "ctrl+d":
		p.done, p.left = true, true
		return p, tea.Quit
	default:
		// A row's number opens it at once.
		if number, err := strconv.Atoi(name); err == nil && number >= 1 && number <= len(p.priors) {
			p.done, p.picked = true, number-1
			return p, tea.Quit
		}
	}
	return p, nil
}

func (p *picker) View() tea.View {
	if p.done {
		return tea.NewView("")
	}
	lines := []string{strong.Render("Your chats in this folder"), ""}
	row := func(at int, text string) {
		mark := "  "
		if at == p.pick {
			mark = accent.Render("› ")
			text = strong.Render(text)
		}
		lines = append(lines, mark+text)
	}
	row(0, "  "+newChatRow)
	for at, prior := range p.priors {
		number := " "
		if at < 9 {
			number = strconv.Itoa(at + 1)
		}
		row(at+1, faint.Render(number)+" "+PriorLine(prior, p.now))
	}
	lines = append(lines, "", faint.Render("Up and Down choose · Enter opens · n starts a new chat · Esc leaves"))
	return tea.NewView(lipgloss.JoinVertical(lipgloss.Left, lines...) + "\n")
}

// Pick shows the earlier chats and answers the one picked: its id, or ""
// for a new chat. Leaving without picking is ErrLeft.
func Pick(ctx context.Context, priors []Prior, now time.Time) (string, error) {
	p := newPicker(priors, now)
	if _, err := tea.NewProgram(p, tea.WithContext(ctx)).Run(); err != nil && ctx.Err() == nil {
		return "", err
	}
	switch {
	case !p.done || p.left:
		return "", ErrLeft
	case p.picked < 0:
		return "", nil
	}
	return p.priors[p.picked].ChatID, nil
}
