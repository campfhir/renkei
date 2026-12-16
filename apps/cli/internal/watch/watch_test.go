package watch

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func waitFor(t *testing.T, told <-chan struct{}, what string) {
	t.Helper()
	select {
	case <-told:
	case <-time.After(5 * time.Second):
		t.Fatalf("not told of %s", what)
	}
}

func TestABurstOfChangesIsToldOnceAndANewFolderIsWatched(t *testing.T) {
	root := t.TempDir()
	told := make(chan struct{}, 10)
	ctx, done := context.WithCancel(context.Background())
	defer done()
	if err := Folder(ctx, root, func() { told <- struct{}{} }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	for i := range 5 {
		_ = os.WriteFile(filepath.Join(root, "file"), []byte{byte(i)}, 0o644)
	}
	waitFor(t, told, "the burst")
	select {
	case <-told:
		t.Fatal("one burst was told twice")
	case <-time.After(2 * Settle):
	}
	_ = os.Mkdir(filepath.Join(root, "src"), 0o755)
	waitFor(t, told, "the new folder")
	_ = os.WriteFile(filepath.Join(root, "src", "main.go"), []byte("package main"), 0o644)
	waitFor(t, told, "a file in the new folder")
}

func TestDependenciesAreNotWatched(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "node_modules", "left-pad"), 0o755)
	told := make(chan struct{}, 10)
	ctx, done := context.WithCancel(context.Background())
	defer done()
	if err := Folder(ctx, root, func() { told <- struct{}{} }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	_ = os.WriteFile(filepath.Join(root, "node_modules", "left-pad", "index.js"), nil, 0o644)
	select {
	case <-told:
		t.Fatal("a change under node_modules was told")
	case <-time.After(3 * Settle):
	}
}

func TestWhereTheRepositoryStandsIsWatchedButNotItsObjects(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{".git/objects/ab", ".git/refs/heads"} {
		_ = os.MkdirAll(filepath.Join(root, dir), 0o755)
	}
	told := make(chan struct{}, 10)
	ctx, done := context.WithCancel(context.Background())
	defer done()
	if err := Folder(ctx, root, func() { told <- struct{}{} }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	_ = os.WriteFile(filepath.Join(root, ".git", "objects", "ab", "cdef"), nil, 0o644)
	select {
	case <-told:
		t.Fatal("a new object was told")
	case <-time.After(3 * Settle):
	}
	// A commit moves the branch; a switch rewrites HEAD.
	_ = os.WriteFile(filepath.Join(root, ".git", "refs", "heads", "main"), []byte("abc\n"), 0o644)
	waitFor(t, told, "the branch moving")
	_ = os.WriteFile(filepath.Join(root, ".git", "HEAD"), []byte("ref: refs/heads/main\n"), 0o644)
	waitFor(t, told, "HEAD")
	// A push leaves the remote's branch under refs/remotes, made then.
	_ = os.MkdirAll(filepath.Join(root, ".git", "refs", "remotes", "origin"), 0o755)
	waitFor(t, told, "the remote's folder")
	_ = os.WriteFile(filepath.Join(root, ".git", "refs", "remotes", "origin", "main"), []byte("abc\n"), 0o644)
	waitFor(t, told, "the remote's branch")
}
