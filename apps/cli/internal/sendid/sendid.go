// Package sendid draws the id a message is sent with (the server's
// chat_turns.send_id): one per message, the same on every try of it, so
// a send retried after its answer was lost starts one turn, not two.
package sendid

import (
	"crypto/rand"
	"fmt"
)

// New is a random (version 4) UUID.
func New() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
