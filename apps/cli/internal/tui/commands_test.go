package tui

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/campfhir/renkei/apps/cli/internal/chat"
)

func TestALineThatStartsWithASlashIsACommandAndAPathIsNot(t *testing.T) {
	for _, c := range []struct {
		line, name, rest string
		ok               bool
	}{
		{"/model", "model", "", true},
		{"  /Model  sonnet 5 ", "model", "sonnet 5", true},
		{"/usr/bin/env is missing", "", "", false},
		{"what does /model do", "", "", false},
		{"//not a command", "", "", false},
	} {
		name, rest, ok := typed(c.line)
		if name != c.name || rest != c.rest || ok != c.ok {
			t.Errorf("%q: %q %q %v", c.line, name, rest, ok)
		}
	}
}

func TestACommandIsFoundByItsBeginningWhenOnlyOneBeginsSo(t *testing.T) {
	if found := named("th"); found == nil || found.name != "thinking" {
		t.Errorf("th: %+v", found)
	}
	if found := named("re"); found != nil {
		t.Errorf("re could be retry or resume: %+v", found)
	}
	if found := named("quit"); found == nil || found.name != "exit" {
		t.Errorf("quit: %+v", found)
	}
	if found := named("nonsense"); found != nil {
		t.Errorf("nonsense: %+v", found)
	}
}

func TestASwitchTakesAWordOrFlips(t *testing.T) {
	if to, ok := onOff("", true); to || !ok {
		t.Error("no word flips it")
	}
	if to, ok := onOff("ON", false); !to || !ok {
		t.Error("on turns it on")
	}
	if _, ok := onOff("maybe", false); ok {
		t.Error("maybe is not an answer")
	}
}

func TestTabOffersCommandsAndTheSpacesFiles(t *testing.T) {
	root := t.TempDir()
	for _, file := range []string{"main.go", "main_test.go", "docs/cli.md", ".env"} {
		path := filepath.Join(root, filepath.FromSlash(file))
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, nil, 0o644)
	}
	for _, c := range []struct {
		text, word string
		offers     []string
	}{
		{"/th", "/th", []string{"/thinking"}},
		{"look at /th", "/th", nil},
		{"read #ma", "#ma", []string{"#main.go", "#main_test.go"}},
		{"read #", "#", []string{"#docs/", "#main.go", "#main_test.go"}},
		{"read #.", "#.", []string{"#.env"}},
		{"read #docs/", "#docs/", []string{"#docs/cli.md"}},
		{"read #nothing", "#nothing", nil},
		// An @ is a bot's sign now, not a file's.
		{"read @ma", "@ma", nil},
		{"@ma", "@ma", nil},
	} {
		word, offers := completions(root, c.text, nil, nil)
		if word != c.word || !reflect.DeepEqual(offers, c.offers) {
			t.Errorf("%q: %q %v", c.text, word, offers)
		}
	}
	if shared := common([]string{"#main.go", "#main_test.go"}); shared != "#main" {
		t.Errorf("the shared beginning: %q", shared)
	}
}

// A path with a space in it stands in quotes, and Tab goes on inside
// them.
func TestCompletingAPathWithASpace(t *testing.T) {
	root := t.TempDir()
	for _, file := range []string{"my notes/plan one.md", "my notes/plan two.md", "my file.go", "main.go"} {
		path := filepath.Join(root, filepath.FromSlash(file))
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		_ = os.WriteFile(path, nil, 0o644)
	}
	for _, c := range []struct {
		text, word string
		offers     []string
	}{
		{"read #m", "#m", []string{`#"main.go"`, `#"my file.go"`, `#"my notes/`}},
		{"read #ma", "#ma", []string{"#main.go"}},
		{`read #"my `, `#"my `, []string{`#"my file.go"`, `#"my notes/`}},
		{`read #"my notes/plan t`, `#"my notes/plan t`, []string{`#"my notes/plan two.md"`}},
		// A closed quote is a finished path: the next word is its own.
		{`read #"my file.go" and #ma`, "#ma", []string{"#main.go"}},
		{`see PR#"my `, "", nil},
	} {
		word, offers := completions(root, c.text, nil, nil)
		if word != c.word || !reflect.DeepEqual(offers, c.offers) {
			t.Errorf("%q: %q %v", c.text, word, offers)
		}
	}
	if shared := common([]string{`#"my file.go"`, `#"my notes/`}); shared != `#"my ` {
		t.Errorf("the shared beginning: %q", shared)
	}
}

// On Windows a path is typed with either slash, and a folder is
// completed with the one last typed.
func TestCompletingAPathWithBackslashes(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "docs", "guides"), 0o755)
	_ = os.WriteFile(filepath.Join(root, "docs", "cli.md"), nil, 0o644)
	backslashes = true
	defer func() { backslashes = os.PathSeparator == '\\' }()
	for _, c := range []struct {
		text   string
		offers []string
	}{
		{"read #do", []string{`#docs\`}},
		{`read #docs\`, []string{`#docs\cli.md`, `#docs\guides\`}},
		{"read #docs/", []string{"#docs/cli.md", "#docs/guides/"}},
	} {
		if _, offers := completions(root, c.text, nil, nil); !reflect.DeepEqual(offers, c.offers) {
			t.Errorf("%q: %v", c.text, offers)
		}
	}
	if !folder(`#docs\`) || folder(`#docs\cli.md`) {
		t.Error("a folder ends in the slash it was completed with")
	}
}

var (
	someConnectors = []chat.Connector{
		{Key: "github", Label: "GitHub", Tools: 41, On: true, Locked: true},
		{Key: "jira", Label: "Jira", Tools: 30, On: true},
		{Key: "jira-service", Label: "Jira Service Management", Tools: 1},
		{Key: "o365", Label: "Outlook", Tools: 12},
	}
	someBots = []chat.Bot{
		{ID: "b-1", Name: "Triage", Description: "Sorts what comes in", InChat: true},
		{ID: "b-2", Name: "Triage Night Shift", OnTeam: true},
		{ID: "b-3", Name: "Scheduler", OwnerName: "Ada"},
	}
)

func TestTabOffersTheConnectorOrBotACommandTakesAndABotAtTheStart(t *testing.T) {
	root := t.TempDir()
	for _, c := range []struct {
		text, word string
		offers     []string
	}{
		{"/tools off ji", "ji", []string{"Jira", "Jira Service Management"}},
		{"/tools on jira s", "jira s", []string{"Jira Service Management"}},
		{"/tools on ", "", []string{"GitHub", "Jira", "Jira Service Management", "Outlook"}},
		{"/tools maybe ji", "ji", nil},
		{"/bots add s", "s", []string{"Scheduler"}},
		{"/bots add t", "t", []string{"Triage Night Shift"}},
		{"/bots remove ", "", []string{"Triage"}},
		{"@tri", "@tri", []string{"@Triage", "@Triage Night Shift"}},
		{"@triage n", "@triage n", []string{"@Triage Night Shift"}},
		{"@S", "@S", []string{"@Scheduler"}},
		{"ask @tri", "@tri", nil},
		{"@nobody", "@nobody", nil},
	} {
		word, offers := completions(root, c.text, someConnectors, someBots)
		if word != c.word || !reflect.DeepEqual(offers, c.offers) {
			t.Errorf("%q: %q %v", c.text, word, offers)
		}
	}
}

func TestANameMeansTheThingItNamesOrTheOnlyOneItBegins(t *testing.T) {
	names := connectorNames(someConnectors)
	for _, c := range []struct {
		typed string
		at    int
		could []int
	}{
		{"jira", 1, nil},
		{"JIRA", 1, nil},
		{"o365", 3, nil},
		{"out", 3, nil},
		{"ji", -1, []int{1, 2}},
		{"slack", -1, nil},
		{"", -1, nil},
	} {
		at, could := meant(c.typed, names)
		if at != c.at || !reflect.DeepEqual(could, c.could) {
			t.Errorf("%q: %d %v", c.typed, at, could)
		}
	}
}

func TestAMessageIsForTheBotItsFirstWordsName(t *testing.T) {
	for _, c := range []struct {
		text, id string
	}{
		{"@Triage look at issue 12", "b-1"},
		{"@triage", "b-1"},
		{"@Triage Night Shift look at issue 12", "b-2"},
		{"@TRIAGE NIGHT SHIFT", "b-2"},
		{"@Triage Nightly builds are red", "b-1"},
		{"@Triagelook", ""},
		{"@Nobody look", ""},
		{"ask @Triage to look", ""},
		{"Triage look", ""},
	} {
		id := ""
		if bot := addressed(c.text, someBots); bot != nil {
			id = bot.ID
		}
		if id != c.id {
			t.Errorf("%q: %q", c.text, id)
		}
	}
}

func TestAPasteThatIsOnlyAnImagesPathIsAFileToAttach(t *testing.T) {
	dir := t.TempDir()
	shot := filepath.Join(dir, "Screen Shot.png")
	_ = os.WriteFile(shot, []byte("png"), 0o644)
	notes := filepath.Join(dir, "notes.txt")
	_ = os.WriteFile(notes, nil, 0o644)
	if got := droppedFile("'" + shot + "'\n"); got != shot {
		t.Errorf("quoted: %q", got)
	}
	if got := droppedFile(filepath.Join(dir, `Screen\ Shot.png`)); got != shot {
		t.Errorf("escaped: %q", got)
	}
	if got := droppedFile(notes); got != "" {
		t.Errorf("a text file is typed, not attached: %q", got)
	}
	if got := droppedFile(filepath.Join(dir, "missing.png")); got != "" {
		t.Errorf("a file that is not there: %q", got)
	}
	if got := droppedFile("see " + shot); got != "" {
		t.Errorf("a sentence: %q", got)
	}
}
