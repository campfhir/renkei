// Package watch says when the project folder changes, so a project page
// open on its files can read them again (apps/web, the Files tab). It
// says only that something changed, never what: the server keeps nothing
// of the folder, and the page re-reads the folders and the file it shows.
//
// Every folder is watched (the system's own notifications, through
// fsnotify) but the ones that are rebuilt rather than written — .git,
// dependencies, build output — and at most maxFolders of them. A burst
// of changes (a checkout, a build) is told once, after it settles.
package watch

import (
	"context"
	"io/fs"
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
		var settle <-chan time.Time
		// noted takes one change: a new folder is watched from now on, and
		// the burst settles Settle after its last change.
		noted := func(event fsnotify.Event) {
			if event.Has(fsnotify.Create) {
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
