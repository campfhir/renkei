package main

// args is the command line, read: which command, and what it was given.
type args struct {
	// command is "chat" (the default), "resume", "login", "logout",
	// "update", "help" or "version".
	command string
	// code is the resume code, for "resume".
	code string
	// prompt is the one message to send; nil for a conversation.
	prompt    *string
	server    string
	noBrowser bool
	// typedCode is "login --code": the answer is typed, for a machine the
	// browser cannot reach.
	typedCode bool
	// plain asks for lines printed one after another instead of the full
	// screen, as a terminal that is not one gets anyway.
	plain bool
	// fresh is --new: a new chat, without first being offered the
	// folder's earlier ones.
	fresh bool
}

func parseArgs(words []string) (args, error) {
	parsed := args{command: "chat"}
	// next takes the value that follows a flag; empty when there is none.
	next := func() string {
		if len(words) == 0 {
			return ""
		}
		value := words[0]
		words = words[1:]
		return value
	}
	for len(words) > 0 {
		switch word := next(); word {
		case "-p", "--prompt":
			prompt := next()
			parsed.prompt = &prompt
		case "--server":
			parsed.server = next()
		case "--no-browser":
			parsed.noBrowser = true
		case "--code":
			parsed.typedCode = true
		case "--plain":
			parsed.plain = true
		case "-n", "--new":
			parsed.fresh = true
		case "-h", "--help", "help":
			parsed.command = "help"
		case "-v", "--version", "version":
			parsed.command = "version"
		case "login", "logout", "update":
			parsed.command = word
		case "resume":
			parsed.command = "resume"
			if parsed.code = next(); parsed.code == "" {
				return parsed, quit("Which chat? renkei resume <code>")
			}
		default:
			return parsed, quitf("Unknown argument: %s. Try renkei --help.", word)
		}
	}
	return parsed, nil
}
