// Package watch says when the space folder changes, so a space page
// open on its files can read them again (apps/web, the Files tab). It
// says only that something changed, never what: the server keeps nothing
// of the folder, and the page re-reads the folders and the file it shows.
//
// Every folder is watched (the system's own notifications, through
// fsnotify) but the ones that are rebuilt rather than written — .git,
// dependencies, build output — and at most maxFolders of them. Of .git,
// only what says where the repository stands is watched — its own folder
// (HEAD, the index) and its refs — so a commit, a switch or a push made
// in a terminal shows in the code pane too. A burst of changes (a
// checkout, a build) is told once, after it settles.
package watch

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/fsnotify/fsnotify"
)

// Settle is how long the folder must be quiet before a burst is told.
const Settle = 250 * time.Millisecond

// maxFolders keeps a huge tree from using up the system's watches.
const maxFolders = 4000

// skipped are the folders not watched, wherever they are.
var skipped = map[string]bool{
	".git": true, "node_modules": true, ".next": true, "dist": true, "build": true,
	"target": true, "vendor": true, ".venv": true, "venv": true, "__pycache__": true,
	".turbo": true, ".cache": true, "coverage": true,
}

// Skipped says whether a folder of this name is left unwatched.
func Skipped(name string) bool { return skipped[name] }

// Folder calls changed after each settled burst of changes under root,
// until ctx is done. It returns at once when the folder cannot be
// watched at all; a folder that cannot be added is left out.
func Folder(ctx context.Context, root string, changed func()) error {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	go func() {
		defer watcher.Close()
		watched := 0
		add := func(dir string) {
			_ = filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
				if err != nil || !entry.IsDir() {
					return nil
				}
				if path != root && Skipped(entry.Name()) {
					return filepath.SkipDir
				}
				if watched >= maxFolders {
					return filepath.SkipAll
				}
				if watcher.Add(path) == nil {
					watched++
				}
				return nil
			})
		}
		add(root)
		// The repository's state, not its objects: HEAD and the index sit
		// in .git itself, branches and what was pushed under refs.
		if dotGit := filepath.Join(root, ".git"); isDir(dotGit) {
			if watcher.Add(dotGit) == nil {
				watched++
			}
			add(filepath.Join(dotGit, "refs"))
		}
		var settle <-chan time.Time
		// noted takes one change: a new folder is watched from now on, and
		// the burst settles Settle after its last change.
		noted := func(event fsnotify.Event) {
			if event.Has(fsnotify.Create) && !isGitFolder(root, event.Name) {
				add(event.Name)
			}
			settle = time.After(Settle)
		}
		for {
			select {
			case <-ctx.Done():
				return
			case event, ok := <-watcher.Events:
				if !ok {
					return
				}
				noted(event)
			case _, ok := <-watcher.Errors:
				if !ok {
					return
				}
			case <-settle:
				// A change already waiting is part of the burst. When this
				// loop falls behind (a busy machine), it and the settled
				// timer are ready at once and select takes either: telling
				// then would tell the burst before its last change, and
				// again after it.
				select {
				case event, ok := <-watcher.Events:
					if !ok {
						return
					}
					noted(event)
					continue
				default:
				}
				settle = nil
				changed()
			}
		}
	}()
	return nil
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// isGitFolder is a folder made in .git itself (objects, logs, a lock's
// folder): not watched, as the rest of .git is not. One made under refs
// is, a new branch's folder.
func isGitFolder(root, path string) bool {
	return filepath.Dir(path) == filepath.Join(root, ".git")
}
