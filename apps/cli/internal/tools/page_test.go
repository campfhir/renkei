package tools

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func pageCall(t *testing.T, root, tool string, in Input, out any) Answer {
	t.Helper()
	answer := Run(context.Background(), root, tool, in)
	if out != nil {
		if err := json.Unmarshal([]byte(answer.Text), out); err != nil {
			t.Fatalf("%s answered %q: %v", tool, answer.Text, err)
		}
	}
	return answer
}

func TestThePageListsFoldersFirstAndNeverTheGitFolder(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{".git", "src"} {
		_ = os.Mkdir(filepath.Join(root, dir), 0o755)
	}
	_ = os.WriteFile(filepath.Join(root, "README.md"), []byte("hi"), 0o644)
	var listed struct{ Entries []pageEntry }
	pageCall(t, root, "fs_list", Input{"path": ""}, &listed)
	if len(listed.Entries) != 2 || listed.Entries[0].Name != "src" || listed.Entries[1] != (pageEntry{"README.md", "file", 2}) {
		t.Fatalf("listed %+v", listed.Entries)
	}
}

func TestThePageStaysInTheProjectFolder(t *testing.T) {
	root := t.TempDir()
	for _, path := range []string{"../elsewhere", "/etc", ".git/config", ".git"} {
		if answer := Run(context.Background(), root, "fs_list", Input{"path": path}); !answer.IsError {
			t.Errorf("%s was listed", path)
		}
		if answer := Run(context.Background(), root, "fs_write", Input{"path": path, "content": "x"}); !answer.IsError {
			t.Errorf("%s was written", path)
		}
	}
}

func TestAFileIsReadWithItsChecksumAndSavedOnlyOverWhatWasRead(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "notes.txt")
	_ = os.WriteFile(file, []byte("first"), 0o600)
	var read pageFile
	pageCall(t, root, "fs_read", Input{"path": "notes.txt"}, &read)
	if read.Content != "first" || read.SHA256 == "" {
		t.Fatalf("read %+v", read)
	}
	var written pageWritten
	if answer := pageCall(t, root, "fs_write", Input{"path": "notes.txt", "content": "second", "base": read.SHA256}, &written); answer.IsError {
		t.Fatalf("not saved: %s", answer.Text)
	}
	if got, _ := os.ReadFile(file); string(got) != "second" {
		t.Fatalf("on disk: %q", got)
	}
	if info, _ := os.Stat(file); info.Mode().Perm() != 0o600 {
		t.Fatalf("the file's mode was changed to %v", info.Mode().Perm())
	}
	// Saved again over the first version: it changed since, so it is refused.
	var refusal pageRefusal
	answer := pageCall(t, root, "fs_write", Input{"path": "notes.txt", "content": "third", "base": read.SHA256}, &refusal)
	if !answer.IsError || !refusal.Conflict {
		t.Fatalf("a stale save went through: %s", answer.Text)
	}
	if got, _ := os.ReadFile(file); string(got) != "second" {
		t.Fatalf("on disk: %q", got)
	}
}

func TestANewFileIsSavedWithNoBaseAndABinaryOneIsNotShown(t *testing.T) {
	root := t.TempDir()
	if answer := Run(context.Background(), root, "fs_write", Input{"path": "new/thing.md", "content": "# new", "base": ""}); answer.IsError {
		t.Fatal(answer.Text)
	}
	_ = os.WriteFile(filepath.Join(root, "logo.png"), []byte{0x89, 'P', 'N', 'G', 0, 1, 2}, 0o644)
	var read pageFile
	pageCall(t, root, "fs_read", Input{"path": "logo.png"}, &read)
	if !read.Binary || read.Content != "" {
		t.Fatalf("a binary file was sent as text: %+v", read)
	}
}
