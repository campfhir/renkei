// Package signin signs this machine in, and keeps the person's key
// connected to its session.
//
// Signing in (the web app's lib/cli/sign-in.ts has the other half): the
// machine makes a key pair, starts listening on a loopback port, and asks
// the server for a sign-in, naming that port. It then sends the person's
// browser to the sign-in's page. There the person, signed in, presses
// Accept, and the page sends the browser on to the loopback port with a
// one-time grant. With the grant and the token it was given when it
// asked, the machine claims a session and the person's user key, sealed
// to the public key it sent — the private half never left it.
//
// The grant only ever goes to the loopback of the machine the accepting
// browser runs on, so a sign-in somebody else started cannot be finished
// by having a person press Accept on its page. Nothing is typed and
// nothing is polled; the page also shows the code this terminal prints.
//
// A machine the browser cannot reach — a remote one — asks with no port
// (AskForCode). The page then shows a short code, the person types it
// into this terminal, and it is claimed with as the grant would be
// (Claim). The server counts wrong codes and closes the sign-in at the
// fifth.
//
// The key is then sealed to each instance of Renkei's key service for the
// new session, as a browser does at sign-in, and again whenever the
// service has restarted (Connect).
package signin

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/keys"
	"github.com/campfhir/renkei/apps/cli/internal/store"
)

// Asked is a sign-in waiting for the person.
type Asked struct {
	// URL is the page to accept it on, and Code what that page must show.
	URL  string
	Code string

	id      string
	token   string
	pair    keys.KeyPair
	expires time.Time
	// callback is the loopback port the browser comes back to; nil when
	// the person will type a code instead.
	callback net.Listener
}

// Granted is what an accepted sign-in hands the machine.
type Granted struct {
	Session string
	UserKey []byte
}

// ErrDenied: the person pressed Deny on the sign-in's page.
var ErrDenied = errors.New("the sign-in was denied in the browser")

// ErrClosed: too many wrong codes; the server closed the sign-in.
var ErrClosed = errors.New("that was wrong too many times, and the sign-in is closed")

// Ask starts a sign-in on the server, with a loopback port open for the
// browser to come back to.
func Ask(ctx context.Context, client *api.Client) (Asked, error) {
	// Port 0: whichever is free. Loopback only: nothing off this machine
	// reaches it.
	callback, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return Asked{}, fmt.Errorf("no loopback port could be opened: %w", err)
	}
	asked, err := ask(ctx, client, callback)
	if err != nil {
		callback.Close()
	}
	return asked, err
}

// AskForCode starts a sign-in whose answer the person types: for a
// machine the accepting browser cannot reach.
func AskForCode(ctx context.Context, client *api.Client) (Asked, error) {
	return ask(ctx, client, nil)
}

func ask(ctx context.Context, client *api.Client, callback net.Listener) (Asked, error) {
	pair, err := keys.GenerateKeyPair()
	if err != nil {
		return Asked{}, err
	}
	label, _ := os.Hostname()
	request := map[string]any{
		"publicKey": base64.StdEncoding.EncodeToString(pair.Public),
		"label":     label,
	}
	if callback != nil {
		request["callbackPort"] = callback.Addr().(*net.TCPAddr).Port
	}
	made, err := client.Request(ctx, "POST", "/api/cli/sign-ins", request)
	id, token := made.Text("id"), made.Text("machineToken")
	if err == nil && (!made.OK() || id == "" || token == "") {
		err = errors.New(made.Why())
	}
	if err != nil {
		return Asked{}, err
	}
	expires, err := time.Parse(time.RFC3339, made.Text("expiresAt"))
	if err != nil {
		expires = time.Now().Add(10 * time.Minute)
	}
	return Asked{
		URL:  client.Server + "/cli/sign-in/" + id,
		Code: keys.Code(pair.Public),
		id:   id, token: token, pair: pair, expires: expires, callback: callback,
	}, nil
}

// Claim trades the grant — the one the browser brought, or the code the
// person typed — for the session and the key. A wrong one is an error
// that can be tried again, until ErrClosed.
func (a Asked) Claim(ctx context.Context, client *api.Client, grant string) (Granted, error) {
	claimed, err := client.Request(ctx, "POST", "/api/cli/sign-ins/"+a.id+"/claim",
		map[string]string{"machineToken": a.token, "grant": grant})
	if err != nil {
		return Granted{}, err
	}
	if claimed.Text("code") == "closed" {
		return Granted{}, ErrClosed
	}
	if !claimed.OK() || claimed.Text("session") == "" {
		return Granted{}, errors.New(claimed.Why())
	}
	userKey, err := keys.Open(a.pair, claimed.Text("sealedKey"))
	if err != nil {
		return Granted{}, fmt.Errorf("the key the server handed over could not be opened: %w", err)
	}
	return Granted{Session: claimed.Text("session"), UserKey: userKey}, nil
}

// page is what the browser shows once it has come back to this machine.
func page(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	fmt.Fprintf(w, `<!doctype html><meta charset="utf-8"><title>Renkei CLI</title>`+
		`<body style="font:16px system-ui;margin:4rem auto;max-width:32rem">`+
		`<h1 style="font-size:1.25rem">Renkei CLI</h1><p>%s</p>`, message)
}

// Wait serves the loopback port until the browser comes back from the
// sign-in's page — accepted, with a grant the server honours, or denied —
// the sign-in runs out, or ctx is done.
func (a Asked) Wait(ctx context.Context, client *api.Client) (Granted, error) {
	type outcome struct {
		granted Granted
		err     error
	}
	// Buffered: the handler never waits on a Wait that has given up.
	done := make(chan outcome, 1)
	finish := func(result outcome) {
		select {
		case done <- result:
		default:
		}
	}
	routes := http.NewServeMux()
	// Only the sign-in this machine asked for: its id rides along.
	mine := func(r *http.Request) bool { return r.URL.Query().Get("id") == a.id }
	routes.HandleFunc("GET /accepted", func(w http.ResponseWriter, r *http.Request) {
		if !mine(r) {
			page(w, http.StatusNotFound, "That is not the sign-in this machine is waiting for.")
			return
		}
		granted, err := a.Claim(r.Context(), client, r.URL.Query().Get("grant"))
		if err != nil {
			// A grant the server does not honour is not the person's
			// Accept: keep waiting for the real one.
			page(w, http.StatusBadRequest, "The sign-in could not be confirmed. Go back to your terminal.")
			return
		}
		page(w, http.StatusOK, "This machine is signed in. You can close this tab and go back to your terminal.")
		finish(outcome{granted: granted})
	})
	routes.HandleFunc("GET /denied", func(w http.ResponseWriter, r *http.Request) {
		if !mine(r) {
			page(w, http.StatusNotFound, "That is not the sign-in this machine is waiting for.")
			return
		}
		page(w, http.StatusOK, "Denied. This machine was not signed in.")
		finish(outcome{err: ErrDenied})
	})
	server := &http.Server{Handler: routes, ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = server.Serve(a.callback) }()
	defer func() {
		// Let the page that was just answered reach the browser.
		closing, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = server.Shutdown(closing)
	}()

	select {
	case result := <-done:
		return result.granted, result.err
	case <-time.After(time.Until(a.expires)):
		return Granted{}, errors.New("nobody accepted the sign-in in time")
	case <-ctx.Done():
		return Granted{}, ctx.Err()
	}
}

// OpenBrowser asks the desktop to open the page. It is a courtesy: the
// address is printed too, for a machine with no browser of its own.
func OpenBrowser(url string) {
	var opener *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		opener = exec.Command("open", url)
	case "windows":
		opener = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		opener = exec.Command("xdg-open", url)
	}
	if opener.Start() == nil {
		go func() { _ = opener.Wait() }()
	}
}

// status is the part of GET /api/keys this machine reads.
type status struct {
	delegated  bool
	instances  []keys.Instance
	signingKey string
	signature  string
}

func statusOf(answer api.Answer) status {
	read := status{
		delegated:  answer.Body["sessionDelegated"] == true,
		signingKey: answer.Text("instanceSigningKey"),
		signature:  answer.Text("instancesSignature"),
	}
	listed, _ := answer.Body["instances"].([]any)
	for _, item := range listed {
		fields, _ := item.(map[string]any)
		id, _ := fields["id"].(string)
		publicKey, _ := fields["publicKey"].(string)
		if id != "" && publicKey != "" {
			read.instances = append(read.instances, keys.Instance{ID: id, PublicKey: publicKey})
		}
	}
	return read
}

// trusted says whether the key may be sealed to these instances: each is
// one this machine has sealed to before, or the list is signed by a
// signing key it already takes the word of. firstUse — straight after the
// person accepted this server in their browser — takes what is there.
func trusted(read status, trust store.Trust, firstUse bool) bool {
	if firstUse {
		return true
	}
	known := func(instance keys.Instance) bool {
		return slices.Contains(trust.InstanceKeys, instance.PublicKey)
	}
	if !slices.ContainsFunc(read.instances, func(i keys.Instance) bool { return !known(i) }) {
		return true
	}
	return slices.Contains(trust.SigningKeys, read.signingKey) &&
		keys.InstancesSigned(read.instances, read.signingKey, read.signature)
}

func remember(trust store.Trust, read status) store.Trust {
	for _, instance := range read.instances {
		if !slices.Contains(trust.InstanceKeys, instance.PublicKey) {
			trust.InstanceKeys = append(trust.InstanceKeys, instance.PublicKey)
		}
	}
	if read.signingKey != "" && !slices.Contains(trust.SigningKeys, read.signingKey) {
		trust.SigningKeys = append(trust.SigningKeys, read.signingKey)
	}
	return trust
}

// ErrUntrusted is a key service this machine has not sealed to before and
// that nothing it trusts vouches for. Signing in again settles it: the
// person then vouches for the server in their browser.
var ErrUntrusted = errors.New("Renkei's key service has changed since this machine signed in, and nothing this machine trusts vouches for it. Run: renkei login")

// Connect seals the person's key to the key service for this machine's
// session, if it is not there already (a first sign-in, a service that
// restarted). It answers the trust to remember.
func Connect(ctx context.Context, client *api.Client, userKey []byte, trust store.Trust, firstUse bool) (store.Trust, error) {
	answer, err := client.Request(ctx, "GET", "/api/keys", nil)
	if err != nil {
		return trust, err
	}
	if !answer.OK() {
		return trust, errors.New(answer.Why())
	}
	read := statusOf(answer)
	if read.delegated {
		return trust, nil
	}
	if len(read.instances) == 0 {
		return trust, errors.New("Renkei's key service is not running; try again in a moment")
	}
	if !trusted(read, trust, firstUse) {
		return trust, ErrUntrusted
	}
	type sealed struct {
		InstanceID string `json:"instanceId"`
		SealedKey  string `json:"sealedKey"`
	}
	var boxes []sealed
	for _, instance := range read.instances {
		publicKey, err := base64.StdEncoding.DecodeString(instance.PublicKey)
		if err != nil {
			continue
		}
		if box, err := keys.Seal(publicKey, userKey); err == nil {
			boxes = append(boxes, sealed{InstanceID: instance.ID, SealedKey: box})
		}
	}
	delegated, err := client.Request(ctx, "POST", "/api/keys/delegate", map[string]any{
		"session": boxes, "automation": []sealed{},
	})
	if err != nil {
		return trust, err
	}
	if !delegated.OK() {
		return trust, errors.New(delegated.Why())
	}
	return remember(trust, read), nil
}
