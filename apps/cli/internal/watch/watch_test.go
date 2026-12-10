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
