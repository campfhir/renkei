package main

import (
	"bufio"
	"fmt"
	"io"
)

// input is asking the person a line. Lines typed, or piped in, before
// they were asked for wait their turn.
type input struct {
	lines chan string
}

func readLines(from io.Reader) *input {
	in := &input{lines: make(chan string)}
	go func() {
		scanner := bufio.NewScanner(from)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			in.lines <- scanner.Text()
		}
		close(in.lines)
	}()
	return in
}

// ask prints the question and waits for a line; more is false when there
// is no more input to be had.
func (in *input) ask(question string) (line string, more bool) {
	fmt.Print(question)
	line, more = <-in.lines
	return line, more
}
