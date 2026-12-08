// Package sse reads a text/event-stream: bytes in, whole events out. The
// web app sends each event as "event:", an optional "id:" and one "data:"
// line of JSON, and a comment line (": ping") to keep the line open.
package sse

import (
	"bufio"
	"io"
	"strings"
)

type Event struct {
	Name string
	Data string
	// ID is empty when the event carried none.
	ID string
}

// Read hands each event of the stream to each, in order, until the stream
// ends (nil), fails, or each answers an error.
func Read(stream io.Reader, each func(Event) error) error {
	lines := bufio.NewReader(stream)
	event := Event{Name: "message"}
	var data []string
	for {
		line, err := lines.ReadString('\n')
		if err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
		line = strings.TrimRight(line, "\r\n")
		switch {
		case line == "":
			// A frame of comments only is the keep-alive: nothing to hand on.
			if len(data) > 0 {
				event.Data = strings.Join(data, "\n")
				if err := each(event); err != nil {
					return err
				}
			}
			event, data = Event{Name: "message"}, nil
		case strings.HasPrefix(line, "event:"):
			event.Name = strings.TrimSpace(line[6:])
		case strings.HasPrefix(line, "id:"):
			event.ID = strings.TrimSpace(line[3:])
		case strings.HasPrefix(line, "data:"):
			data = append(data, strings.TrimPrefix(line[5:], " "))
		}
	}
}
