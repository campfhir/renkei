package tools

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
)

// The git tools, run with the person's own git in the project folder:
// their remotes, their logins, their hooks. Each takes the input the same
// tool takes in a code project on the sandbox and answers what git said.
//
// Arguments are passed to git as arguments, never through a shell, and a
// value the model wrote is never read as an option: revisions and names
// that start with a dash are refused, and paths go after "--".

const (
	gitTimeout = 120 * time.Second
	// A fetch, pull or push waits on the network.
	gitRemoteTimeout = 300 * time.Second
	gitOutputChars   = 30_000
	gitDiffChars     = 60_000
	logDefault       = 20
	logMax           = 200
)

// git runs git in one folder for one tool call.
type git struct {
	ctx  context.Context
	root string
}

func (g git) run(args ...string) ran {
	return runProcess(g.ctx, g.root, gitTimeout, "git", args...)
}

func (g git) remote(args ...string) ran {
	return runProcess(g.ctx, g.root, gitRemoteTimeout, "git", args...)
}

// said is what git said, both streams, as one answer.
func said(r ran) Answer { return saidWithin(r, gitOutputChars) }

func saidWithin(r ran, maxChars int) Answer {
	text := strings.TrimSpace(trimEnd(r.stdout) + "\n" + trimEnd(r.stderr))
	switch {
	case r.stopped:
		return failed("Stopped before git finished.")
	case r.timedOut:
		return failed("git did not finish in %.0fs and was killed.\n%s", r.timeout.Seconds(), text)
	case text == "":
		text = "(git said nothing)"
	}
	return Answer{Text: clip(text, maxChars), IsError: !r.ok()}
}

// name is a revision, branch or remote name the model wrote: never an
// option. ok is false when it is empty or starts with a dash.
func name(value string) (text string, ok bool) {
	text = strings.TrimSpace(value)
	return text, text != "" && !strings.HasPrefix(text, "-")
}

// paths are the tool's paths, for after "--".
func (g git) paths(in Input) []string {
	var paths []string
	for _, path := range in.strs("paths") {
		paths = append(paths, locate(g.root, path).shown())
	}
	return paths
}

func (g git) status(in Input) Answer {
	branch := g.run("branch", "--show-current")
	porcelain := g.run("status", "--porcelain")
	if !porcelain.ok() {
		return said(porcelain)
	}
	current := strings.TrimSpace(branch.stdout)
	if current == "" {
		current = "(detached HEAD)"
	}
	parts := []string{"Branch: " + current}
	if changed := trimEnd(porcelain.stdout); changed != "" {
		parts = append(parts, "Changed files:\n"+changed)
	} else {
		parts = append(parts, "Nothing changed.")
	}
	if stat := g.run("diff", "HEAD", "--stat"); stat.ok() && strings.TrimSpace(stat.stdout) != "" {
		parts = append(parts, trimEnd(stat.stdout))
	}
	if in.flag("diff") {
		if diff := g.run("diff", "HEAD"); strings.TrimSpace(diff.stdout) != "" {
			parts = append(parts, clip(trimEnd(diff.stdout), gitDiffChars))
		}
	}
	if count, ok := in.num("log"); ok && count > 0 {
		log := g.run("log", "--oneline", fmt.Sprintf("-%d", min(count, 50)))
		if strings.TrimSpace(log.stdout) != "" {
			parts = append(parts, "Last commits:\n"+trimEnd(log.stdout))
		}
	}
	return done("%s", strings.Join(parts, "\n\n"))
}

func (g git) log(in Input) Answer {
	count := logDefault
	if asked, ok := in.num("max"); ok && asked > 0 {
		count = min(asked, logMax)
	}
	args := []string{"log", "--date=short", "--pretty=format:%h %ad %an%d%n    %s", fmt.Sprintf("-%d", count)}
	if skip, ok := in.num("skip"); ok && skip > 0 {
		args = append(args, fmt.Sprintf("--skip=%d", skip))
	}
	if grep := in.str("grep"); grep != "" {
		args = append(args, "--grep="+grep)
	}
	if author := in.str("author"); author != "" {
		args = append(args, "--author="+author)
	}
	if in.flag("all") {
		args = append(args, "--all")
	} else if in.str("ref") != "" {
		ref, ok := name(in.str("ref"))
		if !ok {
			return failed("That is not a revision.")
		}
		args = append(args, ref)
	}
	return said(g.run(append(append(args, "--"), g.paths(in)...)...))
}

func (g git) commit(in Input) Answer {
	message := strings.TrimSpace(in.str("message"))
	if message == "" {
		return failed("A commit needs a message.")
	}
	if in.str("newBranch") != "" {
		branch, ok := name(in.str("newBranch"))
		if !ok {
			return failed("That is not a branch name.")
		}
		if switched := g.run("switch", "-c", branch); !switched.ok() {
			return said(switched)
		}
	}
	add := []string{"add", "-A"}
	if paths := g.paths(in); len(paths) > 0 {
		add = append([]string{"add", "--"}, paths...)
	}
	if added := g.run(add...); !added.ok() {
		return said(added)
	}
	return said(g.run("commit", "-m", message))
}

func (g git) push(in Input) Answer {
	args := []string{"push"}
	if in.flag("forceWithLease") {
		args = append(args, "--force-with-lease")
	}
	if in.str("branch") != "" {
		branch, ok := name(in.str("branch"))
		if !ok {
			return failed("That is not a branch name.")
		}
		args = append(args, "--set-upstream", "origin", "HEAD:"+branch)
	} else if !g.run("rev-parse", "--abbrev-ref", "@{upstream}").ok() {
		// A branch never pushed has no upstream yet: name it after itself.
		args = append(args, "--set-upstream", "origin", "HEAD")
	}
	return said(g.remote(args...))
}

func (g git) pull(in Input) Answer {
	if in.str("branch") == "" {
		return said(g.remote("pull", "--ff-only"))
	}
	branch, ok := name(in.str("branch"))
	if !ok {
		return failed("That is not a branch name.")
	}
	if fetched := g.remote("fetch", "origin", branch); !fetched.ok() {
		return said(fetched)
	}
	return said(g.run("switch", branch))
}

func (g git) fetch(in Input) Answer {
	args := []string{"fetch"}
	if in.flag("prune") {
		args = append(args, "--prune")
	}
	if in.str("branch") != "" {
		branch, ok := name(in.str("branch"))
		if !ok {
			return failed("That is not a branch name.")
		}
		args = append(args, "origin", branch)
	}
	return said(g.remote(args...))
}

func (g git) branch(in Input) Answer {
	action := in.str("action")
	if action == "" || action == "list" {
		return said(g.run("branch", "--all", "--verbose"))
	}
	target, ok := name(in.str("name"))
	if !ok {
		return failed("Name the branch.")
	}
	var start []string
	if in.str("start") != "" {
		from, ok := name(in.str("start"))
		if !ok {
			return failed("That is not a revision.")
		}
		start = []string{from}
	}
	switch action {
	case "create":
		return said(g.run(append([]string{"branch", target}, start...)...))
	case "switch":
		if in.flag("create") {
			return said(g.run(append([]string{"switch", "-c", target}, start...)...))
		}
		return said(g.run("switch", target))
	case "delete":
		if in.flag("force") {
			return said(g.run("branch", "-D", target))
		}
		return said(g.run("branch", "-d", target))
	}
	return failed("There is no branch action %q.", action)
}

func (g git) rebase(in Input) Answer {
	switch action := in.str("action"); action {
	case "continue", "skip", "abort":
		// No editor to answer here: the messages stand as they are.
		return said(g.run("-c", "core.editor=true", "rebase", "--"+action))
	case "start":
		onto, ok := name(in.str("onto"))
		if !ok {
			return failed("Say what to rebase onto.")
		}
		if in.flag("autostash") {
			return said(g.run("rebase", "--autostash", onto))
		}
		return said(g.run("rebase", onto))
	default:
		return failed("There is no rebase action %q.", action)
	}
}

func (g git) merge(in Input) Answer {
	switch action := in.str("action"); action {
	case "continue":
		return said(g.run("-c", "core.editor=true", "merge", "--continue"))
	case "abort":
		return said(g.run("merge", "--abort"))
	case "start":
		ref, ok := name(in.str("ref"))
		if !ok {
			return failed("Say what to merge in.")
		}
		args := []string{"merge", "--no-edit"}
		if in.flag("noFastForward") {
			args = append(args, "--no-ff")
		}
		if in.flag("squash") {
			args = append(args, "--squash")
		}
		if message := in.str("message"); message != "" {
			args = append(args, "-m", message)
		}
		return said(g.run(append(args, ref)...))
	default:
		return failed("There is no merge action %q.", action)
	}
}

func (g git) reset(in Input) Answer {
	target := "HEAD"
	if in.str("target") != "" {
		var ok bool
		if target, ok = name(in.str("target")); !ok {
			return failed("That is not a revision.")
		}
	}
	if paths := g.paths(in); len(paths) > 0 {
		return said(g.run(append([]string{"reset", target, "--"}, paths...)...))
	}
	mode := in.str("mode")
	if mode == "" {
		mode = "mixed"
	}
	if !slices.Contains([]string{"soft", "mixed", "hard", "keep"}, mode) {
		return failed("There is no reset mode %q.", mode)
	}
	return said(g.run("reset", "--"+mode, target))
}

func (g git) stash(in Input) Answer {
	index, _ := in.num("index")
	entry := fmt.Sprintf("stash@{%d}", index)
	switch action := in.str("action"); action {
	case "list":
		return said(g.run("stash", "list"))
	case "show":
		return saidWithin(g.run("stash", "show", "-p", entry), gitDiffChars)
	case "pop", "apply", "drop":
		return said(g.run("stash", action, entry))
	case "push":
		args := []string{"stash", "push"}
		if in.flag("includeUntracked") {
			args = append(args, "--include-untracked")
		}
		if message := in.str("message"); message != "" {
			args = append(args, "-m", message)
		}
		return said(g.run(append(append(args, "--"), g.paths(in)...)...))
	default:
		return failed("There is no stash action %q.", action)
	}
}

func (g git) clean(in Input) Answer {
	// Only an explicit false removes anything: the default is to list.
	mode := "--dry-run"
	if dry, given := in["dryRun"].(bool); given && !dry {
		mode = "--force"
	}
	args := []string{"clean", "-d", mode}
	if in.flag("ignored") {
		args = append(args, "-x")
	}
	return said(g.run(append(append(args, "--"), g.paths(in)...)...))
}

func runGit(ctx context.Context, root, tool string, in Input) Answer {
	g := git{ctx: ctx, root: root}
	if !g.run("rev-parse", "--is-inside-work-tree").ok() {
		return failed("This folder is not a git repository (or git is not installed on this machine), so no code_git_* tool can work here.")
	}
	switch tool {
	case "code_git_status":
		return g.status(in)
	case "code_git_log":
		return g.log(in)
	case "code_git_commit":
		return g.commit(in)
	case "code_git_push":
		return g.push(in)
	case "code_git_pull":
		return g.pull(in)
	case "code_git_fetch":
		return g.fetch(in)
	case "code_git_branch":
		return g.branch(in)
	case "code_git_merge":
		return g.merge(in)
	case "code_git_rebase":
		return g.rebase(in)
	case "code_git_stash":
		return g.stash(in)
	case "code_git_reset":
		return g.reset(in)
	case "code_git_clean":
		return g.clean(in)
	}
	return unknownTool(tool)
}
