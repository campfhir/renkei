// Package api talks to the Renkei web app as the signed-in person: JSON
// requests and event streams, on the session this machine was given.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/campfhir/renkei/apps/cli/internal/sse"
)

type Client struct {
	// Server is the web app's address, without a trailing slash.
	Server string
	// Session is empty before sign-in: the requests that start one need
	// none.
	Session string
}

func New(server, session string) *Client {
	return &Client{Server: strings.TrimRight(server, "/"), Session: session}
}

// Answer is what a request came back with. A status outside 2xx is an
// answer, not an error: the caller decides what it means.
type Answer struct {
	Status int
	Body   map[string]any
}

func (a Answer) OK() bool { return a.Status >= 200 && a.Status < 300 }

// Text is a string field of the body, empty when it is not there.
func (a Answer) Text(key string) string {
	text, _ := a.Body[key].(string)
	return text
}

// Why is what the server said went wrong, in its own words, else its
// status.
func (a Answer) Why() string {
	if said := a.Text("error"); said != "" {
		return said
	}
	return fmt.Sprintf("the server answered %d", a.Status)
}

// Refused is a stream the server would not open, or a request it would
// not carry out (not signed in, no such project, a reply already
// running). Code is the server's own word for which, when it gave one.
type Refused struct {
	Status int
	Code   string
	Why    string
}

func (r *Refused) Error() string { return r.Why }

// Unreachable says whether err is the server not being there rather than
// saying no: no answer at all, or one from a server that is down or
// restarting (5xx). A refusal (4xx) is the server's answer, and so is no
// error. A call given up on (ctx canceled) is neither; one that timed out
// waiting is a server not answering.
func Unreachable(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) {
		return false
	}
	var refused *Refused
	if errors.As(err, &refused) {
		return refused.Status >= 500
	}
	return true
}

func (c *Client) send(ctx context.Context, method, path string, body any, headers map[string]string) (*http.Response, error) {
	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		payload = bytes.NewReader(encoded)
	}
	if body != nil {
		headers = with(headers, "Content-Type", "application/json")
	}
	return c.sendBytes(ctx, method, path, payload, headers)
}

func with(headers map[string]string, name, value string) map[string]string {
	all := map[string]string{name: value}
	for name, value := range headers {
		all[name] = value
	}
	return all
}

func (c *Client) sendBytes(ctx context.Context, method, path string, payload io.Reader, headers map[string]string) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, method, c.Server+path, payload)
	if err != nil {
		return nil, err
	}
	if c.Session != "" {
		request.Header.Set("Cookie", "renkei_session="+c.Session)
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	return http.DefaultClient.Do(request)
}

func answerOf(response *http.Response) Answer {
	defer response.Body.Close()
	answer := Answer{Status: response.StatusCode, Body: map[string]any{}}
	// A body that is not a JSON object reads as an empty one.
	_ = json.NewDecoder(response.Body).Decode(&answer.Body)
	if answer.Body == nil {
		answer.Body = map[string]any{}
	}
	return answer
}

// Request sends one JSON request; body may be nil. The error is the
// network's: the server could not be reached.
func (c *Client) Request(ctx context.Context, method, path string, body any) (Answer, error) {
	response, err := c.send(ctx, method, path, body, nil)
	if err != nil {
		return Answer{}, err
	}
	return answerOf(response), nil
}

// Stream opens an event stream and hands its events to each until it
// ends, ctx is done, or each answers an error. A stream the server will
// not open is a *Refused.
func (c *Client) Stream(ctx context.Context, method, path string, body any, lastEventID string, each func(sse.Event) error) error {
	headers := map[string]string{"Accept": "text/event-stream"}
	if lastEventID != "" {
		headers["Last-Event-ID"] = lastEventID
	}
	response, err := c.send(ctx, method, path, body, headers)
	if err != nil {
		return err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		answer := answerOf(response)
		return &Refused{Status: answer.Status, Code: answer.Text("code"), Why: answer.Why()}
	}
	defer response.Body.Close()
	return sse.Read(response.Body, each)
}

// decode reads a response into out (nil: the body is not wanted). An
// answer outside 2xx is a *Refused.
func decode(response *http.Response, out any) error {
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		answer := answerOf(response)
		return &Refused{Status: answer.Status, Code: answer.Text("code"), Why: answer.Why()}
	}
	defer response.Body.Close()
	if out == nil {
		return nil
	}
	return json.NewDecoder(response.Body).Decode(out)
}

// JSON sends one JSON request and reads its answer into out; body and
// out may be nil. A request the server would not carry out is a *Refused;
// any other error is the network's.
func (c *Client) JSON(ctx context.Context, method, path string, body, out any) error {
	response, err := c.send(ctx, method, path, body, nil)
	if err != nil {
		return err
	}
	return decode(response, out)
}

// Upload sends a file's bytes as the body of a PUT, as the web app's
// upload route takes them, and reads the answer into out.
func (c *Client) Upload(ctx context.Context, path string, file []byte, out any) error {
	response, err := c.sendBytes(ctx, "PUT", path, bytes.NewReader(file), map[string]string{
		"Content-Type": "application/octet-stream",
	})
	if err != nil {
		return err
	}
	return decode(response, out)
}
