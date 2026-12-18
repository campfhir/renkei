package main

import "testing"

func TestTheCommandLineIsRead(t *testing.T) {
	parsed, err := parseArgs([]string{"resume", "1a2b3c4d", "-p", "run the tests"})
	if err != nil || parsed.command != "resume" || parsed.code != "1a2b3c4d" || parsed.prompt == nil || *parsed.prompt != "run the tests" {
		t.Fatalf("got %+v, %v", parsed, err)
	}
	parsed, _ = parseArgs(nil)
	if parsed.command != "chat" || parsed.prompt != nil {
		t.Fatalf("got %+v", parsed)
	}
	parsed, _ = parseArgs([]string{"login", "--server", "https://renkei.example.com", "--no-browser", "--code"})
	if parsed.command != "login" || parsed.server != "https://renkei.example.com" || !parsed.noBrowser || !parsed.typedCode {
		t.Fatalf("got %+v", parsed)
	}
}

func TestAnUnknownWordOrAResumeWithNoCodeIsRefused(t *testing.T) {
	if _, err := parseArgs([]string{"--frobnicate"}); err == nil {
		t.Fatal("an unknown flag was accepted")
	}
	if _, err := parseArgs([]string{"resume"}); err == nil {
		t.Fatal("resume with no code was accepted")
	}
}

func TestNewSkipsTheListOfEarlierChats(t *testing.T) {
	for _, flag := range []string{"--new", "-n"} {
		parsed, err := parseArgs([]string{flag, "--plain"})
		if err != nil || parsed.command != "chat" || !parsed.fresh || !parsed.plain {
			t.Fatalf("%s: got %+v, %v", flag, parsed, err)
		}
	}
	if parsed, _ := parseArgs(nil); parsed.fresh {
		t.Fatal("plain renkei offers the list")
	}
}
