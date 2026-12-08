package transcript

import (
	"encoding/json"
	"reflect"
	"testing"
)

func event(t *testing.T, text string) map[string]any {
	t.Helper()
	var parsed map[string]any
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		t.Fatal(err)
	}
	return parsed
}

// shown folds events through a transcript and answers all it printed.
func shown(t *testing.T, events ...string) []Printed {
	t.Helper()
	transcript := New()
	var out []Printed
	for _, text := range events {
		out = append(out, transcript.Take(event(t, text))...)
	}
	return out
}

func expect(t *testing.T, got []Printed, want ...Printed) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

const snapshot = `{"type":"snapshot","turn":{"status":"completed"},"messages":[
	{"id":"u1","kind":"user","blocks":[{"type":"text","text":"run the tests"}]},
	{"id":"m1","kind":"assistant","status":"complete","blocks":[
		{"type":"text","text":"Hello there"},
		{"type":"tool_use","name":"code_run","input":{"command":"go test ./..."}}]},
	{"id":"r1","kind":"tool_results","blocks":[{"type":"tool_result","content":"exit 0\nok","isError":false}]}]}`

func TestLiveDeltasPrintAsTheyCome(t *testing.T) {
	expect(t, shown(t,
		`{"type":"message_start","messageId":"m1","kind":"assistant"}`,
		`{"type":"text_delta","messageId":"m1","index":0,"text":"Hello"}`,
		`{"type":"text_delta","messageId":"m1","index":0,"text":" there"}`,
	), Printed{Kind: Text, Text: "Hello"}, Printed{Kind: Text, Text: " there"})
}

func TestASnapshotAfterDeltasPrintsOnlyWhatIsNew(t *testing.T) {
	expect(t, shown(t,
		`{"type":"text_delta","messageId":"m1","index":0,"text":"Hello"}`,
		snapshot,
	),
		Printed{Kind: Text, Text: "Hello"},
		Printed{Kind: Text, Text: " there"},
		Printed{Kind: Tool, Name: "code_run", Text: "go test ./..."},
		Printed{Kind: Result, Text: "exit 0"},
		Printed{Kind: End, Status: "completed"},
	)
}

func TestTheSameSnapshotTwicePrintsOnce(t *testing.T) {
	if got := shown(t, snapshot, snapshot); len(got) != 4 {
		t.Fatalf("got %+v", got)
	}
}

func TestAToolCallShowsOnceItIsWhole(t *testing.T) {
	expect(t, shown(t,
		`{"type":"block_start","messageId":"m1","index":1,"block":{"type":"tool_use","name":"code_ls","input":{}}}`,
		`{"type":"block_stop","messageId":"m1","index":1,"block":{"type":"tool_use","name":"code_ls","input":{"path":"src"}}}`,
		`{"type":"block_stop","messageId":"m1","index":1,"block":{"type":"tool_use","name":"code_ls","input":{"path":"src"}}}`,
	), Printed{Kind: Tool, Name: "code_ls", Text: "src"})
}

func TestTheAppsNotesToTheModelStaySilent(t *testing.T) {
	expect(t, shown(t,
		`{"type":"message_start","messageId":"n1","kind":"note"}`,
		`{"type":"block_stop","messageId":"n1","index":0,"block":{"type":"text","text":"a nudge"}}`,
	))
}

func TestAPermissionIsAskedOnce(t *testing.T) {
	ask := `{"type":"tool_permission_request","permission":{"toolUseId":"t1","name":"code_run","locked":true}}`
	expect(t, shown(t, ask, ask,
		`{"type":"snapshot","messages":[],"turn":{"status":"running","pendingPermission":{"toolUseId":"t1","name":"code_run"}}}`,
	), Printed{Kind: Ask, ToolUseID: "t1", Name: "code_run", Locked: true})
}

func TestATurnEndsOnceWithItsError(t *testing.T) {
	expect(t, shown(t,
		`{"type":"turn_end","status":"failed","error":"the model could not be reached"}`,
		`{"type":"turn_end","status":"failed"}`,
	), Printed{Kind: End, Status: "failed", Text: "the model could not be reached"})
}

func TestAToolIsSummedUpByWhatItIsAbout(t *testing.T) {
	for input, want := range map[string]string{
		`{"command":"npm test\nsecond line","path":"x"}`: "npm test",
		`{"path":"src/main.go"}`:                         "src/main.go",
		`{"max":5}`:                                      `{"max":5}`,
		`{}`:                                             "",
	} {
		var parsed any
		_ = json.Unmarshal([]byte(input), &parsed)
		if got := ToolSummary(parsed); got != want {
			t.Errorf("%s: got %q, want %q", input, got, want)
		}
	}
}
