package tui

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	tea "charm.land/bubbletea/v2"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/chat"
	"github.com/campfhir/renkei/apps/cli/internal/thread"
)

// The screen's rules, without a terminal or a server: messages in, the
// state after. What a command would go and do is not run; the answer it
// would bring back is given as the next message.

const chatID = "11111111-2222-3333-4444-555555555555"

func opened(t *testing.T) *model {
	t.Helper()
	m := newModel(context.Background(), Options{
		Chat: chat.Client{API: api.New("http://renkei.test", "session"), ChatID: chatID},
		Root: t.TempDir(), Server: "http://renkei.test", Version: "test",
	})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}})
	m.Update(modelsMsg{models: []chat.Model{
		{ID: "m-1", Label: "Sonnet", Model: "sonnet-5", IsDefault: true},
		{ID: "m-2", Label: "Opus", Model: "opus-5"},
		{ID: "m-3", Label: "Haiku", Model: "haiku-5", LimitReached: "Weekly limit reached"},
	}})
	return m
}

func press(m *model, keys ...string) {
	for _, name := range keys {
		var key tea.KeyPressMsg
		switch name {
		case "enter":
			key = tea.KeyPressMsg{Code: tea.KeyEnter}
		case "esc":
			key = tea.KeyPressMsg{Code: tea.KeyEscape}
		case "tab":
			key = tea.KeyPressMsg{Code: tea.KeyTab}
		case "down":
			key = tea.KeyPressMsg{Code: tea.KeyDown}
		case "up":
			key = tea.KeyPressMsg{Code: tea.KeyUp}
		case "pgup":
			key = tea.KeyPressMsg{Code: tea.KeyPgUp}
		case "shift+pgup":
			key = tea.KeyPressMsg{Code: tea.KeyPgUp, Mod: tea.ModShift}
		case "shift+pgdown":
			key = tea.KeyPressMsg{Code: tea.KeyPgDown, Mod: tea.ModShift}
		case "shift+home":
			key = tea.KeyPressMsg{Code: tea.KeyHome, Mod: tea.ModShift}
		case "ctrl+c":
			key = tea.KeyPressMsg{Code: 'c', Mod: tea.ModCtrl}
		default:
			key = tea.KeyPressMsg{Code: []rune(name)[0], Text: name}
		}
		m.Update(key)
	}
}

func write(m *model, text string) {
	m.input.SetValue(text)
}

func event(t *testing.T, line string) thread.Event {
	t.Helper()
	var parsed thread.Event
	if err := json.Unmarshal([]byte(line), &parsed); err != nil {
		t.Fatal(err)
	}
	return parsed
}

func screen(m *model) string {
	return m.View().Content
}

func TestItOpensOnABannerThatIsNotAShellPrompt(t *testing.T) {
	m := opened(t)
	drawn := screen(m)
	for _, want := range []string{"██████╗", "working in", "renkei resume 11111111", "Sonnet", "/help"} {
		if !strings.Contains(drawn, want) {
			t.Errorf("the screen lacks %q:\n%s", want, drawn)
		}
	}
}

func TestAMessageSentWhileNothingRunsStartsATurnAndShowsItWorking(t *testing.T) {
	m := opened(t)
	write(m, "run the tests")
	press(m, "enter")
	if !m.sending || m.input.Value() != "" {
		t.Fatalf("sending %v, the box %q", m.sending, m.input.Value())
	}
	if !strings.Contains(screen(m), "Sending…") {
		t.Errorf("no sign of the message leaving:\n%s", screen(m))
	}
	m.Update(sentMsg{turnID: "turn-1"})
	if m.turn != "turn-1" || m.sending {
		t.Fatalf("the turn %q, sending %v", m.turn, m.sending)
	}
	if !strings.Contains(screen(m), "Working…") || !strings.Contains(screen(m), "Esc stops") {
		t.Errorf("no loading line:\n%s", screen(m))
	}
}

func TestAMessageSentWhileAReplyRunsIsQueuedAndGoesOutWhenItEnds(t *testing.T) {
	m := opened(t)
	m.Update(sentMsg{turnID: "turn-1"})
	write(m, "then lint")
	press(m, "enter")
	if len(m.queue) != 1 || m.queue[0].Input.Text != "then lint" || m.sending {
		t.Fatalf("the queue: %+v", m.queue)
	}
	if !strings.Contains(screen(m), "Queued behind the reply (1)") || !strings.Contains(screen(m), "then lint") {
		t.Errorf("the queue is not shown:\n%s", screen(m))
	}
	// The reply ends: the queued message is the next thing sent.
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	m.Update(eventMsg{turnID: "turn-1", event: event(t, `{"type":"turn_end","status":"completed"}`)})
	if m.turn != "" || !m.sending || len(m.queue) != 0 {
		t.Fatalf("after the end: turn %q, sending %v, queue %+v", m.turn, m.sending, m.queue)
	}
}

func TestATurnStartedElsewhereIsFollowedAndItsPromptShown(t *testing.T) {
	m := opened(t)
	turn := "turn-from-the-page"
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Turn: &turn}})
	if m.turn != turn {
		t.Fatalf("the turn followed: %q", m.turn)
	}
	// The chat as it stands brings the prompt typed on the page; the
	// stream brings the reply.
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: turn, messages: []thread.Message{
		{ID: "p", TurnID: turn, Seq: 1, Kind: "prompt", Blocks: []thread.Block{{Type: "text", Text: "sent from the page"}}},
	}})
	for _, line := range []string{
		`{"type":"message_start","messageId":"a","turnId":"turn-from-the-page","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"text","text":""}}`,
		`{"type":"text_delta","messageId":"a","index":0,"text":"answered in the terminal"}`,
	} {
		m.Update(eventMsg{turnID: turn, event: event(t, line)})
	}
	drawn := screen(m)
	if !strings.Contains(drawn, "sent from the page") || !strings.Contains(drawn, "answered in the terminal") {
		t.Errorf("the turn from elsewhere is not on screen:\n%s", drawn)
	}
	// The watch saying so again, or another turn's events, change nothing.
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Turn: &turn}})
	m.Update(eventMsg{turnID: "another", event: event(t, `{"type":"turn_end","status":"failed"}`)})
	if m.turn != turn {
		t.Fatalf("the turn followed: %q", m.turn)
	}
}

func TestAThreadThatGrewUnseenIsReadAgainOnlyWhenNothingRuns(t *testing.T) {
	m := opened(t)
	if _, command := m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Thread: true}}); command == nil {
		t.Error("a quiet screen should read the chat again")
	}
	m.Update(sentMsg{turnID: "turn-1"})
	if _, command := m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Thread: true}}); command != nil {
		t.Error("a reply being followed is read at its end, not in the middle")
	}
}

func TestTheQueueTheServerHoldsIsTheOneShown(t *testing.T) {
	m := opened(t)
	queue := []chat.Queued{{ID: 7, Kind: "message", Input: &chat.QueuedInput{Text: "queued on the page"}}, {ID: 8, Kind: "compact"}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	drawn := screen(m)
	if !strings.Contains(drawn, "queued on the page") || !strings.Contains(drawn, "compact the chat") {
		t.Errorf("the queue:\n%s", drawn)
	}
	write(m, "/queue drop 1")
	press(m, "enter")
	if len(m.queue) != 1 || m.queue[0].Kind != "compact" {
		t.Fatalf("after the drop: %+v", m.queue)
	}
	write(m, "/queue drop 9")
	press(m, "enter")
	if !m.bad || len(m.queue) != 1 {
		t.Fatalf("a number that is not in the queue: %q %+v", m.notice, m.queue)
	}
}

func TestAMessageRefusedBecauseAReplyBeganElsewhereIsQueuedNotLost(t *testing.T) {
	m := opened(t)
	write(m, "one more thing")
	press(m, "enter")
	m.Update(sentMsg{
		was: sending{text: "one more thing"},
		err: &api.Refused{Status: 409, Code: "turn-running", Why: "A reply is already in progress."},
	})
	if len(m.queue) != 1 || m.queue[0].Input.Text != "one more thing" {
		t.Fatalf("the queue: %+v", m.queue)
	}
	// Any other refusal puts the words back in the box and says why.
	m = opened(t)
	write(m, "too much")
	press(m, "enter")
	m.Update(sentMsg{was: sending{text: "too much"}, err: &api.Refused{Status: 413, Why: "The message is too long."}})
	if m.input.Value() != "too much" || !m.bad || !strings.Contains(m.notice, "too long") {
		t.Fatalf("the box %q, the notice %q", m.input.Value(), m.notice)
	}
}

func TestAToolsAskIsAnsweredByAKeyAndALockedToolCannotBeRemembered(t *testing.T) {
	m := opened(t)
	m.Update(sentMsg{turnID: "turn-1"})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	ask := `{"type":"tool_permission_request","turnId":"turn-1","permission":{"toolUseId":"call-1","name":"code_run","locked":true}}`
	m.Update(eventMsg{turnID: "turn-1", event: event(t, ask)})
	drawn := screen(m)
	if !strings.Contains(drawn, "Renkei wants to run") || !strings.Contains(drawn, "code_run") || strings.Contains(drawn, "[a] always") {
		t.Errorf("the ask:\n%s", drawn)
	}
	press(m, "a")
	if m.thread.Ask == nil {
		t.Fatal("a locked tool was remembered")
	}
	press(m, "y")
	if m.thread.Ask != nil {
		t.Fatal("y did not answer the ask")
	}
	if decisionOf("c", false) != "chat" || decisionOf("a", false) != "always" || decisionOf("n", true) != "deny" || decisionOf("x", false) != "" {
		t.Error("the keys of an ask")
	}
}

func TestEscStopsTheReplyAndCtrlCLeavesOnlyWhenNothingRuns(t *testing.T) {
	m := opened(t)
	m.Update(sentMsg{turnID: "turn-1"})
	press(m, "esc")
	if !m.stopping || !strings.Contains(screen(m), "Stopping…") {
		t.Fatalf("stopping %v:\n%s", m.stopping, screen(m))
	}
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	m.Update(eventMsg{turnID: "turn-1", event: event(t, `{"type":"turn_end","status":"canceled"}`)})
	if m.turn != "" || m.notice != "Stopped." {
		t.Fatalf("after the stop: turn %q, notice %q", m.turn, m.notice)
	}
	write(m, "half a thought")
	press(m, "ctrl+c")
	if m.input.Value() != "" {
		t.Fatal("ctrl+c should clear the box first")
	}
}

func TestTheModelIsPickedFromAListOrByName(t *testing.T) {
	m := opened(t)
	write(m, "/model")
	press(m, "enter")
	drawn := screen(m)
	if m.overlay != "models" || !strings.Contains(drawn, "Opus") || !strings.Contains(drawn, "Weekly limit reached") {
		t.Fatalf("the list:\n%s", drawn)
	}
	press(m, "down", "enter")
	if m.chat.ModelID != "m-2" || m.overlay != "" {
		t.Fatalf("picked %q, overlay %q", m.chat.ModelID, m.overlay)
	}
	// A model whose limit is reached is not switched to.
	write(m, "/model haiku")
	press(m, "enter")
	if m.chat.ModelID != "m-2" || !m.bad {
		t.Fatalf("picked %q, notice %q", m.chat.ModelID, m.notice)
	}
	write(m, "/model sonnet")
	press(m, "enter")
	if m.chat.ModelID != "m-1" {
		t.Fatalf("by name: %q", m.chat.ModelID)
	}
	write(m, "/models")
	press(m, "enter")
	if m.overlay != "models" {
		t.Fatal("/models lists them too")
	}
}

func TestThinkingAndAutoModeAreSwitches(t *testing.T) {
	m := opened(t)
	write(m, "/thinking")
	press(m, "enter")
	if !m.chat.Thinking || !strings.Contains(screen(m), "thinking on") {
		t.Fatalf("thinking %v:\n%s", m.chat.Thinking, screen(m))
	}
	write(m, "/thinking off")
	press(m, "enter")
	write(m, "/auto on")
	press(m, "enter")
	if m.chat.Thinking || !m.chat.Auto || !strings.Contains(screen(m), "auto mode") {
		t.Fatalf("thinking %v, auto %v", m.chat.Thinking, m.chat.Auto)
	}
}

func TestRetryResendsTheLastMessageAndEditPutsItBackInTheBox(t *testing.T) {
	m := opened(t)
	write(m, "/retry")
	press(m, "enter")
	if !m.bad {
		t.Fatal("there is nothing to retry in an empty chat")
	}
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, messages: []thread.Message{
		{ID: "p", Seq: 1, Kind: "prompt", Blocks: []thread.Block{{Type: "text", Text: "fix the tset"}}},
		{ID: "a", Seq: 2, Kind: "assistant", Status: "complete", Blocks: []thread.Block{{Type: "text", Text: "done"}}},
	}})
	write(m, "/edit")
	press(m, "enter")
	if m.editing != "p" || m.input.Value() != "fix the tset" {
		t.Fatalf("editing %q, the box %q", m.editing, m.input.Value())
	}
	press(m, "esc")
	if m.editing != "" || m.input.Value() != "" {
		t.Fatal("esc should leave the message as it was")
	}
	write(m, "/retry")
	press(m, "enter")
	if !m.sending {
		t.Fatal("retry should resend")
	}
}

func TestAFileAttachedGoesWithTheNextMessage(t *testing.T) {
	m := opened(t)
	m.Update(attachedMsg{file: "/tmp/shot.png", attachment: thread.Attachment{ID: "f-1", Filename: "shot.png"}})
	if !strings.Contains(screen(m), "shot.png") {
		t.Errorf("the attachment is not shown:\n%s", screen(m))
	}
	// A file alone is a message.
	press(m, "enter")
	if !m.sending || len(m.attached) != 0 {
		t.Fatalf("sending %v, attached %+v", m.sending, m.attached)
	}
	m = opened(t)
	m.Update(attachedMsg{file: "/tmp/shot.png", attachment: thread.Attachment{ID: "f-1", Filename: "shot.png"}})
	write(m, "/detach")
	press(m, "enter")
	if len(m.attached) != 0 {
		t.Fatal("/detach should drop it")
	}
}

func TestHelpListsEveryCommandAndAnUnknownOneSaysSo(t *testing.T) {
	m := opened(t)
	// Tall enough for the whole list; a shorter screen scrolls it.
	m.Update(tea.WindowSizeMsg{Width: 120, Height: 40})
	write(m, "/help")
	press(m, "enter")
	drawn := screen(m)
	for _, each := range commands {
		if !strings.Contains(drawn, "/"+each.name) {
			t.Errorf("/help lacks /%s", each.name)
		}
	}
	press(m, "esc")
	write(m, "/nonsense")
	press(m, "enter")
	if !m.bad || !strings.Contains(m.notice, "/nonsense") {
		t.Fatalf("the notice: %q", m.notice)
	}
}

func TestTheMachineOffTheLineIsSaidUntilItIsBack(t *testing.T) {
	m := opened(t)
	m.Update(lineMsg{Why: "connection refused"})
	if !strings.Contains(screen(m), "Off the line: connection refused") {
		t.Errorf("off the line:\n%s", screen(m))
	}
	m.Update(lineMsg{Connected: true})
	if strings.Contains(screen(m), "Off the line") {
		t.Error("back on the line, and still said to be off")
	}
}

// longThread is a chat taller than its 20-line screen, opened at its newest line.
func longThread(t *testing.T) *model {
	t.Helper()
	m := opened(t)
	var messages []thread.Message
	for i := range 40 {
		messages = append(messages, thread.Message{
			ID: fmt.Sprintf("m%d", i), TurnID: fmt.Sprintf("t%d", i), Seq: i, Kind: "prompt",
			Blocks: []thread.Block{{Type: "text", Text: fmt.Sprintf("message %d", i)}},
		})
	}
	m.Update(tea.WindowSizeMsg{Width: 80, Height: 20})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, messages: messages})
	if !m.scroll.AtBottom() {
		t.Fatal("a chat opens on its newest line")
	}
	return m
}

func TestPageUpFromTheNewestLineScrollsTheThreadAndItStaysThere(t *testing.T) {
	m := longThread(t)
	press(m, "pgup")
	if m.scroll.AtBottom() {
		t.Fatal("PgUp left the thread on its newest line")
	}
	// A line arriving while the person reads further up does not pull them down.
	m.Update(lineMsg{Connected: true})
	if m.scroll.AtBottom() {
		t.Fatal("the thread jumped back to its newest line")
	}
}

func TestAMacsShiftPageKeysScrollTheThread(t *testing.T) {
	m := longThread(t)
	press(m, "shift+pgup")
	if m.scroll.AtBottom() {
		t.Fatal("Shift+PgUp (Shift+Fn+Up on a Mac) did not scroll")
	}
	press(m, "shift+pgdown", "shift+pgdown", "shift+pgdown")
	if !m.scroll.AtBottom() {
		t.Fatal("Shift+PgDn did not come back down")
	}
	press(m, "shift+home")
	if !m.scroll.AtTop() {
		t.Fatal("Shift+Home did not go to the top")
	}
}

func TestUpBringsBackEarlierMessagesAndDownTheDraft(t *testing.T) {
	m := longThread(t)
	press(m, "up")
	if got := m.input.Value(); got != "message 39" {
		t.Fatalf("Up in an empty box: %q, not the chat's last message", got)
	}
	press(m, "up")
	if got := m.input.Value(); got != "message 38" {
		t.Fatalf("Up again: %q", got)
	}
	press(m, "down", "down")
	if got := m.input.Value(); got != "" {
		t.Fatalf("Down past the newest gives back the empty box, not %q", got)
	}
	// What was being typed is kept while walking back.
	write(m, "half typed")
	press(m, "up", "down")
	if got := m.input.Value(); got != "half typed" {
		t.Fatalf("the draft came back as %q", got)
	}
	if !m.scroll.AtBottom() {
		t.Fatal("the arrows moved the thread")
	}
}

func TestWhatIsSentHereIsRecalledFirst(t *testing.T) {
	m := longThread(t)
	write(m, "/thinking on")
	press(m, "enter")
	press(m, "up")
	if got := m.input.Value(); got != "/thinking on" {
		t.Fatalf("Up after a command: %q", got)
	}
}

func TestUpMovesWithinAMessageOfSeveralLinesBeforeRecalling(t *testing.T) {
	m := longThread(t)
	write(m, "first line\nsecond line")
	press(m, "up")
	if got := m.input.Value(); got != "first line\nsecond line" || m.input.Line() != 0 {
		t.Fatalf("Up should have moved to the box's first line (line %d, %q)", m.input.Line(), got)
	}
	press(m, "up")
	if got := m.input.Value(); got != "message 39" {
		t.Fatalf("Up on the first line: %q", got)
	}
}

func TestTypingASlashListsTheCommandsToPickFrom(t *testing.T) {
	m := opened(t)
	write(m, "/co")
	if drawn := m.View().Content; !strings.Contains(drawn, "/compact") || strings.Contains(drawn, "/model") {
		t.Fatalf("/co should list /compact alone:\n%s", drawn)
	}
	write(m, "/")
	press(m, "down", "down")
	if picked := m.suggestion(); picked == nil || picked.name != commands[2].name {
		t.Fatalf("Down twice picked %v", picked)
	}
	// Enter on a command that takes words puts it in the box for them.
	write(m, "/at")
	press(m, "enter")
	if got := m.input.Value(); got != "/attach " {
		t.Fatalf("Enter on /attach: %q", got)
	}
	// One that takes none runs.
	write(m, "/he")
	press(m, "enter")
	if m.overlay != "help" {
		t.Fatal("Enter on /help did not open it")
	}
}

func TestANewerVersionIsOfferedAndUpdateSaysWhenItStarts(t *testing.T) {
	m := opened(t)
	m.Update(latestMsg("2.0.0"))
	if drawn := m.View().Content; !strings.Contains(drawn, "renkei 2.0.0 is available") || !strings.Contains(drawn, "/update") {
		t.Fatalf("the newer version is not offered:\n%s", drawn)
	}
	write(m, "/upd")
	press(m, "enter")
	m.Update(updatedMsg{version: "2.0.0"})
	drawn := m.View().Content
	if strings.Contains(drawn, "is available") || !strings.Contains(drawn, "Updated to renkei 2.0.0") {
		t.Fatalf("after /update:\n%s", drawn)
	}
}

func TestTheSameVersionIsNotOffered(t *testing.T) {
	m := opened(t)
	m.Update(latestMsg("test"))
	if strings.Contains(m.View().Content, "is available") {
		t.Fatal("this very version was offered")
	}
}

func TestAMessageSentOffTheLineWaitsAndGoesOutFirstWhenItIsBack(t *testing.T) {
	m := opened(t)
	m.Update(lineMsg{Why: "connection refused"})
	write(m, "fix the build")
	press(m, "enter")
	if m.sending || len(m.queue) != 1 || m.queue[0].From != "machine" {
		t.Fatalf("sent off the line, or not queued as the machine's: %+v", m.queue)
	}
	// Meanwhile the page queued one of its own, ahead of it.
	queue := []chat.Queued{
		{ID: 1, Kind: "message", Input: &chat.QueuedInput{Text: "from the page"}},
		m.queue[0],
	}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	if m.sending {
		t.Fatal("the queue went out while the machine was off the line")
	}
	m.Update(lineMsg{Connected: true})
	if !m.sending || len(m.queue) != 1 || m.queue[0].Input.Text != "from the page" {
		t.Fatalf("back on the line, the machine's message should go first: %+v", m.queue)
	}
}

func TestATurnRefusedBecauseTheServerLostTheMachineWaitsInTheQueue(t *testing.T) {
	m := opened(t)
	write(m, "run the tests")
	press(m, "enter")
	m.Update(sentMsg{
		was: sending{text: "run the tests"},
		err: &api.Refused{Status: 409, Code: "machine-offline", Why: "Your machine is not connected."},
	})
	if m.bad || len(m.queue) != 1 || m.queue[0].Input.Text != "run the tests" {
		t.Fatalf("the message was lost: %q %+v", m.notice, m.queue)
	}
}

// down is the error of a request that found no server.
var down = errors.New("dial tcp 127.0.0.1:3000: connect: connection refused")

func TestAMessageTypedWhileTheServerIsAwayIsHeldAndJoinsItsQueueWhenItIsBack(t *testing.T) {
	m := opened(t)
	m.Update(lineMsg{Why: down.Error(), Unreachable: true})
	if !strings.Contains(screen(m), "Cannot reach http://renkei.test") {
		t.Fatalf("the server's absence is not said:\n%s", screen(m))
	}
	write(m, "fix the build")
	press(m, "enter")
	if m.sending || len(m.queue) != 0 || len(m.held) != 1 {
		t.Fatalf("sent, or saved to a server that is not there: queue %+v held %+v", m.queue, m.held)
	}
	if !strings.Contains(screen(m), "Waiting for the server (1)") {
		t.Fatalf("the held message is not shown:\n%s", screen(m))
	}
	// The watch is back first, with what the page queued meanwhile: the
	// held message joins it, and is saved since the line is not back yet.
	queue := []chat.Queued{{ID: 1, Kind: "message", Input: &chat.QueuedInput{Text: "from the page"}}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	if len(m.held) != 0 || len(m.queue) != 2 || m.queue[1].Input.Text != "fix the build" || m.queue[1].From != "machine" {
		t.Fatalf("the held message did not join the server's queue: %+v", m.queue)
	}
	// The line is back: the machine's message goes out first.
	m.Update(lineMsg{Connected: true})
	if !m.sending || len(m.queue) != 1 || m.queue[0].Input.Text != "from the page" {
		t.Fatalf("the machine's message should go first: %+v", m.queue)
	}
}

func TestASendWhoseAnswerAloneWasLostIsHandedToTheQueueOnTheWatchsNextWord(t *testing.T) {
	m := opened(t)
	queue := []chat.Queued{}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	m.Update(sentMsg{was: sending{id: "lost-id", text: "did it go?"}, err: down})
	// The watch never dropped: it says the turn that send started is running.
	turn := "t-started"
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Turn: &turn}})
	if len(m.held) != 0 || len(m.queue) != 1 || m.queue[0].SendID != "lost-id" {
		t.Fatalf("held, not handed to the queue under its id: held %+v queue %+v", m.held, m.queue)
	}
	if m.turn != turn {
		t.Fatalf("the started turn is not followed: %q", m.turn)
	}
}

func TestASendThatFindsNoServerIsHeldRatherThanLost(t *testing.T) {
	m := opened(t)
	write(m, "run the tests")
	press(m, "enter")
	m.Update(sentMsg{was: sending{text: "run the tests"}, err: down})
	if m.bad || len(m.held) != 1 || m.held[0].Input.Text != "run the tests" || !m.unreachable {
		t.Fatalf("the message was lost: %q %+v", m.notice, m.held)
	}
	// A server restarting answers 502: that is not there either.
	m2 := opened(t)
	m2.Update(sentMsg{was: sending{compact: true}, err: &api.Refused{Status: 502, Why: "bad gateway"}})
	if len(m2.held) != 1 || m2.held[0].Kind != "compact" {
		t.Fatalf("the compaction was lost: %+v", m2.held)
	}
}

func TestAQueuedMessageTheServerNeverSavedIsHeldAndTheOnesItHasStay(t *testing.T) {
	m := opened(t)
	queue := []chat.Queued{{ID: 1, Kind: "message", From: "machine", Input: &chat.QueuedInput{Text: "saved before"}}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	m.turn = "t-running"
	write(m, "and this")
	press(m, "enter")
	m.Update(savedMsg{queue: append([]chat.Queued{}, m.queue...), err: down})
	if len(m.queue) != 1 || m.queue[0].Input.Text != "saved before" {
		t.Fatalf("what the server holds should stay queued: %+v", m.queue)
	}
	if len(m.held) != 1 || m.held[0].Input.Text != "and this" {
		t.Fatalf("what it never saved should be held: %+v", m.held)
	}
}

func TestADrainedMessageTheServerStillQueuesIsNotHeldTwice(t *testing.T) {
	m := opened(t)
	m.Update(sentMsg{was: sending{text: "queued", drained: true}, err: down})
	if len(m.held) != 0 || !m.owed {
		t.Fatalf("still in the server's queue, so not held here as well: %+v", m.held)
	}
	m.Update(sentMsg{was: sending{text: "queued", drained: true}, saved: true, err: down})
	if len(m.held) != 1 {
		t.Fatalf("taken off the server's queue and not sent: it must be held: %+v", m.held)
	}
}

func TestBackInTouchTheChatIsReadAgainAndTheServersThreadWins(t *testing.T) {
	m := opened(t)
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, messages: []thread.Message{
		{ID: "a", TurnID: "t1", Kind: "prompt", Blocks: []thread.Block{{Type: "text", Text: "only here"}}},
	}})
	m.Update(lineMsg{Why: down.Error(), Unreachable: true})
	command := m.take(watchedMsg{chatID: chatID, Watched: chat.Watched{Thread: true}})
	if m.unreachable || command == nil {
		t.Fatal("the watch being back should end the absence and read the chat again")
	}
	// What the server has replaces what was on screen, even where they differ.
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, messages: []thread.Message{
		{ID: "b", TurnID: "t2", Kind: "prompt", Blocks: []thread.Block{{Type: "text", Text: "the server's"}}},
	}})
	content := m.View().Content
	if strings.Contains(content, "only here") || !strings.Contains(content, "the server's") {
		t.Fatalf("the server's thread should replace the screen's:\n%s", content)
	}
}

func TestAChatThatCouldNotBeReadAtTheStartIsReadWhenTheServerIsBack(t *testing.T) {
	m := newModel(context.Background(), Options{
		Chat: chat.Client{API: api.New("http://renkei.test", "session"), ChatID: chatID},
		Root: t.TempDir(), Server: "http://renkei.test", Version: "test",
	})
	m.Update(loadedMsg{chatID: chatID, err: down})
	if m.bad || !m.unreachable || m.loaded {
		t.Fatalf("a server not there is not the chat failing: %q", m.notice)
	}
	// What is typed meanwhile is held, not refused for the chat not being open.
	write(m, "hello")
	press(m, "enter")
	if len(m.held) != 1 {
		t.Fatalf("not held: %q", m.notice)
	}
	if m.take(lineMsg{Connected: true}) == nil || m.unreachable {
		t.Fatal("the line being back should read the chat")
	}
}

func TestEverySendHasAnIdAndKeepsItThroughTheQueueAndTheServerBeingAway(t *testing.T) {
	m := opened(t)
	write(m, "first")
	press(m, "enter")
	// The send goes out under an id of its own…
	m.Update(sentMsg{was: sending{id: "id-1", text: "first"}, err: down})
	// …and held, it keeps that id for the next try.
	if len(m.held) != 1 || m.held[0].SendID != "id-1" {
		t.Fatalf("the held message lost its id: %+v", m.held)
	}
	// Refused because the server lost the machine: queued under the same id.
	m2 := opened(t)
	m2.Update(sentMsg{
		was: sending{id: "id-2", text: "second"},
		err: &api.Refused{Status: 409, Code: "machine-offline", Why: "Your machine is not connected."},
	})
	if len(m2.queue) != 1 || m2.queue[0].SendID != "id-2" {
		t.Fatalf("the queued message lost its id: %+v", m2.queue)
	}
	// What is typed behind a running reply is queued with an id drawn now.
	m3 := opened(t)
	m3.turn = "t-running"
	write(m3, "third")
	press(m3, "enter")
	if len(m3.queue) != 1 || m3.queue[0].SendID == "" {
		t.Fatalf("queued without an id: %+v", m3.queue)
	}
}

func TestADrainedMessageGoesOutUnderTheIdItWasQueuedWith(t *testing.T) {
	m := opened(t)
	queue := []chat.Queued{{ID: 1, Kind: "message", SendID: "queued-id", Input: &chat.QueuedInput{Text: "later"}}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	m.owed = false
	command := m.drain()
	if command == nil || !m.sending {
		t.Fatal("the queue did not drain")
	}
	if got := idOf(queue[0]); got != "queued-id" {
		t.Fatalf("drained under %q", got)
	}
	if idOf(chat.Queued{ID: 2, Kind: "compact"}) == "" {
		t.Fatal("an item queued by an older client without an id should go out under a fresh one")
	}
}

func TestAResendWhoseAnswerWasLostIsTriedAgainUnderItsOwnId(t *testing.T) {
	m := opened(t)
	m.Update(sentMsg{was: sending{id: "resend-id", resend: "msg-1", text: "fixed words"}, err: down})
	if m.editing != "msg-1" || m.editingID != "resend-id" || m.input.Value() != "fixed words" {
		t.Fatalf("the resend was not put back to try again: %q %q %q", m.editing, m.editingID, m.input.Value())
	}
	m.unreachable = false
	press(m, "enter")
	if !m.sending || m.editingID != "" {
		t.Fatalf("not resent: %q", m.notice)
	}
}

func TestAfterTheWatchDropsHeldMessagesWaitForTheQueueAsTheServerNowHasIt(t *testing.T) {
	m := opened(t)
	before := []chat.Queued{}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &before}})
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Dropped: true}})
	m.Update(lineMsg{Why: down.Error(), Unreachable: true})
	write(m, "typed while away")
	press(m, "enter")
	// Reopened, the watch first says no turn runs: the queue known from
	// before the drop is not the server's any more, so nothing is handed yet.
	none := ""
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Turn: &none}})
	if len(m.held) != 1 {
		t.Fatalf("handed to a queue that may be stale: held %+v queue %+v", m.held, m.queue)
	}
	// Then the queue as it is now, with what the page queued meanwhile.
	now := []chat.Queued{{ID: 1, Kind: "message", Input: &chat.QueuedInput{Text: "from the page"}}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &now}})
	if len(m.held) != 0 || len(m.queue) != 2 || m.queue[0].Input.Text != "from the page" {
		t.Fatalf("not added after what the server holds: %+v", m.queue)
	}
}

func TestWhenTheQueueComesBackWithTheLineAlreadyUpTheHeldMessageStillGoesFirst(t *testing.T) {
	m := opened(t)
	before := []chat.Queued{}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &before}})
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Dropped: true}})
	m.Update(lineMsg{Why: down.Error(), Unreachable: true})
	write(m, "typed while away")
	press(m, "enter")
	// The line is back before the watch says what is queued.
	m.Update(lineMsg{Connected: true})
	now := []chat.Queued{{ID: 1, Kind: "message", Input: &chat.QueuedInput{Text: "from the page"}}}
	m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &now}})
	if !m.sending || len(m.queue) != 1 || m.queue[0].Input.Text != "from the page" {
		t.Fatalf("the held message should have gone first, the page's left queued: %+v", m.queue)
	}
}

// withLists is an open chat whose connectors and bots have been read.
func withLists(t *testing.T) *model {
	t.Helper()
	m := opened(t)
	m.Update(toolsMsg{chatID: chatID, connectors: append([]chat.Connector{}, someConnectors...)})
	m.Update(botsMsg{chatID: chatID, bots: append([]chat.Bot{}, someBots...)})
	return m
}

func TestTheChatsConnectorsAndBotsAreReadWhenItOpens(t *testing.T) {
	m := newModel(context.Background(), Options{
		Chat: chat.Client{API: api.New("http://renkei.test", "session"), ChatID: chatID},
		Root: t.TempDir(), Server: "http://renkei.test", Version: "test",
	})
	if _, command := m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID, SpaceID: "space-1"}}); command == nil {
		t.Fatal("nothing was read with the chat")
	}
	if m.chat.SpaceID != "space-1" {
		t.Fatalf("the space: %q", m.chat.SpaceID)
	}
	// Lists read for another chat are not this one's.
	m.Update(toolsMsg{chatID: "another", connectors: someConnectors})
	m.Update(botsMsg{chatID: "another", bots: someBots})
	if m.connectors != nil || m.bots != nil {
		t.Fatalf("another chat's lists were taken: %+v %+v", m.connectors, m.bots)
	}
}

func TestToolsListsTheConnectorsWithWhatIsOnAndWhatTheSpaceKeeps(t *testing.T) {
	m := opened(t)
	write(m, "/tools")
	press(m, "enter")
	// The list is read again, and said when it comes.
	m.Update(toolsMsg{chatID: chatID, connectors: someConnectors, show: true})
	drawn := screen(m)
	for _, want := range []string{
		"● GitHub · 41 tools · this space keeps it on",
		"● Jira · 30 tools · on",
		"○ Jira Service Management · 1 tool · off",
		"○ Outlook · 12 tools · off",
	} {
		if !strings.Contains(drawn, want) {
			t.Errorf("the list lacks %q:\n%s", want, drawn)
		}
	}
	if m.bad {
		t.Errorf("a list is not a failure: %q", m.notice)
	}
}

func TestAToolIsSwitchedByItsNameOrTheBeginningOfIt(t *testing.T) {
	m := withLists(t)
	write(m, "/tools off JIRA")
	press(m, "enter")
	if m.bad {
		t.Fatalf("jira is one connector's own name: %q", m.notice)
	}
	// The server answers the list as it now is.
	after := append([]chat.Connector{}, someConnectors...)
	after[1].On = false
	m.Update(toolsMsg{chatID: chatID, connectors: after, switched: "Jira", on: false})
	if m.connectors[1].On || !strings.Contains(m.notice, "Jira is off for this chat") || m.bad {
		t.Fatalf("after the switch: %+v, %q", m.connectors[1], m.notice)
	}
	write(m, "/tools on out")
	_, command := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if m.bad || command == nil {
		t.Fatalf("out begins only Outlook: %q", m.notice)
	}
}

func TestAToolsNameThatCouldBeSeveralOrIsNoneSaysWhichThereAre(t *testing.T) {
	m := withLists(t)
	write(m, "/tools off ji")
	_, command := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if command != nil || !m.bad || !strings.Contains(m.notice, "Jira, Jira Service Management") || strings.Contains(m.notice, "Outlook") {
		t.Fatalf("ji could be two: %q", m.notice)
	}
	write(m, "/tools on slack")
	press(m, "enter")
	if !m.bad || !strings.Contains(m.notice, `No connector "slack"`) || !strings.Contains(m.notice, "GitHub, Jira, Jira Service Management, Outlook") {
		t.Fatalf("slack is none: %q", m.notice)
	}
	write(m, "/tools sideways jira")
	press(m, "enter")
	if !m.bad || !strings.Contains(m.notice, "/tools on <name>") {
		t.Fatalf("neither on nor off: %q", m.notice)
	}
}

func TestAToolTheSpaceKeepsOnIsSaidSoWhenTheServerRefuses(t *testing.T) {
	m := withLists(t)
	write(m, "/tools off github")
	press(m, "enter")
	m.Update(toolsMsg{chatID: chatID, switched: "GitHub", err: &api.Refused{Status: 409, Code: "locked", Why: "This space keeps that connector on."}})
	if !m.bad || m.notice != "This space keeps GitHub on." {
		t.Fatalf("the refusal: %q", m.notice)
	}
	if len(m.connectors) != len(someConnectors) || !m.connectors[0].On {
		t.Fatalf("a refusal changes nothing: %+v", m.connectors)
	}
	m.Update(toolsMsg{chatID: chatID, switched: "Jira", err: &api.Refused{Status: 403, Code: "read-only", Why: "no"}})
	if !m.bad || !strings.Contains(m.notice, "Only the chat's owner") {
		t.Fatalf("somebody else's chat: %q", m.notice)
	}
}

func TestTabFillsInAConnectorsNameAfterToolsOff(t *testing.T) {
	m := withLists(t)
	write(m, "/tools off out")
	press(m, "tab")
	if m.input.Value() != "/tools off Outlook " {
		t.Fatalf("the box: %q", m.input.Value())
	}
	write(m, "/tools off ji")
	press(m, "tab")
	if m.input.Value() != "/tools off Jira" || len(m.offers) != 2 {
		t.Fatalf("the box: %q, offered %v", m.input.Value(), m.offers)
	}
}

// served is an open chat, its lists read, on a server that keeps the
// turns posted to it: for what a send carries, which only the request shows.
func served(t *testing.T) (*model, *[]map[string]any) {
	t.Helper()
	var turns []map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/turns") {
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			turns = append(turns, body)
		}
		fmt.Fprint(w, `{"turnId":"turn-2"}`)
	}))
	t.Cleanup(server.Close)
	m := withLists(t)
	m.options.Chat.API = api.New(server.URL, "session")
	return m, &turns
}

// carry does what a command would go and do, a batch's commands one
// after another, and answers what each brought back.
func carry(command tea.Cmd) []tea.Msg {
	if command == nil {
		return nil
	}
	answer := command()
	batch, ok := answer.(tea.BatchMsg)
	if !ok {
		return []tea.Msg{answer}
	}
	var answers []tea.Msg
	for _, each := range batch {
		answers = append(answers, carry(each)...)
	}
	return answers
}

func TestAMessageThatStartsWithABotsNameIsSentToThatBotAsTyped(t *testing.T) {
	m, turns := served(t)
	for _, c := range []struct {
		text string
		bot  any
	}{
		{"@Triage Night Shift look at issue 12", "b-2"},
		{"@triage look at issue 12", "b-1"},
		// An @ that names no bot, or is not at the start, is only words.
		{"@Nobody look at issue 12", nil},
		{"tell @Triage to look", nil},
	} {
		write(m, c.text)
		_, command := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
		if !m.sending || m.bad {
			t.Fatalf("%q was not sent: %q", c.text, m.notice)
		}
		carry(command)
		sent := (*turns)[len(*turns)-1]
		if sent["text"] != c.text || sent["agentId"] != c.bot {
			t.Errorf("%q went as %q for %v", c.text, sent["text"], sent["agentId"])
		}
		m.sending = false
	}
}

func TestAMessageForABotKeepsItsBotThroughTheQueue(t *testing.T) {
	m, turns := served(t)
	m.Update(sentMsg{turnID: "turn-1"})
	write(m, "@Scheduler book the room")
	press(m, "enter")
	if len(m.queue) != 1 || m.queue[0].Input.Text != "@Scheduler book the room" {
		t.Fatalf("the queue: %+v", m.queue)
	}
	id := m.queue[0].SendID
	// The reply ends and the message leaves the queue: the queue has no
	// place for the bot, so it is read from the words again.
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	_, command := m.Update(eventMsg{turnID: "turn-1", event: event(t, `{"type":"turn_end","status":"completed"}`)})
	carry(command)
	if len(*turns) != 1 || (*turns)[0]["agentId"] != "b-3" || (*turns)[0]["sendId"] != id {
		t.Fatalf("what left the queue: %+v", *turns)
	}
}

func TestAMessageForABotHeldWhileTheServerIsAwayStillGoesToIt(t *testing.T) {
	m, turns := served(t)
	m.Update(lineMsg{Connected: false, Why: "no server", Unreachable: true})
	write(m, "@Triage look at issue 12")
	press(m, "enter")
	if len(m.held) != 1 {
		t.Fatalf("held: %+v", m.held)
	}
	m.Update(lineMsg{Connected: true})
	queue := []chat.Queued{}
	_, command := m.Update(watchedMsg{chatID: chatID, Watched: chat.Watched{Queue: &queue}})
	carry(command)
	if len(*turns) != 1 || (*turns)[0]["agentId"] != "b-1" {
		t.Fatalf("what went when the server was back: %+v", *turns)
	}
}

func TestTabFillsInABotsNameAfterAnAtAtTheStart(t *testing.T) {
	m := withLists(t)
	write(m, "@sch")
	press(m, "tab")
	if m.input.Value() != "@Scheduler " {
		t.Fatalf("the box: %q", m.input.Value())
	}
	write(m, "@tri")
	press(m, "tab")
	if m.input.Value() != "@Triage" || len(m.offers) != 2 {
		t.Fatalf("the box: %q, offered %v", m.input.Value(), m.offers)
	}
	// Further in, an @ is only a character.
	write(m, "ask @sch")
	press(m, "tab")
	if m.input.Value() != "ask @sch" {
		t.Fatalf("the box: %q", m.input.Value())
	}
}

func TestBotsListsThoseInTheChatThenTheTeamAndWhoseEachIs(t *testing.T) {
	m := opened(t)
	write(m, "/bots")
	press(m, "enter")
	m.Update(botsMsg{chatID: chatID, bots: someBots, show: true})
	drawn := screen(m)
	for _, want := range []string{
		"● Triage · in this chat · Sorts what comes in",
		"○ Triage Night Shift · on the team",
		"○ Ada's Scheduler",
	} {
		if !strings.Contains(drawn, want) {
			t.Errorf("the list lacks %q:\n%s", want, drawn)
		}
	}
	if strings.Index(drawn, "in this chat") > strings.Index(drawn, "on the team") {
		t.Errorf("those in the chat come first:\n%s", drawn)
	}
}

func TestABotIsAddedToTheChatAndTakenOutByName(t *testing.T) {
	m := withLists(t)
	write(m, "/bots add sched")
	_, command := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if command == nil || m.bad {
		t.Fatalf("sched begins only Scheduler: %q", m.notice)
	}
	m.Update(botsMsg{chatID: chatID, changed: someBots[2], added: true})
	if !m.bots[2].InChat || !strings.Contains(m.notice, "Scheduler is in this chat") {
		t.Fatalf("after adding: %+v, %q", m.bots[2], m.notice)
	}
	write(m, "/bots remove Triage")
	_, command = m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if command == nil || m.bad {
		t.Fatalf("Triage is one bot's whole name: %q", m.notice)
	}
	m.Update(botsMsg{chatID: chatID, changed: someBots[0], added: false})
	if m.bots[0].InChat || !strings.Contains(m.notice, "Triage is out of this chat") {
		t.Fatalf("after removing: %+v, %q", m.bots[0], m.notice)
	}
	// One that is not in the chat, one that could be two, one already in.
	write(m, "/bots remove Triage Night Shift")
	if _, command = m.Update(tea.KeyPressMsg{Code: tea.KeyEnter}); command != nil || !strings.Contains(m.notice, "is not in this chat") {
		t.Fatalf("not in the chat: %q", m.notice)
	}
	write(m, "/bots add tri")
	if _, command = m.Update(tea.KeyPressMsg{Code: tea.KeyEnter}); command != nil || !m.bad || !strings.Contains(m.notice, "Triage, Triage Night Shift") {
		t.Fatalf("tri could be two: %q", m.notice)
	}
	m.Update(botsMsg{chatID: chatID, changed: someBots[2], added: true, err: &api.Refused{Status: 409, Code: "already", Why: "already"}})
	if m.bad || !strings.Contains(m.notice, "Scheduler is already in this chat") {
		t.Fatalf("already in: %q", m.notice)
	}
}

func TestATaskHandedToABotReadsAsAskingItNotAsAToolsName(t *testing.T) {
	m := withLists(t)
	m.Update(sentMsg{turnID: "turn-1"})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	for _, line := range []string{
		`{"type":"message_start","messageId":"a","turnId":"turn-1","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"chat_ask_agent","input":{}}}`,
		`{"type":"block_stop","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"chat_ask_agent","input":{"agent_id":"b-1","task":"Sort issue 12"}}}`,
	} {
		m.Update(eventMsg{turnID: "turn-1", event: event(t, line)})
	}
	drawn := screen(m)
	if !strings.Contains(drawn, "Asked Triage") || !strings.Contains(drawn, "Sort issue 12") || strings.Contains(drawn, "chat_ask_agent") {
		t.Errorf("the ask:\n%s", drawn)
	}
}

func TestABotAskedInTheFolderAnswersInTheThreadUnderItsName(t *testing.T) {
	m := withLists(t)
	m.Update(sentMsg{turnID: "turn-1"})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	for _, line := range []string{
		`{"type":"message_start","messageId":"a","turnId":"turn-1","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"code_ask_bot","input":{}}}`,
		`{"type":"block_stop","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"code_ask_bot","input":{"agent_id":"unlisted","name":"Reviewer","task":"Read main.go"}}}`,
		`{"type":"message_start","messageId":"r","turnId":"turn-1","seq":3,"kind":"tool_results"}`,
		`{"type":"block_start","messageId":"r","index":0,"block":{"type":"tool_result","toolUseId":"call-1","content":"Helper bot done — 2 model calls.\n\nReport:\nmain.go starts the server.\nNothing to change."}}`,
	} {
		m.Update(eventMsg{turnID: "turn-1", event: event(t, line)})
	}
	drawn := screen(m)
	if !strings.Contains(drawn, "Asked Reviewer") || strings.Contains(drawn, "code_ask_bot") {
		t.Errorf("the ask:\n%s", drawn)
	}
	if !strings.Contains(drawn, "main.go starts the server.") || !strings.Contains(drawn, "Nothing to change.") || strings.Contains(drawn, "model calls") {
		t.Errorf("the whole reply:\n%s", drawn)
	}
}

func TestAProgramOfToolCallsReadsAsWhatItIsFor(t *testing.T) {
	m := withLists(t)
	m.Update(sentMsg{turnID: "turn-1"})
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID}, following: "turn-1"})
	for _, line := range []string{
		`{"type":"message_start","messageId":"a","turnId":"turn-1","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"execute_tools","input":{}}}`,
		`{"type":"block_stop","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"execute_tools","input":{"summary":"Reading every test file","code":"return 1"}}}`,
	} {
		m.Update(eventMsg{turnID: "turn-1", event: event(t, line)})
	}
	drawn := screen(m)
	if !strings.Contains(drawn, "Working through steps") || !strings.Contains(drawn, "Reading every test file") {
		t.Errorf("the program:\n%s", drawn)
	}
	if strings.Contains(drawn, "execute_tools") || strings.Contains(drawn, "return 1") {
		t.Errorf("neither the tool's name nor its code is shown:\n%s", drawn)
	}
}

func TestRenameNamesTheChatOnTheServerAndOnScreen(t *testing.T) {
	var sent map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "PATCH" && r.URL.Path == "/api/chat/chats/"+chatID {
			_ = json.NewDecoder(r.Body).Decode(&sent)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{}`))
	}))
	defer server.Close()
	m := opened(t)
	m.options.Chat.API = api.New(server.URL, "session")
	if !strings.Contains(m.bar(), "New chat") {
		t.Fatalf("an untitled chat is called New chat: %s", m.bar())
	}
	write(m, "/rename   Fix the login page  ")
	_, command := m.Update(tea.KeyPressMsg{Code: tea.KeyEnter})
	if command == nil {
		t.Fatal("nothing was sent")
	}
	if done, ok := command().(doneMsg); !ok || done.err != nil {
		t.Fatalf("got %#v", done)
	}
	if sent["title"] != "Fix the login page" || len(sent) != 1 {
		t.Fatalf("the server was sent %v", sent)
	}
	if m.chat.Title != "Fix the login page" || !strings.Contains(m.bar(), "Fix the login page") ||
		!strings.Contains(screen(m), "Fix the login page") {
		t.Fatalf("the screen does not say the new name:\n%s", screen(m))
	}
}

func TestRenameWithNoNameSaysWhatItTakes(t *testing.T) {
	m := opened(t)
	write(m, "/rename")
	press(m, "enter")
	if !m.bad || !strings.Contains(m.notice, "/rename <title>") || m.chat.Title != "" {
		t.Fatalf("notice %q, title %q", m.notice, m.chat.Title)
	}
}

func TestTheTitleTheServerGaveTheChatIsShownWhenItIsReadAgain(t *testing.T) {
	m := opened(t)
	m.Update(loadedMsg{chatID: chatID, chat: chat.Chat{ID: chatID, Title: "Budget review"}})
	if !strings.Contains(m.bar(), "Budget review") || m.View().WindowTitle != "Renkei · Budget review · "+filepath.Base(m.options.Root) {
		t.Fatalf("bar %q, window %q", m.bar(), m.View().WindowTitle)
	}
}
