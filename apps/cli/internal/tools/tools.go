package tools

import (
	"context"
	"fmt"
	"strings"
)

func unknownTool(tool string) Answer {
	return failed("This machine's Renkei CLI does not know the tool %s; it may need updating.", tool)
}

// Run runs one tool call in the space folder and answers it. A tool
// this CLI does not know — a newer server — answers so, as a failure the
// model can read; so does anything that panics.
func Run(ctx context.Context, root, tool string, in Input) (answer Answer) {
	defer func() {
		if problem := recover(); problem != nil {
			answer = failed("%s failed on this machine: %s", tool, fmt.Sprint(problem))
		}
	}()
	switch tool {
	case "code_ls":
		return ls(root, in)
	case "code_find":
		return find(ctx, root, in)
	case "code_grep":
		return grep(ctx, root, in)
	case "code_read_file":
		return read(root, in)
	case "code_write_file":
		return write(root, in)
	case "code_edit_file":
		return edit(root, in)
	case "code_delete_file":
		return remove(root, in)
	case "code_move_file":
		return move(root, in)
	case "code_run":
		return runCommand(ctx, root, in)
	case "fs_list":
		return pageList(root, in)
	case "fs_read":
		return pageRead(root, in)
	case "fs_write":
		return pageWrite(root, in)
	case "fs_tree":
		return pageTree(ctx, root, in)
	case "fs_create":
		return pageCreate(root, in)
	case "fs_delete":
		return pageDelete(root, in)
	case "fs_move":
		return pageMove(root, in)
	case "git_state":
		return pageGitState(ctx, root)
	case "git_diff":
		return pageGitDiff(ctx, root, in)
	case "git_commit":
		return pageGitCommit(ctx, root, in)
	case "git_push":
		return pageGitPush(ctx, root, in)
	}
	if strings.HasPrefix(tool, "code_git_") {
		return runGit(ctx, root, tool, in)
	}
	return unknownTool(tool)
}
