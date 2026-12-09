package thread

import (
	"encoding/json"
	"testing"
)

func events(t *testing.T, lines ...string) []Event {
	t.Helper()
	var out []Event
	for _, line := range lines {
		var event Event
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			t.Fatalf("%s: %v", line, err)
		}
		out = append(out, event)
	}
	return out
}

func apply(t *testing.T, thread *Thread, lines ...string) *End {
	t.Helper()
	var end *End
	for _, event := range events(t, lines...) {
		if ended := thread.Apply(event); ended != nil {
			end = ended
		}
	}
	return end
}

func TestAReplyStreamsIntoItsMessage(t *testing.T) {
	thread := New()
	end := apply(t, thread,
		`{"type":"message_start","messageId":"p","turnId":"t","seq":1,"kind":"prompt"}`,
		`{"type":"message_start","messageId":"a","turnId":"t","seq":2,"kind":"assistant","model":"m-1"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"text","text":""}}`,
		`{"type":"text_delta","messageId":"a","index":0,"text":"Hel"}`,
		`{"type":"text_delta","messageId":"a","index":0,"text":"lo"}`,
		`{"type":"message_end","messageId":"a","status":"complete"}`,
		`{"type":"turn_end","turnId":"t","status":"completed"}`,
	)
	if end == nil || end.Status != "completed" {
		t.Fatalf("the turn's end: %+v", end)
	}
	if len(thread.Messages) != 2 || thread.Messages[1].Text() != "Hello" || thread.Messages[1].Status != "complete" {
		t.Fatalf("the thread: %+v", thread.Messages)
	}
}

func TestAToolCallFillsAtItsStopAndIsAnsweredByItsResult(t *testing.T) {
	thread := New()
	apply(t, thread,
		`{"type":"message_start","messageId":"a","turnId":"t","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"code_run","input":{}}}`,
		`{"type":"block_stop","messageId":"a","index":0,"block":{"type":"tool_use","id":"call-1","name":"code_run","input":{"command":"ls"}}}`,
		`{"type":"tool_call_start","messageId":"a","toolUseId":"call-1","name":"code_run"}`,
	)
	call := thread.Messages[0].Blocks[0]
	if call.Name != "code_run" || call.Input["command"] != "ls" {
		t.Fatalf("the call: %+v", call)
	}
	if !thread.Calling["call-1"] || thread.Answered("call-1") {
		t.Fatal("the call should be running and unanswered")
	}
	apply(t, thread,
		`{"type":"message_start","messageId":"r","turnId":"t","seq":3,"kind":"tool_results"}`,
		`{"type":"block_start","messageId":"r","index":0,"block":{"type":"tool_result","toolUseId":"call-1","content":"a.txt","isError":false}}`,
	)
	if !thread.Answered("call-1") {
		t.Fatal("the call should be answered")
	}
}

func TestAnAskWaitsUntilItIsDecided(t *testing.T) {
	thread := New()
	apply(t, thread, `{"type":"tool_permission_request","turnId":"t","permission":{"toolUseId":"call-1","name":"code_run","locked":true}}`)
	if thread.Ask == nil || thread.Ask.Name != "code_run" || !thread.Ask.Locked {
		t.Fatalf("the ask: %+v", thread.Ask)
	}
	apply(t, thread, `{"type":"tool_permission_decided","turnId":"t","toolUseId":"another","decision":"once"}`)
	if thread.Ask == nil {
		t.Fatal("another call's decision cleared the ask")
	}
	apply(t, thread, `{"type":"tool_permission_decided","turnId":"t","toolUseId":"call-1","decision":"once"}`)
	if thread.Ask != nil {
		t.Fatal("the ask was decided and still stands")
	}
}

func TestASnapshotReplacesItsRowsAndEndsASettledTurn(t *testing.T) {
	thread := New()
	apply(t, thread,
		`{"type":"message_start","messageId":"a","turnId":"t","seq":2,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"text","text":"Hel"}}`,
	)
	end := apply(t, thread, `{"type":"snapshot","turn":{"id":"t","status":"running"},"messages":[
		{"id":"p","turnId":"t","seq":1,"kind":"prompt","blocks":[{"type":"text","text":"hi"}]},
		{"id":"a","turnId":"t","seq":2,"kind":"assistant","status":"streaming","blocks":[{"type":"text","text":"Hello"}]}]}`)
	if end != nil {
		t.Fatal("a running turn's snapshot ended it")
	}
	if len(thread.Messages) != 2 || thread.Messages[0].ID != "p" || thread.Messages[1].Text() != "Hello" {
		t.Fatalf("the thread: %+v", thread.Messages)
	}
	end = apply(t, thread, `{"type":"snapshot","turn":{"id":"t","status":"failed","error":"the model refused"},"messages":[]}`)
	if end == nil || end.Status != "failed" || end.Error != "the model refused" {
		t.Fatalf("the end: %+v", end)
	}
}

func TestLoadingLeavesOutTheModelRowsOfTheTurnAboutToBeFollowed(t *testing.T) {
	var rows []Message
	_ = json.Unmarshal([]byte(`[
		{"id":"old","turnId":"t0","seq":1,"kind":"assistant","blocks":[{"type":"text","text":"before"}]},
		{"id":"p","turnId":"t1","seq":2,"kind":"prompt","blocks":[{"type":"text","text":"from the page"}]},
		{"id":"a","turnId":"t1","seq":3,"kind":"assistant","status":"streaming","blocks":[{"type":"text","text":"half"}]}]`), &rows)
	thread := New()
	thread.Load(rows, "t1")
	if len(thread.Messages) != 2 || thread.Messages[1].ID != "p" {
		t.Fatalf("the thread: %+v", thread.Messages)
	}
	// The stream then brings the reply from its start, once.
	apply(t, thread,
		`{"type":"message_start","messageId":"a","turnId":"t1","seq":3,"kind":"assistant"}`,
		`{"type":"block_start","messageId":"a","index":0,"block":{"type":"text","text":""}}`,
		`{"type":"text_delta","messageId":"a","index":0,"text":"half and whole"}`,
	)
	if thread.Messages[2].Text() != "half and whole" {
		t.Fatalf("the reply: %q", thread.Messages[2].Text())
	}
	if prompt := thread.LastPrompt(); prompt == nil || prompt.Text() != "from the page" {
		t.Fatalf("the last prompt: %+v", prompt)
	}
}

func TestADeltaForARowTheThreadDoesNotHoldIsLeftOut(t *testing.T) {
	thread := New()
	apply(t, thread, `{"type":"text_delta","messageId":"gone","index":0,"text":"lost"}`)
	if len(thread.Messages) != 0 {
		t.Fatalf("the thread: %+v", thread.Messages)
	}
}
