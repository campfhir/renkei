// Package signin signs this machine in, and keeps the person's key
// connected to its session.
//
// Signing in (the web app's lib/cli/sign-in.ts has the other half): the
// machine makes a key pair and asks the server for a sign-in, then sends
// the person's browser to the sign-in's page. There the person, signed
// in, presses Accept. Nothing is typed from one screen into the other;
// the page shows the same code this terminal prints, to compare. The
// machine polls until it is handed a session and the person's user key,
// sealed to the public key it sent — the private half never left it.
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
	"os"
	"os/exec"
	"runtime"
	"slices"
	"time"

	"github.com/campfhir/renkei/apps/cli/internal/api"
	"github.com/campfhir/renkei/apps/cli/internal/keys"
	"github.com/campfhir/renkei/apps/cli/internal/store"
)

const pollEvery = 2 * time.Second

// Asked is a sign-in waiting for the person.
type Asked struct {
	// URL is the page to accept it on, and Code what that page must show.
	URL  string
	Code string

	id        string
	pollToken string
	pair      keys.KeyPair
	expires   time.Time
}

// Granted is what an accepted sign-in hands the machine.
type Granted struct {
	Session string
	UserKey []byte
}

// Ask starts a sign-in on the server.
func Ask(ctx context.Context, client *api.Client) (Asked, error) {
	pair, err := keys.GenerateKeyPair()
	if err != nil {
		return Asked{}, err
	}
	label, _ := os.Hostname()
	made, err := client.Request(ctx, "POST", "/api/cli/sign-ins", map[string]string{
		"publicKey": base64.StdEncoding.EncodeToString(pair.Public),
		"label":     label,
	})
	if err != nil {
		return Asked{}, err
	}
	id, token := made.Text("id"), made.Text("pollToken")
	if !made.OK() || id == "" || token == "" {
		return Asked{}, errors.New(made.Why())
	}
	expires, err := time.Parse(time.RFC3339, made.Text("expiresAt"))
	if err != nil {
		expires = time.Now().Add(10 * time.Minute)
	}
	return Asked{
		URL:  client.Server + "/cli/sign-in/" + id,
		Code: keys.Code(pair.Public),
		id:   id, pollToken: token, pair: pair, expires: expires,
	}, nil
}

// Wait polls until the person has answered, the sign-in has run out, or
// ctx is done.
func (a Asked) Wait(ctx context.Context, client *api.Client) (Granted, error) {
	path := "/api/cli/sign-ins/" + a.id + "/poll"
	for time.Now().Before(a.expires) {
		select {
		case <-ctx.Done():
			return Granted{}, ctx.Err()
		case <-time.After(pollEvery):
		}
		polled, err := client.Request(ctx, "POST", path, map[string]string{"pollToken": a.pollToken})
		if err != nil {
			continue // The network blinked; the sign-in is still there.
		}
		switch {
		case polled.Status == 404:
			return Granted{}, errors.New("the sign-in is no longer there")
		case polled.Text("state") == "denied":
			return Granted{}, errors.New("the sign-in was denied in the browser")
		case polled.Text("state") == "accepted":
			userKey, err := keys.Open(a.pair, polled.Text("sealedKey"))
			if err != nil || polled.Text("session") == "" {
				return Granted{}, fmt.Errorf("the server's answer could not be read: %v", err)
			}
			return Granted{Session: polled.Text("session"), UserKey: userKey}, nil
		}
	}
	return Granted{}, errors.New("nobody accepted the sign-in in time")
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
