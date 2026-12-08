package sse

import (
	"reflect"
	"strings"
	"testing"
)

func events(t *testing.T, stream string) []Event {
	t.Helper()
	var got []Event
	if err := Read(strings.NewReader(stream), func(event Event) error {
		got = append(got, event)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return got
}

func TestEventsComeOutWhole(t *testing.T) {
	got := events(t, "event: call\nid: 7\ndata: {\"id\":\"c1\"}\n\n: ping\n\ndata: plain\r\n\r\nevent: cut\ndata: never finished")
	want := []Event{
		{Name: "call", ID: "7", Data: `{"id":"c1"}`},
		{Name: "message", Data: "plain"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %#v", got)
	}
}

func TestDataLinesOfOneEventAreJoined(t *testing.T) {
	got := events(t, "data: one\ndata: two\n\n")
	if len(got) != 1 || got[0].Data != "one\ntwo" {
		t.Fatalf("got %#v", got)
	}
}
