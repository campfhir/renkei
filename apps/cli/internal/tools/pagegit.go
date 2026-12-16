package tools

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// The code pane's tools: what a chat in a local code space shows beside
// it, the same pane a repository's chat has (apps/web/lib/code/local/pane.ts
// answers its routes from these). Like the Files tab's tools (page.go)
// they answer JSON and keep to the space folder; the git ones run the
// person's own git, so a commit is theirs and a push goes with their own
// login, exactly as from a terminal there.

const (
	// diffChars bounds one diff's text; the counts still cover every file.
	diffChars        = 400_000
	diffMaxContext   = 50
	diffMaxUntracked = 200
)

type treeEntry struct {
	Path      string `json:"path"`
	Kind      string `json:"kind"`
	SizeBytes *int64 `json:"sizeBytes"`
	Ignored   bool   `json:"ignored"`
}

type diffFile struct {
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
	Status  string `json:"status"`
}

// gitState is the folder's git as the pane shows it, and as the CLI sends
// it after each burst of changes. Repo is false when the folder is not a
// git repository (or git is not installed): files, and nothing else.
type gitState struct {
	Repo     bool       `json:"repo"`
	Branch   string     `json:"branch"`
	Upstream string     `json:"upstream,omitempty"`
	Ahead    int        `json:"ahead"`
	Behind   int        `json:"behind"`
	Origin   string     `json:"origin,omitempty"`
	Head     string     `json:"head,omitempty"`
	Files    []diffFile `json:"files"`
}

func kindOf(mode fs.FileMode) string {
	switch {
	case mode.IsDir():
		return "dir"
	case mode&fs.ModeSymlink != 0:
		return "link"
	case mode.IsRegular():
		return "file"
	}
	return "other"
}

// pageTree lists one folder for the pane's tree: paths from the space
// folder, folders first, and which of them git ignores.
func pageTree(ctx context.Context, root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok {
		return refuse(pageRefusal{Error: "Only the space's own folders are listed."})
	}
	entries, err := os.ReadDir(at.abs)
	if err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	listed := []treeEntry{}
	for _, entry := range entries {
		if at.name == "" && entry.Name() == ".git" {
			continue
		}
		path := entry.Name()
		if at.name != "" {
			path = at.name + "/" + entry.Name()
		}
		item := treeEntry{Path: path, Kind: kindOf(entry.Type())}
		if info, err := entry.Info(); err == nil && item.Kind == "file" {
			size := info.Size()
			item.SizeBytes = &size
		}
		listed = append(listed, item)
	}
	g := git{ctx: ctx, root: root}
	if len(listed) > 0 && g.isRepo() {
		paths := make([]string, len(listed))
		for i, item := range listed {
			paths[i] = item.Path
		}
		ignored := map[string]bool{}
		checked := g.run(append([]string{"-c", "core.quotepath=off", "check-ignore", "--"}, paths...)...)
		for _, line := range strings.Split(checked.stdout, "\n") {
			ignored[strings.TrimSuffix(strings.TrimSpace(line), "/")] = true
		}
		for i := range listed {
			listed[i].Ignored = ignored[listed[i].Path]
		}
	}
	sort.Slice(listed, func(a, b int) bool {
		if (listed[a].Kind == "dir") != (listed[b].Kind == "dir") {
			return listed[a].Kind == "dir"
		}
		return listed[a].Path < listed[b].Path
	})
	return answerJSON(map[string]any{"path": at.name, "entries": listed})
}

// pageCreate makes a new empty file or folder; one already there is refused.
func pageCreate(root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok || at.name == "" {
		return refuse(pageRefusal{Error: "New files go inside the space's folder."})
	}
	if _, err := os.Lstat(at.abs); err == nil {
		return refuse(pageRefusal{Error: at.shown() + " already exists.", Exists: true})
	}
	kind := "file"
	if in.str("kind") == "dir" {
		kind = "dir"
		if err := os.MkdirAll(at.abs, 0o755); err != nil {
			return refuse(pageRefusal{Error: plain(err)})
		}
	} else {
		if err := os.MkdirAll(filepath.Dir(at.abs), 0o755); err != nil {
			return refuse(pageRefusal{Error: plain(err)})
		}
		file, err := os.OpenFile(at.abs, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err != nil {
			return refuse(pageRefusal{Error: plain(err)})
		}
		file.Close()
	}
	return answerJSON(map[string]any{"path": at.name, "created": true, "kind": kind})
}

// pageDelete removes a file, or a folder and all in it.
func pageDelete(root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok || at.name == "" {
		return refuse(pageRefusal{Error: "Only the space's own files are removed."})
	}
	if _, err := os.Lstat(at.abs); errors.Is(err, fs.ErrNotExist) {
		return refuse(pageRefusal{Error: "No such file or folder: " + at.shown(), Missing: true})
	}
	if err := os.RemoveAll(at.abs); err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	return answerJSON(map[string]any{"path": at.name, "deleted": true})
}

// pageMove renames or moves a file or folder; it never replaces one.
func pageMove(root string, in Input) Answer {
	from, okFrom := inside(root, in.str("from"))
	to, okTo := inside(root, in.str("to"))
	if !okFrom || !okTo || from.name == "" || to.name == "" {
		return refuse(pageRefusal{Error: "Files move only within the space's folder."})
	}
	if _, err := os.Lstat(from.abs); errors.Is(err, fs.ErrNotExist) {
		return refuse(pageRefusal{Error: "No such file or folder: " + from.shown(), Missing: true})
	}
	if _, err := os.Lstat(to.abs); err == nil {
		return refuse(pageRefusal{Error: to.shown() + " already exists.", Exists: true})
	}
	if err := os.MkdirAll(filepath.Dir(to.abs), 0o755); err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	if err := os.Rename(from.abs, to.abs); err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	return answerJSON(map[string]any{"from": from.name, "to": to.name})
}

func (g git) isRepo() bool {
	return g.run("rev-parse", "--is-inside-work-tree").ok()
}

// q runs git with paths unquoted, as the page shows them.
func (g git) q(args ...string) ran {
	return g.run(append([]string{"-c", "core.quotepath=off"}, args...)...)
}

// base is what the working tree is compared with: HEAD, or the empty tree
// in a repository with no commit yet.
func (g git) base() string {
	if g.run("rev-parse", "--verify", "--quiet", "HEAD").ok() {
		return "HEAD"
	}
	return "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
}

func (g git) branchName() string {
	branch := strings.TrimSpace(g.run("branch", "--show-current").stdout)
	if branch == "" {
		branch = strings.TrimSpace(g.run("rev-parse", "--short", "HEAD").stdout)
	}
	return branch
}

func count(text string) int {
	value, err := strconv.Atoi(text)
	if err != nil {
		return 0
	}
	return value
}

// changes is the working tree against HEAD, file by file, as the sandbox
// worker counts it for a repository's code pane (worker-sandbox gitDiff):
// tracked changes from numstat, their kind from name-status, and each
// untracked file as all additions.
func (g git) changes(scope []string) []diffFile {
	base := g.base()
	numstat := g.q(append([]string{"diff", "--numstat", base, "--"}, scope...)...)
	nameStatus := g.q(append([]string{"diff", "--name-status", base, "--"}, scope...)...)
	untracked := g.q(append([]string{"ls-files", "--others", "--exclude-standard", "--"}, scope...)...)
	kinds := map[string]string{}
	for _, line := range strings.Split(nameStatus.stdout, "\n") {
		fields := strings.Split(line, "\t")
		if len(fields) >= 2 && fields[0] != "" {
			kinds[fields[len(fields)-1]] = fields[0][:1]
		}
	}
	files := []diffFile{}
	for _, line := range strings.Split(numstat.stdout, "\n") {
		fields := strings.SplitN(line, "\t", 3)
		if len(fields) < 3 || fields[2] == "" {
			continue
		}
		status := "modified"
		switch kinds[fields[2]] {
		case "D":
			status = "deleted"
		case "A":
			status = "untracked"
		}
		files = append(files, diffFile{Path: fields[2], Added: count(fields[0]), Deleted: count(fields[1]), Status: status})
	}
	for at, path := range strings.Split(strings.TrimSpace(untracked.stdout), "\n") {
		if path == "" {
			continue
		}
		file := diffFile{Path: path, Status: "untracked"}
		if at < diffMaxUntracked {
			stat := g.q("diff", "--no-index", "--numstat", "--", os.DevNull, path)
			if fields := strings.SplitN(stat.stdout, "\t", 2); len(fields) == 2 {
				file.Added = count(fields[0])
			}
		}
		files = append(files, file)
	}
	return files
}

var aheadBehind = regexp.MustCompile(`^(\d+)\s+(\d+)$`)

func (g git) state() gitState {
	if !g.isRepo() {
		return gitState{Files: []diffFile{}}
	}
	state := gitState{Repo: true, Branch: g.branchName(), Files: g.changes([]string{"."})}
	state.Head = strings.TrimSpace(g.run("rev-parse", "--verify", "--quiet", "HEAD").stdout)
	if upstream := g.run("rev-parse", "--abbrev-ref", "@{upstream}"); upstream.ok() {
		state.Upstream = strings.TrimSpace(upstream.stdout)
		counted := g.run("rev-list", "--left-right", "--count", "HEAD...@{upstream}")
		if match := aheadBehind.FindStringSubmatch(strings.TrimSpace(counted.stdout)); match != nil {
			state.Ahead, state.Behind = count(match[1]), count(match[2])
		}
	}
	state.Origin = strings.TrimSpace(g.run("remote", "get-url", "origin").stdout)
	return state
}

// State is the folder's git now, for the CLI to send after its folder
// changes (cmd/renkei's watch).
func State(ctx context.Context, root string) any {
	return git{ctx: ctx, root: root}.state()
}

func pageGitState(ctx context.Context, root string) Answer {
	return answerJSON(git{ctx: ctx, root: root}.state())
}

// pageGitDiff is the working tree against HEAD as one unified diff with
// per-file counts; `paths` narrows it, `statOnly` answers the counts alone.
func pageGitDiff(ctx context.Context, root string, in Input) Answer {
	g := git{ctx: ctx, root: root}
	if !g.isRepo() {
		return answerJSON(map[string]any{"repo": false, "branch": "", "diff": "", "files": []diffFile{}, "truncated": false})
	}
	around := 3
	if asked, ok := in.num("context"); ok {
		around = max(0, min(asked, diffMaxContext))
	}
	scope := []string{}
	for _, path := range in.strs("paths") {
		at, ok := inside(root, path)
		if !ok {
			return refuse(pageRefusal{Error: "Only the space's own files are compared."})
		}
		if at.name != "" {
			scope = append(scope, at.name)
		}
	}
	if len(scope) == 0 {
		scope = []string{"."}
	}
	files := g.changes(scope)
	text := ""
	if !in.flag("statOnly") {
		unified := "-U" + strconv.Itoa(around)
		pieces := []string{g.q(append([]string{"diff", unified, g.base(), "--"}, scope...)...).stdout}
		shown := 0
		for _, file := range files {
			if file.Status != "untracked" || shown >= diffMaxUntracked {
				continue
			}
			shown++
			pieces = append(pieces, g.q("diff", "--no-index", unified, "--", os.DevNull, file.Path).stdout)
		}
		text = strings.Join(pieces, "")
	}
	truncated := len(text) > diffChars
	if truncated {
		text = text[:diffChars]
	}
	return answerJSON(map[string]any{"repo": true, "branch": g.branchName(), "diff": text, "files": files, "truncated": truncated})
}

// pageGitCommit commits the named paths (or everything changed) as the
// person's own git config says who they are, on a new branch if asked.
func pageGitCommit(ctx context.Context, root string, in Input) Answer {
	g := git{ctx: ctx, root: root}
	if !g.isRepo() {
		return refuse(pageRefusal{Error: "This folder is not a git repository."})
	}
	message := strings.TrimSpace(in.str("message"))
	if message == "" {
		return refuse(pageRefusal{Error: "Write a commit message."})
	}
	if in.str("newBranch") != "" {
		branch, ok := name(in.str("newBranch"))
		if !ok {
			return refuse(pageRefusal{Error: "That is not a branch name."})
		}
		if switched := g.run("switch", "-c", branch); !switched.ok() {
			return refuse(pageRefusal{Error: gitSaid(switched)})
		}
	}
	add := []string{"add", "-A"}
	if paths := in.strs("paths"); len(paths) > 0 {
		add = []string{"add", "-A", "--"}
		for _, path := range paths {
			at, ok := inside(root, path)
			if !ok || at.name == "" {
				return refuse(pageRefusal{Error: "Only the space's own files are committed."})
			}
			add = append(add, at.name)
		}
	}
	if added := g.run(add...); !added.ok() {
		return refuse(pageRefusal{Error: gitSaid(added)})
	}
	if committed := g.run("commit", "-m", message); !committed.ok() {
		return refuse(pageRefusal{Error: gitSaid(committed)})
	}
	sha := strings.TrimSpace(g.run("rev-parse", "HEAD").stdout)
	subject, _, _ := strings.Cut(message, "\n")
	return answerJSON(map[string]any{"branch": g.branchName(), "sha": sha, "subject": subject})
}

// pageGitPush pushes the current branch to origin with the person's own
// login (their SSH key or credential helper), setting its upstream the
// first time. Never forced.
func pageGitPush(ctx context.Context, root string, in Input) Answer {
	g := git{ctx: ctx, root: root}
	if !g.isRepo() {
		return refuse(pageRefusal{Error: "This folder is not a git repository."})
	}
	if !g.run("remote", "get-url", "origin").ok() {
		return refuse(pageRefusal{Error: "This repository has no remote named origin to push to."})
	}
	branch := g.branchName()
	remoteBranch := branch
	if in.str("branch") != "" {
		named, ok := name(in.str("branch"))
		if !ok {
			return refuse(pageRefusal{Error: "That is not a branch name."})
		}
		remoteBranch = named
	}
	pushed := g.remote("push", "--set-upstream", "origin", "HEAD:"+remoteBranch)
	if !pushed.ok() {
		return refuse(pageRefusal{Error: gitSaid(pushed)})
	}
	return answerJSON(map[string]any{
		"branch": branch, "remoteBranch": remoteBranch, "forced": false,
		"output": strings.TrimSpace(trimEnd(pushed.stdout) + "\n" + trimEnd(pushed.stderr)),
	})
}

// gitSaid is what git said when it refused, for the page to show.
func gitSaid(r ran) string {
	switch {
	case r.stopped:
		return "Stopped before git finished."
	case r.timedOut:
		return "git did not finish in time and was stopped."
	}
	text := strings.TrimSpace(trimEnd(r.stderr) + "\n" + trimEnd(r.stdout))
	if text == "" {
		return "git refused without saying why."
	}
	return clip(text, 4_000)
}
