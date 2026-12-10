package tui

// history is what Up and Down walk through in the message box, as a
// shell's does: the messages and commands sent before, newest last. Up
// from the box keeps what was being typed as the draft, and Down past
// the newest entry gives it back.
type history struct {
	entries []string
	// at is the entry shown, len(entries) when none is (the draft).
	at    int
	draft string
}

// seed puts the chat's earlier messages first, once: what was typed on
// the page or in an earlier session is recalled here too.
func (h *history) seed(earlier []string) {
	if len(h.entries) > 0 {
		return
	}
	for _, entry := range earlier {
		h.add(entry)
	}
	h.at = len(h.entries)
}

// add records what was sent, and leaves the walk. The same line twice
// in a row is kept once.
func (h *history) add(entry string) {
	if entry != "" && (len(h.entries) == 0 || h.entries[len(h.entries)-1] != entry) {
		h.entries = append(h.entries, entry)
	}
	h.at, h.draft = len(h.entries), ""
}

// walking says whether an earlier entry is in the box now.
func (h *history) walking() bool {
	return h.at < len(h.entries)
}

// up is the entry before the one shown, given what the box holds now;
// ok is false at the oldest, or with nothing sent yet.
func (h *history) up(now string) (entry string, ok bool) {
	if h.at == 0 {
		return "", false
	}
	if !h.walking() {
		h.draft = now
	}
	h.at--
	return h.entries[h.at], true
}

// down is the entry after the one shown, then the draft; ok is false
// when the draft is already in the box.
func (h *history) down() (entry string, ok bool) {
	if !h.walking() {
		return "", false
	}
	h.at++
	if !h.walking() {
		return h.draft, true
	}
	return h.entries[h.at], true
}

// leave stops the walk where it is: what is in the box is now the
// person's own, to change or send.
func (h *history) leave() {
	h.at, h.draft = len(h.entries), ""
}
