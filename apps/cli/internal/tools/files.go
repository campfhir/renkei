package tools

import (
	"bytes"
	"context"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	findMax          = 500
	grepMax          = 200
	readDefaultChars = 60_000
	readMaxChars     = 200_000
	writeMaxChars    = 1_000_000
	// A file larger than this is not searched by the built-in search.
	grepFileMaxBytes = 2_000_000
	grepLineChars    = 400
)

func ls(root string, in Input) Answer {
	at := locate(root, in.str("path"))
	entries, err := os.ReadDir(at.abs)
	if err != nil {
		return failed("%s", plain(err))
	}
	if len(entries) == 0 {
		return done("%s is empty.", at.shown())
	}
	lines := make([]string, 0, len(entries))
	for _, entry := range entries {
		path := entry.Name()
		if at.name != "" {
			path = at.name + "/" + entry.Name()
		}
		info, err := entry.Info()
		switch {
		case entry.IsDir():
			lines = append(lines, path+"/")
		case entry.Type()&fs.ModeSymlink != 0:
			lines = append(lines, path+" (link)")
		case err != nil || !entry.Type().IsRegular():
			lines = append(lines, path+" (other)")
		default:
			lines = append(lines, fmt.Sprintf("%s (%s)", path, sizeOf(info.Size())))
		}
	}
	return done("%s", strings.Join(lines, "\n"))
}

// projectFiles lists every file of the project, relative to its root. In
// a git repository git says which (tracked, and untracked but not
// ignored), so .gitignore is honoured exactly as the project means it;
// elsewhere the tree is walked, leaving out .git and node_modules.
func projectFiles(ctx context.Context, root string) ([]string, error) {
	listed := runProcess(ctx, root, 30*time.Second,
		"git", "ls-files", "--cached", "--others", "--exclude-standard", "-z")
	var files []string
	if listed.ok() {
		for _, path := range strings.Split(listed.stdout, "\x00") {
			if path != "" {
				files = append(files, path)
			}
		}
		sort.Strings(files)
		return files, nil
	}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil // An unreadable corner of the tree is skipped, not fatal.
		}
		if entry.IsDir() && (entry.Name() == ".git" || entry.Name() == "node_modules") {
			return filepath.SkipDir
		}
		if entry.Type().IsRegular() {
			rel, _ := filepath.Rel(root, path)
			files = append(files, filepath.ToSlash(rel))
		}
		return ctx.Err()
	})
	sort.Strings(files)
	return files, err
}

func find(ctx context.Context, root string, in Input) Answer {
	limit := findMax
	if asked, ok := in.num("max"); ok && asked > 0 {
		limit = min(asked, findMax)
	}
	files, err := projectFiles(ctx, root)
	if err != nil {
		return failed("%s", plain(err))
	}
	if glob := in.str("glob"); glob != "" {
		pattern, err := globPattern(glob)
		if err != nil {
			return failed("That glob cannot be read: %s", err)
		}
		files = keep(files, pattern.MatchString)
	}
	if len(files) == 0 {
		return done("No files match.")
	}
	if len(files) > limit {
		return done("%s\n\n(more matched — narrow the glob)", strings.Join(files[:limit], "\n"))
	}
	return done("%s", strings.Join(files, "\n"))
}

func keep(items []string, wanted func(string) bool) []string {
	var kept []string
	for _, item := range items {
		if wanted(item) {
			kept = append(kept, item)
		}
	}
	return kept
}

var grepLine = regexp.MustCompile(`^([^:]+):(\d+):`)

// ripgrep searches with rg when the machine has it: its syntax is the one
// the tool promises. ok is false when it could not answer (not installed,
// a pattern it refuses), and the built-in search takes over.
func ripgrep(ctx context.Context, root string, in Input, under string) (matches []string, ok bool) {
	args := []string{"--line-number", "--no-heading", "--color", "never", "--max-columns", "400"}
	if in.flag("caseInsensitive") {
		args = append(args, "-i")
	}
	if in.flag("fixedStrings") {
		args = append(args, "-F")
	}
	if glob := in.str("glob"); glob != "" {
		args = append(args, "-g", glob)
	}
	if under == "" {
		under = "."
	}
	found := runProcess(ctx, root, time.Minute, "rg", append(args, "-e", in.str("pattern"), "--", under)...)
	// 1 is "no matches".
	if !found.started || (found.exitCode != 0 && found.exitCode != 1) {
		return nil, false
	}
	for _, line := range strings.Split(found.stdout, "\n") {
		if line != "" {
			line = strings.TrimPrefix(filepath.ToSlash(line), "./")
			matches = append(matches, grepLine.ReplaceAllString(line, "$1:$2: "))
		}
	}
	return matches, true
}

// search is the built-in search, for a machine without ripgrep: Go's
// regular expressions over the project's text files.
func search(ctx context.Context, root string, in Input, under place, limit int) ([]string, error) {
	source := in.str("pattern")
	if in.flag("fixedStrings") {
		source = regexp.QuoteMeta(source)
	}
	if in.flag("caseInsensitive") {
		source = "(?i)" + source
	}
	pattern, err := regexp.Compile(source)
	if err != nil {
		return nil, fmt.Errorf("that pattern is not a regular expression this machine can run: %w", err)
	}
	glob := regexp.MustCompile("")
	if text := in.str("glob"); text != "" {
		if glob, err = globPattern(text); err != nil {
			return nil, fmt.Errorf("that glob cannot be read: %w", err)
		}
	}
	// A place outside the project is searched as a tree of its own.
	base, prefix := root, under.name
	if filepath.IsAbs(under.name) {
		base, prefix = under.abs, ""
	}
	files, err := projectFiles(ctx, base)
	if err != nil {
		return nil, err
	}
	var found []string
	for _, path := range files {
		if len(found) > limit || ctx.Err() != nil {
			break
		}
		inside := prefix == "" || path == prefix || strings.HasPrefix(path, prefix+"/")
		if !inside || !glob.MatchString(path) {
			continue
		}
		abs := filepath.Join(base, filepath.FromSlash(path))
		if info, err := os.Stat(abs); err != nil || info.Size() > grepFileMaxBytes {
			continue
		}
		content, err := os.ReadFile(abs)
		if err != nil || bytes.IndexByte(content, 0) >= 0 {
			continue
		}
		shown := locate(root, abs).name
		for number, line := range strings.Split(string(content), "\n") {
			if pattern.MatchString(line) {
				if len(line) > grepLineChars {
					line = line[:grepLineChars]
				}
				found = append(found, fmt.Sprintf("%s:%d: %s", shown, number+1, line))
			}
		}
	}
	return found, nil
}

func grep(ctx context.Context, root string, in Input) Answer {
	if in.str("pattern") == "" {
		return failed("A search needs a pattern.")
	}
	limit := grepMax
	if asked, ok := in.num("max"); ok && asked > 0 {
		limit = min(asked, grepMax)
	}
	under := locate(root, in.str("path"))
	found, ok := ripgrep(ctx, root, in, under.name)
	if !ok {
		var err error
		if found, err = search(ctx, root, in, under, limit); err != nil {
			return failed("%s", plain(err))
		}
	}
	if len(found) == 0 {
		return done("No matches.")
	}
	if len(found) > limit {
		return done("%s\n\n(more matched — narrow the pattern, path or glob)",
			strings.Join(found[:limit], "\n"))
	}
	return done("%s", strings.Join(found, "\n"))
}

// numbered puts each line behind its number: the form an edit is aimed
// from.
func numbered(lines []string, first int) string {
	width := len(fmt.Sprint(first + len(lines)))
	out := make([]string, len(lines))
	for i, line := range lines {
		out[i] = fmt.Sprintf("%*d\t%s", width, first+i, line)
	}
	return strings.Join(out, "\n")
}

func read(root string, in Input) Answer {
	at := locate(root, in.str("path"))
	content, err := os.ReadFile(at.abs)
	if err != nil {
		return failed("%s", plain(err))
	}
	if bytes.IndexByte(content[:min(len(content), 8000)], 0) >= 0 {
		return failed("%s is a binary file (%s); it is not read as text.",
			at.shown(), sizeOf(int64(len(content))))
	}
	lines := strings.Split(string(content), "\n")
	first := 1
	if asked, ok := in.num("startLine"); ok && asked > 1 {
		first = asked
	}
	if first > len(lines) {
		return failed("%s has %s; there is no line %d.", at.shown(), plural(len(lines), "line"), first)
	}
	last := len(lines)
	if asked, ok := in.num("maxLines"); ok && asked > 0 {
		last = min(first-1+asked, len(lines))
	}
	maxChars := readDefaultChars
	if asked, ok := in.num("maxChars"); ok && asked > 0 {
		maxChars = min(asked, readMaxChars)
	}
	body := numbered(lines[first-1:last], first)
	note := ""
	if len(body) > maxChars {
		body = body[:maxChars]
		last = first + strings.Count(body, "\n")
		note = fmt.Sprintf(" — cut at %d characters; continue with startLine %d", maxChars, last)
	}
	return done("%s — lines %d-%d of %d (%s)%s\n%s",
		at.shown(), first, last, len(lines), sizeOf(int64(len(content))), note, body)
}

func write(root string, in Input) Answer {
	at := locate(root, in.str("path"))
	if at.inGit() {
		return failed("Nothing under .git is written by hand.")
	}
	content := in.str("content")
	if len(content) > writeMaxChars {
		return failed("At most %d characters.", writeMaxChars)
	}
	verb := "Created"
	if info, err := os.Stat(at.abs); err == nil {
		if info.IsDir() {
			return failed("%s is a directory.", at.shown())
		}
		verb = "Replaced"
	}
	if err := os.MkdirAll(filepath.Dir(at.abs), 0o755); err != nil {
		return failed("%s", plain(err))
	}
	if err := os.WriteFile(at.abs, []byte(content), 0o644); err != nil {
		return failed("%s", plain(err))
	}
	return done("%s %s (%s).", verb, at.shown(), sizeOf(int64(len(content))))
}

func edit(root string, in Input) Answer {
	at := locate(root, in.str("path"))
	if at.inGit() {
		return failed("Nothing under .git is written by hand.")
	}
	oldText, newText := in.str("oldText"), in.str("newText")
	if oldText == "" {
		return failed("oldText is empty.")
	}
	info, err := os.Stat(at.abs)
	if err != nil {
		return failed("%s", plain(err))
	}
	content, err := os.ReadFile(at.abs)
	if err != nil {
		return failed("%s", plain(err))
	}
	text := string(content)
	occurrences := strings.Count(text, oldText)
	switch {
	case occurrences == 0:
		return failed("oldText does not occur in %s. Whitespace and indentation must match exactly; read the file again.", at.shown())
	case occurrences > 1 && !in.flag("replaceAll"):
		return failed("oldText occurs %d times in %s. Include more surrounding lines to make it unique, or pass replaceAll.", occurrences, at.shown())
	}
	// The file keeps its mode: an edited script stays executable.
	if err := os.WriteFile(at.abs, []byte(strings.ReplaceAll(text, oldText, newText)), info.Mode().Perm()); err != nil {
		return failed("%s", plain(err))
	}
	return done("Edited %s (%s).", at.shown(), plural(occurrences, "replacement"))
}

func remove(root string, in Input) Answer {
	at := locate(root, in.str("path"))
	switch {
	case at.name == "":
		return failed("That is the project folder itself.")
	case at.inGit():
		return failed("Nothing under .git is removed by hand.")
	}
	if _, err := os.Lstat(at.abs); err != nil {
		return failed("%s does not exist.", at.shown())
	}
	if err := os.RemoveAll(at.abs); err != nil {
		return failed("%s", plain(err))
	}
	return done("Deleted %s.", at.shown())
}

func move(root string, in Input) Answer {
	from, to := locate(root, in.str("from")), locate(root, in.str("to"))
	switch {
	case from.name == "" || to.name == "":
		return failed("That is the project folder itself.")
	case from.inGit() || to.inGit():
		return failed("Nothing under .git is moved by hand.")
	}
	if _, err := os.Lstat(from.abs); err != nil {
		return failed("%s does not exist.", from.shown())
	}
	if _, err := os.Lstat(to.abs); err == nil {
		return failed("%s already exists.", to.shown())
	}
	if err := os.MkdirAll(filepath.Dir(to.abs), 0o755); err != nil {
		return failed("%s", plain(err))
	}
	if err := os.Rename(from.abs, to.abs); err != nil {
		return failed("%s", plain(err))
	}
	return done("Moved %s to %s.", from.shown(), to.shown())
}

// plain is an error as the model should read it: what went wrong, without
// Go's "open /abs/path:" prefix repeated around it.
func plain(err error) string {
	var pathErr *fs.PathError
	if asPathError(err, &pathErr) {
		return fmt.Sprintf("%s: %s", pathErr.Path, pathErr.Err)
	}
	return err.Error()
}
