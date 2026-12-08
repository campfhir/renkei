package tools

import (
	"regexp"
	"strings"
)

// globPattern compiles a glob over slash-separated paths: * and ? within
// one segment, ** across segments, {a,b} for either. A glob with no slash
// matches a name at any depth, as ripgrep's -g does.
func globPattern(glob string) (*regexp.Regexp, error) {
	var out strings.Builder
	out.WriteString("^")
	if !strings.Contains(glob, "/") {
		out.WriteString("(?:.*/)?")
	}
	braces := 0
	for i := 0; i < len(glob); i++ {
		switch c := glob[i]; {
		case strings.HasPrefix(glob[i:], "**/"):
			out.WriteString("(?:.*/)?")
			i += 2
		case strings.HasPrefix(glob[i:], "**"):
			out.WriteString(".*")
			i++
		case c == '*':
			out.WriteString("[^/]*")
		case c == '?':
			out.WriteString("[^/]")
		case c == '{':
			braces++
			out.WriteString("(?:")
		case c == '}' && braces > 0:
			braces--
			out.WriteString(")")
		case c == ',' && braces > 0:
			out.WriteString("|")
		default:
			out.WriteString(regexp.QuoteMeta(string(c)))
		}
	}
	out.WriteString(strings.Repeat(")", braces) + "$")
	return regexp.Compile(out.String())
}
