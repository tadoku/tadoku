package identity

import (
	"net/netip"
	"strconv"
	"strings"
	"unicode/utf8"
)

const userAgentLimit = 512

type signInMethod string

const (
	signInRegistration signInMethod = "registration"
	signInPassword     signInMethod = "password"
	signInRecoveryLink signInMethod = "recovery_link"
)

// Device describes the client of a session-creating request, as recorded in sign_ins. NewDevice is its only
// constructor.
type Device struct {
	browser      string
	browserMajor int32
	os           string
	userAgent    string
	ip           netip.Addr
}

// NewDevice takes the raw User-Agent header, empty when the request had none, and the client IP the identity
// boundary resolved. Families come from the full header; the stored copy is valid UTF-8 without NUL, cut to 512
// bytes at a character boundary. An IP that does not parse is not stored.
func NewDevice(userAgent, ip string) Device {
	browser, major := classifyBrowser(userAgent)
	device := Device{
		browser:      browser,
		browserMajor: major,
		os:           classifyOS(userAgent),
		userAgent:    storedUserAgent(userAgent),
	}
	if addr, err := netip.ParseAddr(ip); err == nil {
		device.ip = addr.Unmap().WithZone("")
	}
	return device
}

var botMarkers = []string{"bot/", "bot;", "+http", "crawl", "spider", "headless"}

var browserTokens = []struct{ token, family string }{
	{"EdgiOS/", "edge"},
	{"EdgA/", "edge"},
	{"Edg/", "edge"},
	{"Edge/", "edge"},
	{"OPR/", "opera"},
	{"OPT/", "opera"},
	{"SamsungBrowser/", "samsung_internet"},
	{"FxiOS/", "firefox"},
	{"Firefox/", "firefox"},
	{"CriOS/", "chrome"},
	{"Chrome/", "chrome"},
}

// classifyBrowser takes the first match in browserTokens, so a browser whose agent also carries another browser's
// token, as Edge, Opera and Samsung Internet carry Chrome's, must precede it.
func classifyBrowser(userAgent string) (string, int32) {
	if isBot(userAgent) {
		return "other", 0
	}
	for _, candidate := range browserTokens {
		if _, version, found := strings.Cut(userAgent, candidate.token); found {
			return candidate.family, majorVersion(version)
		}
	}
	if _, version, found := strings.Cut(userAgent, "Version/"); found && strings.Contains(userAgent, "Safari/") {
		return "safari", majorVersion(version)
	}
	return "other", 0
}

var osTokens = []struct{ token, family string }{
	{"iPhone", "ios"},
	{"iPad", "ios"},
	{"iPod", "ios"},
	{"Android", "android"},
	{"CrOS", "chromeos"},
	{"Windows", "windows"},
	{"Macintosh", "macos"},
	{"Mac OS X", "macos"},
	{"Linux", "linux"},
}

// classifyOS takes the first match in osTokens; iOS agents also say "like Mac OS X", and Android and ChromeOS agents
// also say Linux, so those families must precede macOS and Linux.
func classifyOS(userAgent string) string {
	if isBot(userAgent) {
		return "other"
	}
	for _, candidate := range osTokens {
		if strings.Contains(userAgent, candidate.token) {
			return candidate.family
		}
	}
	return "other"
}

func isBot(userAgent string) bool {
	lower := strings.ToLower(userAgent)
	for _, marker := range botMarkers {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	return false
}

// majorVersion reads the leading digits of a version; none, zero or an overflow means unknown.
func majorVersion(version string) int32 {
	end := 0
	for end < len(version) && version[end] >= '0' && version[end] <= '9' {
		end++
	}
	major, err := strconv.ParseInt(version[:end], 10, 32)
	if err != nil {
		return 0
	}
	return int32(major)
}

// storedUserAgent makes the header storable as PostgreSQL text and caps it at the column's byte limit.
func storedUserAgent(userAgent string) string {
	valid := strings.ReplaceAll(strings.ToValidUTF8(userAgent, "�"), "\x00", "�")
	if len(valid) <= userAgentLimit {
		return valid
	}
	end := userAgentLimit
	for !utf8.RuneStart(valid[end]) {
		end--
	}
	return valid[:end]
}
