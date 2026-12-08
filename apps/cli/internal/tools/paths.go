package tools

import (
	"path/filepath"
	"strings"
)

// place is a path a tool was given, resolved: where it is on disk, and how
// it is named back to the model.
type place struct {
	abs string
	// name is relative to the project folder for what is inside it, and
	// the absolute path for what is not.
	name string
}

// locate resolves a tool's path. A relative path is taken from the project
// folder; "..", and an absolute path, lead wherever they say. Nothing
// here keeps a tool inside the folder: the model is told to stay in it
// unless the work calls for more, and the person is told, before the
// first run in a folder, that it can reach what they can.
func locate(root, path string) place {
	abs := filepath.Clean(path)
	if !filepath.IsAbs(path) {
		abs = filepath.Join(root, path)
	}
	rel, err := filepath.Rel(root, abs)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return place{abs: abs, name: abs}
	}
	if rel == "." {
		rel = ""
	}
	return place{abs: abs, name: filepath.ToSlash(rel)}
}

// shown is the name for a sentence: the folder itself reads as ".".
func (p place) shown() string {
	if p.name == "" {
		return "."
	}
	return p.name
}

// inGit says whether the path is the project's .git or under it, which no
// tool writes by hand.
func (p place) inGit() bool {
	return p.name == ".git" || strings.HasPrefix(p.name, ".git/")
}
