package machine

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/tools"
)

// server stands in for the web app: it sends the line the frames it is
// given, then closes it, and records the answers posted back.
type server struct {
	mu      sync.Mutex
	lines   [][]string
	opened  int
	status  int
	answers map[string]tools.Answer
	posted  chan string
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.URL.Path != "/api/code/local/projects/p1/machine" {
		var answer tools.Answer
		_ = json.NewDecoder(r.Body).Decode(&answer)
		s.answers[r.URL.Path] = answer
		w.WriteHeader(http.StatusNoContent)
		s.posted <- r.URL.Path
		return
	}
	if s.status != 0 {
		w.WriteHeader(s.status)
		fmt.Fprint(w, `{"error":"Not signed in"}`)
		return
	}
	frames := []string{}
	if s.opened < len(s.lines) {
		frames = s.lines[s.opened]
	}
	s.opened++
	w.Header().Set("Content-Type", "text/event-stream")
	for _, frame := range frames {
		fmt.Fprint(w, frame+"\n\n")
		w.(http.Flusher).Flush()
	}
	// Keep the line open a moment, as the real one stays open for good.
	s.mu.Unlock()
	select {
	case <-r.Context().Done():
	case <-time.After(300 * time.Millisecond):
	}
	s.mu.Lock()
}

func serve(t *testing.T, s *server) *api.Client {
	t.Helper()
	s.answers, s.posted = map[string]tools.Answer{}, make(chan string, 10)
	web := httptest.NewServer(s)
	t.Cleanup(web.Close)
	return api.New(web.URL, "session")
}

func wait[T any](t *testing.T, from <-chan T) T {
	t.Helper()
	select {
	case got := <-from:
		return got
	case <-time.After(5 * time.Second):
		t.Fatal("nothing arrived")
		panic("unreachable")
	}
}

const hello = "event: machine\ndata: {\"id\":\"m1\"}"

func TestACallIsRunInTheFolderAndItsAnswerPostedBack(t *testing.T) {
	s := &server{lines: [][]string{{hello, `event: call` + "\n" + `data: {"id":"c1","tool":"code_ls","input":{"path":"src"}}`}}}
	ctx, hangUp := context.WithCancel(context.Background())
	defer hangUp()
	first := Hold(ctx, serve(t, s), Options{
		ProjectID: "p1", Root: "/work",
		Run: func(_ context.Context, root, tool string, in tools.Input) tools.Answer {
			return tools.Answer{Text: fmt.Sprintf("%s %s %v", root, tool, in["path"])}
		},
	})
	if line := wait(t, first); !line.Connected {
		t.Fatalf("line %+v", line)
	}
	path := wait(t, s.posted)
	s.mu.Lock()
	defer s.mu.Unlock()
	if path != "/api/code/local/machines/m1/calls/c1" || s.answers[path].Text != "/work code_ls src" {
		t.Fatalf("posted %s: %+v", path, s.answers[path])
	}
}

func TestACallHandedOutAgainAfterADroppedLineIsNotRunTwice(t *testing.T) {
	theCall := `event: call` + "\n" + `data: {"id":"c1","tool":"code_run","input":{}}`
	s := &server{lines: [][]string{{hello, theCall}, {hello, theCall}}}
	ctx, hangUp := context.WithCancel(context.Background())
	defer hangUp()
	var runs sync.WaitGroup
	ran := make(chan struct{}, 10)
	Hold(ctx, serve(t, s), Options{
		ProjectID: "p1", Root: "/work",
		Run: func(context.Context, string, string, tools.Input) tools.Answer {
			runs.Add(1)
			defer runs.Done()
			ran <- struct{}{}
			time.Sleep(1500 * time.Millisecond) // Still running when the line comes back.
			return tools.Answer{Text: "done"}
		},
	})
	wait(t, s.posted)
	if len(ran) != 1 {
		t.Fatalf("ran %d times", len(ran))
	}
}

func TestACancelKillsTheCallAndNothingIsPosted(t *testing.T) {
	s := &server{lines: [][]string{{
		hello,
		`event: call` + "\n" + `data: {"id":"c1","tool":"code_run","input":{}}`,
		`event: cancel` + "\n" + `data: {"id":"c1"}`,
	}}}
	ctx, hangUp := context.WithCancel(context.Background())
	defer hangUp()
	killed := make(chan struct{})
	Hold(ctx, serve(t, s), Options{
		ProjectID: "p1", Root: "/work",
		Run: func(ctx context.Context, _, _ string, _ tools.Input) tools.Answer {
			<-ctx.Done()
			close(killed)
			return tools.Answer{Text: "STOPPED", IsError: true}
		},
	})
	wait(t, killed)
	select {
	case path := <-s.posted:
		t.Fatalf("posted %s", path)
	case <-time.After(200 * time.Millisecond):
	}
}

func TestAMachineTheServerWillNotHaveIsRefusedNotRetried(t *testing.T) {
	s := &server{status: http.StatusUnauthorized}
	ctx, hangUp := context.WithCancel(context.Background())
	defer hangUp()
	line := wait(t, Hold(ctx, serve(t, s), Options{ProjectID: "p1", Root: "/work"}))
	if !line.Refused || line.Status != 401 || line.Why != "Not signed in" {
		t.Fatalf("line %+v", line)
	}
}
