package main

import (
	"bufio"
	"fmt"
	"io"
	"strings"
)

// input is asking the person a line. It reads only when asked, so the
// full screen (package tui), which reads the keyboard itself, finds
// nothing taken from it.
type input struct {
	from *bufio.Reader
}

func readLines(from io.Reader) *input {
	return &input{from: bufio.NewReaderSize(from, 64*1024)}
}

// ask prints the question and waits for a line; more is false when there
// is no more input to be had.
func (in *input) ask(question string) (line string, more bool) {
	fmt.Print(question)
	line, err := in.from.ReadString('\n')
	if err != nil && line == "" {
		return "", false
	}
	return strings.TrimRight(line, "\r\n"), true
}
