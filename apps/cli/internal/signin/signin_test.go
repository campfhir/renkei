package signin

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/keys"
	"github.com/campfhir/renkei/apps/cli/internal/store"
)

var b64 = base64.StdEncoding

func respond(w http.ResponseWriter, status int, body any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// web stands in for the sign-in routes, and plays the browser coming back
// to the machine's loopback port.
type web struct {
	userKey    []byte
	machineKey []byte
	port       float64
	namedPort  bool
	claims     int
}

func (w *web) client(t *testing.T) *api.Client {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(out http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/api/cli/sign-ins":
			publicKey, _ := body["publicKey"].(string)
			w.machineKey, _ = b64.DecodeString(publicKey)
			port, named := body["callbackPort"].(float64)
			w.port, w.namedPort = port, named
			respond(out, 201, map[string]string{"id": "s1", "machineToken": "token", "expiresAt": "2999-01-01T00:00:00Z"})
		case "/api/cli/sign-ins/s1/claim":
			w.claims++
			if body["machineToken"] != "token" || body["grant"] != "the-grant" {
				if w.claims >= 3 {
					respond(out, 403, map[string]string{"error": "Too many.", "code": "closed"})
				} else {
					respond(out, 403, map[string]string{"error": "That is not the code the page is showing."})
				}
				return
			}
			// The accepting browser's part: the person's key, sealed to the machine.
			sealed, _ := keys.Seal(w.machineKey, w.userKey)
			respond(out, 200, map[string]string{"session": "the-session", "sealedKey": sealed})
		}
	}))
	t.Cleanup(server.Close)
	return api.New(server.URL, "")
}

// browser comes back to the machine, as the sign-in's page sends it.
func (w *web) browser(t *testing.T, path string) (status int, page string) {
	t.Helper()
	response, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d%s", int(w.port), path))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(body)
}

type waited struct {
	granted Granted
	err     error
}

func (w *web) ask(t *testing.T) (Asked, <-chan waited) {
	t.Helper()
	client := w.client(t)
	asked, err := Ask(context.Background(), client)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan waited, 1)
	go func() {
		granted, err := asked.Wait(context.Background(), client)
		done <- waited{granted, err}
	}()
	return asked, done
}

func TestTheBrowserComingBackWithTheGrantSignsTheMachineIn(t *testing.T) {
	w := &web{userKey: bytes.Repeat([]byte{7}, 32)}
	asked, done := w.ask(t)
	if asked.Code != keys.Code(w.machineKey) || !strings.HasSuffix(asked.URL, "/cli/sign-in/s1") {
		t.Fatalf("asked %+v", asked)
	}
	status, page := w.browser(t, "/accepted?id=s1&grant=the-grant")
	if status != 200 || !strings.Contains(page, "This machine is signed in") {
		t.Fatalf("%d %s", status, page)
	}
	got := <-done
	if got.err != nil || got.granted.Session != "the-session" || !bytes.Equal(got.granted.UserKey, w.userKey) {
		t.Fatalf("granted %+v, %v", got.granted, got.err)
	}
}

func TestAGrantTheServerDoesNotHonourSignsNothingInAndTheMachineKeepsWaiting(t *testing.T) {
	w := &web{userKey: bytes.Repeat([]byte{7}, 32)}
	_, done := w.ask(t)
	if status, _ := w.browser(t, "/accepted?id=s1&grant=made-up"); status != 400 {
		t.Fatalf("status %d", status)
	}
	// Another sign-in's page, or some page guessing at the port, is not heard at all.
	if status, _ := w.browser(t, "/accepted?id=another&grant=the-grant"); status != 404 || w.claims != 1 {
		t.Fatalf("status %d, claims %d", status, w.claims)
	}
	if status, _ := w.browser(t, "/denied?id=another"); status != 404 {
		t.Fatalf("status %d", status)
	}
	select {
	case got := <-done:
		t.Fatalf("stopped waiting: %+v", got)
	default:
	}
	w.browser(t, "/accepted?id=s1&grant=the-grant")
	if got := <-done; got.err != nil || got.granted.Session != "the-session" {
		t.Fatalf("granted %+v, %v", got.granted, got.err)
	}
}

func TestARemoteMachineIsTypedTheCodeThePageShows(t *testing.T) {
	w := &web{userKey: bytes.Repeat([]byte{7}, 32)}
	client := w.client(t)
	asked, err := AskForCode(context.Background(), client)
	if err != nil || w.namedPort {
		t.Fatalf("named a port %v, %v", w.namedPort, err)
	}
	if _, err := asked.Claim(context.Background(), client, "a-typo"); err == nil || err == ErrClosed {
		t.Fatalf("err %v", err)
	}
	granted, err := asked.Claim(context.Background(), client, "the-grant")
	if err != nil || granted.Session != "the-session" || !bytes.Equal(granted.UserKey, w.userKey) {
		t.Fatalf("granted %+v, %v", granted, err)
	}
}

func TestTooManyWrongCodesCloseTheSignIn(t *testing.T) {
	w := &web{}
	client := w.client(t)
	asked, _ := AskForCode(context.Background(), client)
	var err error
	for range 3 {
		_, err = asked.Claim(context.Background(), client, "wrong")
	}
	if err != ErrClosed {
		t.Fatalf("err %v", err)
	}
}

func TestADeniedSignInSaysSo(t *testing.T) {
	w := &web{}
	_, done := w.ask(t)
	if status, page := w.browser(t, "/denied?id=s1"); status != 200 || !strings.Contains(page, "Denied") {
		t.Fatalf("%d %s", status, page)
	}
	if got := <-done; got.err != ErrDenied {
		t.Fatalf("err %v", got.err)
	}
}

// service stands in for the key routes: one instance, optionally signed.
type service struct {
	instance  keys.KeyPair
	delegated bool
	signer    ed25519.PrivateKey
	sealedTo  []byte
}

func (s *service) client(t *testing.T) *api.Client {
	t.Helper()
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		publicKey := b64.EncodeToString(s.instance.Public)
		if r.Method == "GET" {
			status := map[string]any{
				"sessionDelegated": s.delegated,
				"instances":        []map[string]string{{"id": "i1", "publicKey": publicKey}},
			}
			if s.signer != nil {
				message := "renkei/delegate-instances/v1\ni1:" + publicKey
				status["instanceSigningKey"] = b64.EncodeToString(s.signer.Public().(ed25519.PublicKey))
				status["instancesSignature"] = b64.EncodeToString(ed25519.Sign(s.signer, []byte(message)))
			}
			respond(w, 200, status)
			return
		}
		var body struct {
			Session []struct{ InstanceID, SealedKey string }
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if len(body.Session) == 1 && body.Session[0].InstanceID == "i1" {
			s.sealedTo, _ = keys.Open(s.instance, body.Session[0].SealedKey)
		}
		respond(w, 200, map[string]bool{"ok": true})
	}))
	t.Cleanup(web.Close)
	return api.New(web.URL, "session")
}

func newService(t *testing.T) *service {
	t.Helper()
	pair, err := keys.GenerateKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	return &service{instance: pair}
}

func TestTheKeyIsSealedToTheKeyServiceForTheSession(t *testing.T) {
	s := newService(t)
	userKey := bytes.Repeat([]byte{9}, 32)
	trust, err := Connect(context.Background(), s.client(t), userKey, store.Trust{}, true)
	if err != nil || !bytes.Equal(s.sealedTo, userKey) {
		t.Fatalf("sealed %x, %v", s.sealedTo, err)
	}
	if len(trust.InstanceKeys) != 1 || trust.InstanceKeys[0] != b64.EncodeToString(s.instance.Public) {
		t.Fatalf("trust %+v", trust)
	}
}

func TestNothingIsSealedWhenTheSessionAlreadyHoldsTheKey(t *testing.T) {
	s := newService(t)
	s.delegated = true
	if _, err := Connect(context.Background(), s.client(t), []byte("key"), store.Trust{}, false); err != nil || s.sealedTo != nil {
		t.Fatalf("sealed %x, %v", s.sealedTo, err)
	}
}

func TestAnUnknownKeyServiceIsSealedToOnlyWhenATrustedSignerVouchesForIt(t *testing.T) {
	userKey := bytes.Repeat([]byte{9}, 32)
	known := store.Trust{InstanceKeys: []string{"an-older-instance"}}

	unsigned := newService(t)
	if _, err := Connect(context.Background(), unsigned.client(t), userKey, known, false); err != ErrUntrusted || unsigned.sealedTo != nil {
		t.Fatalf("sealed %x, %v", unsigned.sealedTo, err)
	}

	signed := newService(t)
	public, private, _ := ed25519.GenerateKey(nil)
	signed.signer = private
	stranger := known
	if _, err := Connect(context.Background(), signed.client(t), userKey, stranger, false); err != ErrUntrusted {
		t.Fatalf("a signer nobody trusts was believed: %v", err)
	}
	known.SigningKeys = []string{b64.EncodeToString(public)}
	trust, err := Connect(context.Background(), signed.client(t), userKey, known, false)
	if err != nil || !bytes.Equal(signed.sealedTo, userKey) || len(trust.InstanceKeys) != 2 {
		t.Fatalf("sealed %x, trust %+v, %v", signed.sealedTo, trust, err)
	}
}
