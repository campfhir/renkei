package signin

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

func TestAnAcceptedSignInHandsTheMachineItsSessionAndTheKey(t *testing.T) {
	userKey := bytes.Repeat([]byte{7}, 32)
	var machineKey []byte
	polls := 0
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch r.URL.Path {
		case "/api/cli/sign-ins":
			machineKey, _ = b64.DecodeString(body["publicKey"])
			respond(w, 201, map[string]string{"id": "s1", "pollToken": "token", "expiresAt": "2999-01-01T00:00:00Z"})
		case "/api/cli/sign-ins/s1/poll":
			if polls++; body["pollToken"] != "token" {
				respond(w, 404, map[string]string{"error": "No such sign-in."})
			} else if polls == 1 {
				respond(w, 200, map[string]string{"state": "waiting"})
			} else {
				// The browser's part: the person's key, sealed to the machine.
				sealed, _ := keys.Seal(machineKey, userKey)
				respond(w, 200, map[string]string{"state": "accepted", "session": "the-session", "sealedKey": sealed})
			}
		}
	}))
	defer web.Close()
	client := api.New(web.URL, "")

	asked, err := Ask(context.Background(), client)
	if err != nil {
		t.Fatal(err)
	}
	if asked.URL != web.URL+"/cli/sign-in/s1" || asked.Code != keys.Code(machineKey) {
		t.Fatalf("asked %+v", asked)
	}
	granted, err := asked.Wait(context.Background(), client)
	if err != nil || granted.Session != "the-session" || !bytes.Equal(granted.UserKey, userKey) {
		t.Fatalf("granted %+v, %v", granted, err)
	}
}

func TestADeniedSignInSaysSo(t *testing.T) {
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/cli/sign-ins" {
			respond(w, 201, map[string]string{"id": "s1", "pollToken": "token", "expiresAt": "2999-01-01T00:00:00Z"})
			return
		}
		respond(w, 200, map[string]string{"state": "denied"})
	}))
	defer web.Close()
	client := api.New(web.URL, "")
	asked, _ := Ask(context.Background(), client)
	if _, err := asked.Wait(context.Background(), client); err == nil || err.Error() != "the sign-in was denied in the browser" {
		t.Fatalf("err %v", err)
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
