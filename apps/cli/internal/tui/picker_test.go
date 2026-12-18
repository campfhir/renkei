package tui

import (
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
)

// The list of the folder's earlier chats that plain renkei offers before
// a new one: what a row says, what a typed answer picks, and what the
// keys do on the full screen.

var listedAt = time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)

var priors = []Prior{
	{ChatID: "aaaa1111-0000", Code: "aaaa1111", Title: "Fix the login page", UpdatedAt: listedAt.Add(-2 * time.Hour)},
	{ChatID: "bbbb2222-0000", Code: "bbbb2222", Title: "", UpdatedAt: listedAt.Add(-30 * time.Hour)},
	{ChatID: "bbbb3333-0000", Code: "bbbb3333", Title: "Upgrade the build", UpdatedAt: listedAt.AddDate(0, -2, 0)},
}

func TestHowLongAgoReadsAsAPersonSaysIt(t *testing.T) {
	for since, want := range map[time.Duration]string{
		10 * time.Second:     "just now",
		time.Minute:          "1 minute ago",
		5 * time.Minute:      "5 minutes ago",
		2 * time.Hour:        "2 hours ago",
		30 * time.Hour:       "yesterday",
		4 * 24 * time.Hour:   "4 days ago",
		60 * 24 * time.Hour:  "Oct 19",
		400 * 24 * time.Hour: "Nov 13, 2025",
	} {
		if got := Ago(listedAt, listedAt.Add(-since)); got != want {
			t.Errorf("%s before: got %q, want %q", since, got, want)
		}
	}
}

func TestARowSaysTheTitleWhenItWasAndTheResumeCode(t *testing.T) {
	line := PriorLine(priors[0], listedAt)
	for _, want := range []string{"Fix the login page", "2 hours ago", "aaaa1111"} {
		if !strings.Contains(line, want) {
			t.Errorf("%q lacks %q", line, want)
		}
	}
	if line := PriorLine(priors[1], listedAt); !strings.HasPrefix(line, "New chat ") {
		t.Errorf("an untitled chat reads %q", line)
	}
	long := PriorLine(Prior{Code: "cccc", Title: strings.Repeat("word ", 30)}, listedAt)
	if !strings.Contains(long, "…") || len([]rune(long)) > titleShown+40 {
		t.Errorf("a long title is not cut: %q", long)
	}
}

func TestATypedAnswerPicksANewChatARowOrAResumeCode(t *testing.T) {
	for typed, want := range map[string]int{
		"":         -1,
		"0":        -1,
		" new ":    -1,
		"1":        0,
		"3":        2,
		"aaaa":     0,
		"BBBB3333": 2,
	} {
		if got, ok := Choose(typed, priors); !ok || got != want {
			t.Errorf("%q: got %d %v, want %d", typed, got, ok, want)
		}
	}
	for _, typed := range []string{"4", "-1", "bbbb", "zzzz", "yes"} {
		if _, ok := Choose(typed, priors); ok {
			t.Errorf("%q was taken for an answer", typed)
		}
	}
}

func pickerKey(name string) tea.KeyPressMsg {
	switch name {
	case "enter":
		return tea.KeyPressMsg{Code: tea.KeyEnter}
	case "esc":
		return tea.KeyPressMsg{Code: tea.KeyEscape}
	case "down":
		return tea.KeyPressMsg{Code: tea.KeyDown}
	case "up":
		return tea.KeyPressMsg{Code: tea.KeyUp}
	}
	return tea.KeyPressMsg{Code: []rune(name)[0], Text: name}
}

func picked(keys ...string) *picker {
	p := newPicker(priors, listedAt)
	for _, name := range keys {
		p.Update(pickerKey(name))
	}
	return p
}

func TestTheFullScreenListOpensOnANewChatAndTheKeysPickARow(t *testing.T) {
	if p := picked("enter"); !p.done || p.picked != -1 {
		t.Fatalf("Enter on the first row: %+v", p)
	}
	if p := picked("down", "down", "enter"); p.picked != 1 {
		t.Fatalf("two rows down: %+v", p)
	}
	// Up from the first row is the last.
	if p := picked("up", "enter"); p.picked != 2 {
		t.Fatalf("up from the top: %+v", p)
	}
	if p := picked("3"); !p.done || p.picked != 2 {
		t.Fatalf("a row's number: %+v", p)
	}
	if p := picked("down", "n"); p.picked != -1 {
		t.Fatalf("n: %+v", p)
	}
	if p := picked("esc"); !p.done || !p.left {
		t.Fatalf("Esc: %+v", p)
	}
}

func TestTheFullScreenListShowsEveryRowAndTheCursor(t *testing.T) {
	p := picked("down")
	drawn := p.View().Content
	for _, want := range []string{"Your chats in this folder", "Start a new chat", "Fix the login page", "bbbb3333", "Esc leaves"} {
		if !strings.Contains(drawn, want) {
			t.Errorf("the list lacks %q:\n%s", want, drawn)
		}
	}
	if !strings.Contains(drawn, "› ") {
		t.Errorf("no cursor:\n%s", drawn)
	}
	if picked("enter").View().Content != "" {
		t.Error("the list stays on screen once a chat is picked")
	}
}
