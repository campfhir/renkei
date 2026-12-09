package tui

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestALineThatStartsWithASlashIsACommandAndAPathIsNot(t *testing.T) {
	for _, c := range []struct {
		line, name, rest string
		ok               bool
	}{
		{"/model", "model", "", true},
		{"  /Model  sonnet 5 ", "model", "sonnet 5", true},
		{"/usr/bin/env is missing", "", "", false},
		{"what does /model do", "", "", false},
		{"//not a command", "", "", false},
	} {
		name, rest, ok := typed(c.line)
		if name != c.name || rest != c.rest || ok != c.ok {
			t.Errorf("%q: %q %q %v", c.line, name, rest, ok)
		}
	}
}

func TestACommandIsFoundByItsBeginningWhenOnlyOneBeginsSo(t *testing.T) {
	if found := named("th"); found == nil || found.name != "thinking" {
		t.Errorf("th: %+v", found)
	}
	if found := named("re"); found != nil {
		t.Errorf("re could be retry or resume: %+v", found)
	}
	if found := named("quit"); found == nil || found.name != "exit" {
		t.Errorf("quit: %+v", found)
	}
	if found := named("nonsense"); found != nil {
		t.Errorf("nonsense: %+v", found)
	}
}

func TestASwitchTakesAWordOrFlips(t *testing.T) {
	if to, ok := onOff("", true); to || !ok {
		t.Error("no word flips it")
	}
	if to, ok := onOff("ON", false); !to || !ok {
		t.Error("on turns it on")
	}
	if _, ok := onOff("maybe", false); ok {
		t.Error("maybe is not an answer")
	}
}

func TestTabOffersCommandsAndTheProjectsFiles(t *testing.T) {
	root := t.TempDir()
	for _, file := range []string{"main.go", "main_test.go", "docs/cli.md", ".env"} {
		path := filepath.Join(root, filepath.FromSlash(file))
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, nil, 0o644)
	}
	for _, c := range []struct {
		text, word string
		offers     []string
	}{
		{"/th", "/th", []string{"/thinking"}},
		{"look at /th", "/th", nil},
		{"read @ma", "@ma", []string{"@main.go", "@main_test.go"}},
		{"read @", "@", []string{"@docs/", "@main.go", "@main_test.go"}},
		{"read @.", "@.", []string{"@.env"}},
		{"read @docs/", "@docs/", []string{"@docs/cli.md"}},
		{"read @nothing", "@nothing", nil},
	} {
		word, offers := completions(root, c.text)
		if word != c.word || !reflect.DeepEqual(offers, c.offers) {
			t.Errorf("%q: %q %v", c.text, word, offers)
		}
	}
	if shared := common([]string{"@main.go", "@main_test.go"}); shared != "@main" {
		t.Errorf("the shared beginning: %q", shared)
	}
}

func TestAPasteThatIsOnlyAnImagesPathIsAFileToAttach(t *testing.T) {
	dir := t.TempDir()
	shot := filepath.Join(dir, "Screen Shot.png")
	_ = os.WriteFile(shot, []byte("png"), 0o644)
	notes := filepath.Join(dir, "notes.txt")
	_ = os.WriteFile(notes, nil, 0o644)
	if got := droppedFile("'" + shot + "'\n"); got != shot {
		t.Errorf("quoted: %q", got)
	}
	if got := droppedFile(filepath.Join(dir, `Screen\ Shot.png`)); got != shot {
		t.Errorf("escaped: %q", got)
	}
	if got := droppedFile(notes); got != "" {
		t.Errorf("a text file is typed, not attached: %q", got)
	}
	if got := droppedFile(filepath.Join(dir, "missing.png")); got != "" {
		t.Errorf("a file that is not there: %q", got)
	}
	if got := droppedFile("see " + shot); got != "" {
		t.Errorf("a sentence: %q", got)
	}
}
