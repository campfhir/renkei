package api

import (
	"context"
	"errors"
	"fmt"
	"testing"
)

func TestUnreachableIsNoAnswerOrAServerThatIsDownNotARefusal(t *testing.T) {
	cases := []struct {
		err  error
		want bool
	}{
		{nil, false},
		{errors.New("dial tcp: connection refused"), true},
		{&Refused{Status: 502, Why: "bad gateway"}, true},
		{&Refused{Status: 503, Why: "restarting"}, true},
		{fmt.Errorf("sending: %w", &Refused{Status: 409, Code: "turn-running"}), false},
		{&Refused{Status: 401, Why: "not signed in"}, false},
		{context.Canceled, false},
		{fmt.Errorf("read: %w", context.DeadlineExceeded), true},
	}
	for _, each := range cases {
		if got := Unreachable(each.err); got != each.want {
			t.Errorf("Unreachable(%v) = %v, want %v", each.err, got, each.want)
		}
	}
}
