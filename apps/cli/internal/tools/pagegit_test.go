package tools

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func gitIn(t *testing.T, root string, args ...string) string {
	t.Helper()
	out := runProcess(context.Background(), root, time.Minute, "git", args...)
	if !out.ok() {
		t.Fatalf("git %v: %s", args, out.stderr)
	}
	return strings.TrimSpace(out.stdout)
}

// emptyRepo is a repository with nothing in it yet, as the person's own git sets it up.
func emptyRepo(t *testing.T) string {
	t.Helper()
	gitRepo(t) // skips where there is no git
	root := t.TempDir()
	gitIn(t, root, "init", "-q", "-b", "main")
	gitIn(t, root, "config", "user.email", "ada@example.com")
	gitIn(t, root, "config", "user.name", "Ada")
	gitIn(t, root, "config", "commit.gpgsign", "false")
	return root
}

func TestTheTreeListsPathsFromTheFolderAndWhatGitIgnores(t *testing.T) {
	root := emptyRepo(t)
	put(t, filepath.Join(root, ".gitignore"), "dist/\n")
	put(t, filepath.Join(root, "src", "index.ts"), "export {};\n")
	put(t, filepath.Join(root, "dist", "out.js"), "x")
	var top struct {
		Path    string
		Entries []treeEntry
	}
	pageCall(t, root, "fs_tree", Input{"path": ""}, &top)
	got := []string{}
	for _, entry := range top.Entries {
		mark := entry.Kind
		if entry.Ignored {
			mark += ",ignored"
		}
		got = append(got, entry.Path+":"+mark)
	}
	if strings.Join(got, " ") != "dist:dir,ignored src:dir .gitignore:file" {
		t.Fatalf("listed %v", got)
	}
	var inner struct{ Entries []treeEntry }
	pageCall(t, root, "fs_tree", Input{"path": "src"}, &inner)
	if len(inner.Entries) != 1 || inner.Entries[0].Path != "src/index.ts" || *inner.Entries[0].SizeBytes != 11 {
		t.Fatalf("listed %+v", inner.Entries)
	}
}

func TestFilesAreMadeMovedAndRemovedButNeverOverOneThatIsThere(t *testing.T) {
	root := t.TempDir()
	if answer := pageCall(t, root, "fs_create", Input{"path": "a/b.txt"}, nil); answer.IsError {
		t.Fatalf("not made: %s", answer.Text)
	}
	var again pageRefusal
	pageCall(t, root, "fs_create", Input{"path": "a/b.txt"}, &again)
	if !again.Exists {
		t.Fatalf("made twice: %+v", again)
	}
	put(t, filepath.Join(root, "c.txt"), "c")
	var onto pageRefusal
	pageCall(t, root, "fs_move", Input{"from": "c.txt", "to": "a/b.txt"}, &onto)
	if !onto.Exists {
		t.Fatalf("moved over a file: %+v", onto)
	}
	if answer := pageCall(t, root, "fs_move", Input{"from": "a", "to": "d/a"}, nil); answer.IsError {
		t.Fatalf("not moved: %s", answer.Text)
	}
	if _, err := os.Stat(filepath.Join(root, "d", "a", "b.txt")); err != nil {
		t.Fatalf("not where it was moved: %v", err)
	}
	if answer := pageCall(t, root, "fs_delete", Input{"path": "d"}, nil); answer.IsError {
		t.Fatalf("not removed: %s", answer.Text)
	}
	var gone pageRefusal
	pageCall(t, root, "fs_delete", Input{"path": "d"}, &gone)
	if !gone.Missing {
		t.Fatalf("removed twice: %+v", gone)
	}
	for _, path := range []string{"", ".git", "../x"} {
		if answer := Run(context.Background(), root, "fs_delete", Input{"path": path}); !answer.IsError {
			t.Errorf("%q was removed", path)
		}
	}
}

func TestAFolderWithNoRepositoryHasFilesAndNoGit(t *testing.T) {
	root := t.TempDir()
	var state gitState
	pageCall(t, root, "git_state", Input{}, &state)
	if state.Repo || len(state.Files) != 0 {
		t.Fatalf("state %+v", state)
	}
	var refused pageRefusal
	pageCall(t, root, "git_commit", Input{"message": "x"}, &refused)
	if !strings.Contains(refused.Error, "not a git repository") {
		t.Fatalf("committed: %+v", refused)
	}
}

func TestTheStateCountsChangesAsTheRepositorysPaneDoes(t *testing.T) {
	root := emptyRepo(t)
	// Before the first commit everything is new, against the empty tree.
	put(t, filepath.Join(root, "README.md"), "one\ntwo\n")
	var fresh gitState
	pageCall(t, root, "git_state", Input{}, &fresh)
	if !fresh.Repo || fresh.Branch != "main" || len(fresh.Files) != 1 || fresh.Files[0] != (diffFile{"README.md", 2, 0, "untracked"}) {
		t.Fatalf("fresh %+v", fresh)
	}
	gitIn(t, root, "add", "-A")
	gitIn(t, root, "commit", "-qm", "first")
	put(t, filepath.Join(root, "README.md"), "one\n2\nthree\n")
	put(t, filepath.Join(root, "new.txt"), "a\nb\nc\n")
	var state gitState
	pageCall(t, root, "git_state", Input{}, &state)
	want := []diffFile{{"README.md", 2, 1, "modified"}, {"new.txt", 3, 0, "untracked"}}
	if len(state.Files) != 2 || state.Files[0] != want[0] || state.Files[1] != want[1] || state.Head == "" {
		t.Fatalf("state %+v", state)
	}
	var diff struct {
		Repo  bool
		Diff  string
		Files []diffFile
	}
	pageCall(t, root, "git_diff", Input{"paths": []any{"new.txt"}}, &diff)
	if !diff.Repo || len(diff.Files) != 1 || !strings.Contains(diff.Diff, "+++ b/new.txt") || strings.Contains(diff.Diff, "README") {
		t.Fatalf("diff %+v", diff)
	}
	var stat struct {
		Diff  string
		Files []diffFile
	}
	pageCall(t, root, "git_diff", Input{"statOnly": true}, &stat)
	if stat.Diff != "" || len(stat.Files) != 2 {
		t.Fatalf("stat %+v", stat)
	}
}

func TestACommitIsTheirsAndAPushGoesToOriginAsTheyWouldFromATerminal(t *testing.T) {
	root := emptyRepo(t)
	remote := t.TempDir()
	gitIn(t, remote, "init", "-q", "--bare", "-b", "main")
	gitIn(t, root, "remote", "add", "origin", remote)
	put(t, filepath.Join(root, "a.txt"), "a\n")
	put(t, filepath.Join(root, "b.txt"), "b\n")

	var committed struct{ Branch, Sha, Subject string }
	if answer := pageCall(t, root, "git_commit", Input{"message": "Add a\n\nOnly a.", "paths": []any{"a.txt"}}, &committed); answer.IsError {
		t.Fatalf("not committed: %s", answer.Text)
	}
	if committed.Branch != "main" || committed.Subject != "Add a" || committed.Sha != gitIn(t, root, "rev-parse", "HEAD") {
		t.Fatalf("committed %+v", committed)
	}
	if author := gitIn(t, root, "log", "-1", "--format=%an <%ae>"); author != "Ada <ada@example.com>" {
		t.Fatalf("author %s", author)
	}
	var state gitState
	pageCall(t, root, "git_state", Input{}, &state)
	if len(state.Files) != 1 || state.Files[0].Path != "b.txt" || state.Origin != remote || state.Upstream != "" {
		t.Fatalf("state %+v", state)
	}

	var pushed struct {
		Branch, RemoteBranch string
		Forced               bool
	}
	if answer := pageCall(t, root, "git_push", Input{}, &pushed); answer.IsError {
		t.Fatalf("not pushed: %s", answer.Text)
	}
	if pushed.Branch != "main" || pushed.RemoteBranch != "main" || pushed.Forced {
		t.Fatalf("pushed %+v", pushed)
	}
	if there := gitIn(t, remote, "rev-parse", "main"); there != committed.Sha {
		t.Fatalf("origin has %s", there)
	}
	put(t, filepath.Join(root, "a.txt"), "a\nmore\n")
	pageCall(t, root, "git_commit", Input{"message": "More"}, nil)
	pageCall(t, root, "git_state", Input{}, &state)
	if state.Upstream != "origin/main" || state.Ahead != 1 || state.Behind != 0 || len(state.Files) != 0 {
		t.Fatalf("after %+v", state)
	}
	var refused pageRefusal
	pageCall(t, root, "git_push", Input{"branch": "--force"}, &refused)
	if refused.Error == "" {
		t.Fatal("a branch read as an option")
	}
}
