package tools

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"
)

// The space page's Files tab reads and writes the folder through these
// (apps/web/lib/code/local/files.ts): they answer JSON for the page, not
// text for a model, and unlike the model's tools they keep to the
// space folder — the page shows the space, nothing around it.

// pageReadMax is the largest file the page is sent to show and edit.
const pageReadMax = 1 << 20

type pageEntry struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	Size int64  `json:"size"`
}

type pageFile struct {
	Content  string `json:"content"`
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
	Binary   bool   `json:"binary,omitempty"`
	TooLarge bool   `json:"tooLarge,omitempty"`
}

type pageWritten struct {
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

type pageRefusal struct {
	Error string `json:"error"`
	// Conflict: the file changed on this machine since the page read it.
	Conflict bool `json:"conflict,omitempty"`
	// Exists: there is already a file or folder where one was to go.
	Exists bool `json:"exists,omitempty"`
	// Missing: there is no such file or folder.
	Missing bool `json:"missing,omitempty"`
}

func answerJSON(value any) Answer {
	encoded, err := json.Marshal(value)
	if err != nil {
		return failed("%s", err)
	}
	return Answer{Text: string(encoded)}
}

func refuse(refusal pageRefusal) Answer {
	answer := answerJSON(refusal)
	answer.IsError = true
	return answer
}

// inside resolves a page's path, which is always relative to the folder,
// and refuses one that leaves it or reaches into .git.
func inside(root, path string) (place, bool) {
	if filepath.IsAbs(path) || strings.Contains(filepath.ToSlash(path), "\\") {
		return place{}, false
	}
	at := locate(root, path)
	if at.name == at.abs || at.inGit() {
		return place{}, false
	}
	return at, true
}

func digest(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

func pageList(root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok {
		return refuse(pageRefusal{Error: "Only the space's own folders are listed."})
	}
	entries, err := os.ReadDir(at.abs)
	if err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	listed := []pageEntry{}
	for _, entry := range entries {
		if at.name == "" && entry.Name() == ".git" {
			continue
		}
		kind := "other"
		switch mode := entry.Type(); {
		case mode.IsDir():
			kind = "dir"
		case mode&fs.ModeSymlink != 0:
			kind = "link"
		case mode.IsRegular():
			kind = "file"
		}
		var size int64
		if info, err := entry.Info(); err == nil && kind == "file" {
			size = info.Size()
		}
		listed = append(listed, pageEntry{Name: entry.Name(), Kind: kind, Size: size})
	}
	// Folders first, then by name.
	sort.Slice(listed, func(a, b int) bool {
		if (listed[a].Kind == "dir") != (listed[b].Kind == "dir") {
			return listed[a].Kind == "dir"
		}
		return listed[a].Name < listed[b].Name
	})
	return answerJSON(map[string]any{"entries": listed})
}

func pageRead(root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok || at.name == "" {
		return refuse(pageRefusal{Error: "Only the space's own files are read."})
	}
	info, err := os.Stat(at.abs)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return refuse(pageRefusal{Error: "No such file: " + at.shown(), Missing: true})
	case err != nil:
		return refuse(pageRefusal{Error: plain(err)})
	case info.IsDir():
		return refuse(pageRefusal{Error: at.shown() + " is a folder."})
	case info.Size() > pageReadMax:
		return answerJSON(pageFile{Size: info.Size(), TooLarge: true})
	}
	content, err := os.ReadFile(at.abs)
	if err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	file := pageFile{SHA256: digest(content), Size: int64(len(content))}
	if !utf8.Valid(content) || strings.ContainsRune(string(content), 0) {
		file.Binary = true
		return answerJSON(file)
	}
	file.Content = string(content)
	return answerJSON(file)
}

// pageWrite saves what the page edited. `base` is the SHA-256 of the file
// as the page read it (empty for a new file): a file that has changed on
// this machine since — the model, an editor, git — is not overwritten.
func pageWrite(root string, in Input) Answer {
	at, ok := inside(root, in.str("path"))
	if !ok || at.name == "" {
		return refuse(pageRefusal{Error: "Only the space's own files are written."})
	}
	content := []byte(in.str("content"))
	if len(content) > pageReadMax {
		return refuse(pageRefusal{Error: "The file is too large to save from the page."})
	}
	mode := fs.FileMode(0o644)
	now, err := os.ReadFile(at.abs)
	switch {
	case err == nil:
		if digest(now) != in.str("base") {
			return refuse(pageRefusal{Error: at.shown() + " changed on your machine since it was opened.", Conflict: true})
		}
		if info, err := os.Stat(at.abs); err == nil {
			mode = info.Mode().Perm()
		}
	case errors.Is(err, fs.ErrNotExist):
		if in.str("base") != "" {
			return refuse(pageRefusal{Error: at.shown() + " was removed on your machine since it was opened.", Conflict: true})
		}
	default:
		return refuse(pageRefusal{Error: plain(err)})
	}
	if err := os.MkdirAll(filepath.Dir(at.abs), 0o755); err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	// Written beside it and renamed over it: an editor watching the file
	// never sees half of it.
	temp, err := os.CreateTemp(filepath.Dir(at.abs), "."+filepath.Base(at.abs)+".renkei-*")
	if err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(content)
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Chmod(temp.Name(), mode)
	}
	if err == nil {
		err = os.Rename(temp.Name(), at.abs)
	}
	if err != nil {
		return refuse(pageRefusal{Error: plain(err)})
	}
	return answerJSON(pageWritten{SHA256: digest(content), Size: int64(len(content))})
}
