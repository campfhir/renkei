package tools

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// project is a folder with a few files in it, beside a sibling folder
// that is not part of it.
func project(t *testing.T) (root, outside string) {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root, outside = filepath.Join(base, "project"), filepath.Join(base, "elsewhere")
	put(t, filepath.Join(root, "README.md"), "# Demo\n\nhello world\n")
	put(t, filepath.Join(root, "src", "main.go"), "package main\n\nfunc main() {}\n")
	put(t, filepath.Join(root, "src", "util", "strings.go"), "package util\n// hello helper\n")
	put(t, filepath.Join(outside, "notes.txt"), "outside the project\n")
	return root, outside
}

func put(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func call(t *testing.T, root, tool string, in Input) Answer {
	t.Helper()
	return Run(context.Background(), root, tool, in)
}

func succeeds(t *testing.T, answer Answer) string {
	t.Helper()
	if answer.IsError {
		t.Fatalf("failed: %s", answer.Text)
	}
	return answer.Text
}

func fails(t *testing.T, answer Answer, saying string) {
	t.Helper()
	if !answer.IsError || !strings.Contains(answer.Text, saying) {
		t.Fatalf("want a failure saying %q, got %+v", saying, answer)
	}
}

func TestLsListsAFolderWithSizes(t *testing.T) {
	root, _ := project(t)
	if got := succeeds(t, call(t, root, "code_ls", Input{})); got != "README.md (1 KB)\nsrc/" {
		t.Fatalf("got %q", got)
	}
	if got := succeeds(t, call(t, root, "code_ls", Input{"path": "src"})); got != "src/main.go (1 KB)\nsrc/util/" {
		t.Fatalf("got %q", got)
	}
}

func TestReadNumbersLinesAndTakesAWindow(t *testing.T) {
	root, _ := project(t)
	got := succeeds(t, call(t, root, "code_read_file", Input{"path": "README.md"}))
	if got != "README.md — lines 1-4 of 4 (1 KB)\n1\t# Demo\n2\t\n3\thello world\n4\t" {
		t.Fatalf("got %q", got)
	}
	got = succeeds(t, call(t, root, "code_read_file", Input{"path": "README.md", "startLine": 3.0, "maxLines": 1.0}))
	if got != "README.md — lines 3-3 of 4 (1 KB)\n3\thello world" {
		t.Fatalf("got %q", got)
	}
	fails(t, call(t, root, "code_read_file", Input{"path": "README.md", "startLine": 9.0}), "there is no line 9")
}

func TestWriteEditMoveDelete(t *testing.T) {
	root, _ := project(t)
	if got := succeeds(t, call(t, root, "code_write_file", Input{"path": "docs/a.txt", "content": "one two one"})); got != "Created docs/a.txt (1 KB)." {
		t.Fatalf("got %q", got)
	}
	if got := succeeds(t, call(t, root, "code_write_file", Input{"path": "docs/a.txt", "content": "one two one"})); got != "Replaced docs/a.txt (1 KB)." {
		t.Fatalf("got %q", got)
	}
	fails(t, call(t, root, "code_edit_file", Input{"path": "docs/a.txt", "oldText": "one", "newText": "1"}), "occurs 2 times")
	fails(t, call(t, root, "code_edit_file", Input{"path": "docs/a.txt", "oldText": "nine", "newText": "9"}), "does not occur")
	if got := succeeds(t, call(t, root, "code_edit_file", Input{"path": "docs/a.txt", "oldText": "one", "newText": "1", "replaceAll": true})); got != "Edited docs/a.txt (2 replacements)." {
		t.Fatalf("got %q", got)
	}
	if got := succeeds(t, call(t, root, "code_move_file", Input{"from": "docs/a.txt", "to": "docs/b/c.txt"})); got != "Moved docs/a.txt to docs/b/c.txt." {
		t.Fatalf("got %q", got)
	}
	if content, _ := os.ReadFile(filepath.Join(root, "docs", "b", "c.txt")); string(content) != "1 two 1" {
		t.Fatalf("content %q", content)
	}
	if got := succeeds(t, call(t, root, "code_delete_file", Input{"path": "docs"})); got != "Deleted docs." {
		t.Fatalf("got %q", got)
	}
	fails(t, call(t, root, "code_delete_file", Input{"path": "docs"}), "does not exist")
}

func TestAnEditedScriptStaysExecutable(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("no executable bit")
	}
	root, _ := project(t)
	script := filepath.Join(root, "run.sh")
	put(t, script, "echo one\n")
	if err := os.Chmod(script, 0o755); err != nil {
		t.Fatal(err)
	}
	succeeds(t, call(t, root, "code_edit_file", Input{"path": "run.sh", "oldText": "one", "newText": "two"}))
	if info, _ := os.Stat(script); info.Mode().Perm() != 0o755 {
		t.Fatalf("mode %v", info.Mode().Perm())
	}
}

// Nothing holds a tool inside the project folder: the model is guided to
// stay there, and can leave when the work calls for it.
func TestPathsMayLeaveTheProjectFolder(t *testing.T) {
	root, outside := project(t)
	got := succeeds(t, call(t, root, "code_read_file", Input{"path": "../elsewhere/notes.txt"}))
	absolute := filepath.Join(outside, "notes.txt")
	if !strings.HasPrefix(got, absolute+" — lines 1-2 of 2") {
		t.Fatalf("got %q", got)
	}
	if got := succeeds(t, call(t, root, "code_write_file", Input{"path": absolute, "content": "changed"})); got != "Replaced "+absolute+" (1 KB)." {
		t.Fatalf("got %q", got)
	}
	if got := succeeds(t, call(t, root, "code_ls", Input{"path": ".."})); !strings.Contains(got, filepath.Join(filepath.Dir(root), "elsewhere")+"/") {
		t.Fatalf("got %q", got)
	}
}

func TestTheProjectFolderAndItsGitFolderAreNotRemovedOrWrittenByHand(t *testing.T) {
	root, _ := project(t)
	fails(t, call(t, root, "code_delete_file", Input{"path": "."}), "the project folder itself")
	fails(t, call(t, root, "code_write_file", Input{"path": ".git/config", "content": "x"}), "Nothing under .git")
	fails(t, call(t, root, "code_move_file", Input{"from": "README.md", "to": ".git/README.md"}), "Nothing under .git")
}

func TestFindMatchesGlobsAtAnyDepth(t *testing.T) {
	root, _ := project(t)
	for glob, want := range map[string]string{
		"":             "README.md\nsrc/main.go\nsrc/util/strings.go",
		"*.go":         "src/main.go\nsrc/util/strings.go",
		"src/*.go":     "src/main.go",
		"src/**/*.go":  "src/main.go\nsrc/util/strings.go",
		"**/*.{md,go}": "README.md\nsrc/main.go\nsrc/util/strings.go",
		"*.rs":         "No files match.",
	} {
		if got := succeeds(t, call(t, root, "code_find", Input{"glob": glob})); got != want {
			t.Errorf("glob %q: got %q", glob, got)
		}
	}
}

func TestTheBuiltInSearchFindsLinesWithTheirNumbers(t *testing.T) {
	root, _ := project(t)
	found, err := search(context.Background(), root, Input{"pattern": "HELLO", "caseInsensitive": true}, locate(root, ""), grepMax)
	if err != nil || strings.Join(found, "\n") != "README.md:3: hello world\nsrc/util/strings.go:2: // hello helper" {
		t.Fatalf("got %q, %v", found, err)
	}
	found, _ = search(context.Background(), root, Input{"pattern": "hello", "glob": "*.go"}, locate(root, "src"), grepMax)
	if strings.Join(found, "\n") != "src/util/strings.go:2: // hello helper" {
		t.Fatalf("got %q", found)
	}
	found, _ = search(context.Background(), root, Input{"pattern": "a.c", "fixedStrings": true}, locate(root, ""), grepMax)
	if len(found) != 0 {
		t.Fatalf("got %q", found)
	}
	if got := succeeds(t, call(t, root, "code_grep", Input{"pattern": "hello world"})); got != "README.md:3: hello world" {
		t.Fatalf("got %q", got)
	}
}

func TestRunAnswersTheExitCodeAndBothStreams(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("a POSIX shell command")
	}
	root, _ := project(t)
	answer := call(t, root, "code_run", Input{"command": "echo out; echo err >&2; exit 3"})
	if !answer.IsError || !strings.HasPrefix(answer.Text, "exit 3 (") ||
		!strings.Contains(answer.Text, "--- stdout ---\nout\n--- stderr ---\nerr") {
		t.Fatalf("got %+v", answer)
	}
	got := succeeds(t, call(t, root, "code_run", Input{"command": "pwd"}))
	if !strings.Contains(got, "exit 0 (") || !strings.Contains(got, root) {
		t.Fatalf("got %q", got)
	}
}

func TestRunKillsWhatOutlivesItsTimeOrIsStopped(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("a POSIX shell command")
	}
	root, _ := project(t)
	begun := time.Now()
	timedOut := call(t, root, "code_run", Input{"command": "sleep 30 & sleep 30", "timeoutSeconds": 1.0})
	fails(t, timedOut, "TIMED OUT after 1s")

	ctx, stop := context.WithCancel(context.Background())
	time.AfterFunc(200*time.Millisecond, stop)
	fails(t, Run(ctx, root, "code_run", Input{"command": "sleep 30"}), "STOPPED")
	if took := time.Since(begun); took > 10*time.Second {
		t.Fatalf("took %s", took)
	}
}

func TestAToolThisCliDoesNotKnowSaysSo(t *testing.T) {
	root, _ := project(t)
	fails(t, call(t, root, "code_teleport", Input{}), "does not know the tool code_teleport")
}

func gitRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git on this machine")
	}
	root, _ := project(t)
	for _, args := range [][]string{
		{"init", "-q", "-b", "main"},
		{"config", "user.email", "ada@example.com"},
		{"config", "user.name", "Ada"},
		{"config", "commit.gpgsign", "false"},
	} {
		if out := runProcess(context.Background(), root, time.Minute, "git", args...); !out.ok() {
			t.Fatalf("git %v: %s", args, out.stderr)
		}
	}
	return root
}

func TestGitToolsWorkInThePersonsRepository(t *testing.T) {
	root := gitRepo(t)
	if got := succeeds(t, call(t, root, "code_git_commit", Input{"message": "first"})); !strings.Contains(got, "first") {
		t.Fatalf("got %q", got)
	}
	put(t, filepath.Join(root, "new.txt"), "new\n")
	got := succeeds(t, call(t, root, "code_git_status", Input{}))
	if !strings.Contains(got, "Branch: main") || !strings.Contains(got, "?? new.txt") {
		t.Fatalf("got %q", got)
	}
	// Listing is the default; only an explicit false removes.
	if got := succeeds(t, call(t, root, "code_git_clean", Input{})); !strings.Contains(got, "Would remove new.txt") {
		t.Fatalf("got %q", got)
	}
	succeeds(t, call(t, root, "code_git_clean", Input{"dryRun": false}))
	if _, err := os.Stat(filepath.Join(root, "new.txt")); err == nil {
		t.Fatal("new.txt is still there")
	}
	succeeds(t, call(t, root, "code_git_branch", Input{"action": "switch", "name": "topic", "create": true}))
	if got := succeeds(t, call(t, root, "code_git_log", Input{"max": 5.0})); !strings.Contains(got, "first") {
		t.Fatalf("got %q", got)
	}
}

func TestGitNeverReadsAValueAsAnOption(t *testing.T) {
	root := gitRepo(t)
	fails(t, call(t, root, "code_git_branch", Input{"action": "create", "name": "--force"}), "Name the branch")
	fails(t, call(t, root, "code_git_log", Input{"ref": "--output=/tmp/x"}), "not a revision")
	fails(t, call(t, root, "code_git_merge", Input{"action": "start", "ref": "-X"}), "what to merge in")
}

func TestGitToolsSayWhenTheFolderIsNotARepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git on this machine")
	}
	root, _ := project(t)
	fails(t, call(t, root, "code_git_status", Input{}), "not a git repository")
}
