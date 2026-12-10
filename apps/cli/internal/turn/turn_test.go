package turn

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/campfhir/renkei/apps/cli/internal/api"
)

func TestASendTheServerCouldNotTakeIsPostedAgainUnderTheSameId(t *testing.T) {
	var mu sync.Mutex
	var ids []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		ids = append(ids, body["sendId"])
		tries := len(ids)
		mu.Unlock()
		if tries == 1 {
			// A server restarting.
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"turnId":"t-1"}`))
	}))
	defer server.Close()

	sent, err := start(context.Background(), api.New(server.URL, "session"), "c-1", "hello")
	if err != nil || sent.Text("turnId") != "t-1" {
		t.Fatalf("not started: %v %+v", err, sent)
	}
	if len(ids) != 2 || ids[0] == "" || ids[0] != ids[1] {
		t.Fatalf("each try should name the same id: %q", ids)
	}
}

func TestASendTheServerRefusedIsNotPostedAgain(t *testing.T) {
	tries := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tries++
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"error":"A reply is already in progress.","code":"turn-running"}`))
	}))
	defer server.Close()
	sent, _ := start(context.Background(), api.New(server.URL, "session"), "c-1", "hello")
	if tries != 1 || sent.Status != http.StatusConflict {
		t.Fatalf("a refusal is the server's answer: %d tries, status %d", tries, sent.Status)
	}
}
