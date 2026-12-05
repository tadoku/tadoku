package identity

import (
	"net/netip"
	"strings"
	"testing"
)

func TestNewDeviceClassifiesUserAgents(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, userAgent, browser, os string
		major                        int32
	}{
		{
			"Chrome on Windows",
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Safari/537.36",
			"chrome", "windows", 143,
		},
		{
			"Chrome on iOS reports Safari tokens",
			"Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
				"CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1",
			"chrome", "ios", 143,
		},
		{
			"Firefox on iOS reports Safari tokens",
			"Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
				"FxiOS/146.0 Mobile/15E148 Safari/605.1.15",
			"firefox", "ios", 146,
		},
		{
			"Safari on iOS is not macOS",
			"Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
				"Version/19.1 Mobile/15E148 Safari/604.1",
			"safari", "ios", 19,
		},
		{
			"Safari on macOS",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
				"Version/19.0 Safari/605.1.15",
			"safari", "macos", 19,
		},
		{
			"Edge contains Chrome",
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Safari/537.36 Edg/143.0.3650.66",
			"edge", "windows", 143,
		},
		{
			"Edge on Android contains Chrome",
			"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.3650.66",
			"edge", "android", 143,
		},
		{
			"Opera contains Chrome",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/142.0.0.0 Safari/537.36 OPR/126.0.0.0",
			"opera", "macos", 126,
		},
		{
			"Samsung Internet contains Chrome",
			"Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36",
			"samsung_internet", "android", 29,
		},
		{
			"Chrome on Android is not Linux",
			"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Mobile Safari/537.36",
			"chrome", "android", 143,
		},
		{
			"Chrome on ChromeOS is not Linux",
			"Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Safari/537.36",
			"chrome", "chromeos", 143,
		},
		{
			"Firefox on Linux",
			"Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
			"firefox", "linux", 146,
		},
		{
			"Googlebot carries Chrome tokens",
			"Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
			"other", "other", 0,
		},
		{
			"Bingbot",
			"Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
			"other", "other", 0,
		},
		{
			"Headless Chrome",
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) " +
				"HeadlessChrome/143.0.0.0 Safari/537.36",
			"other", "other", 0,
		},
		{"command-line client", "curl/8.11.1", "other", "other", 0},
		{"browser token without a version", "Mozilla/5.0 (X11; Linux x86_64) Firefox/", "firefox", "linux", 0},
		{"version beyond int32", "Mozilla/5.0 (X11; Linux x86_64) Firefox/99999999999", "firefox", "linux", 0},
		{"Safari token without Version", "Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1", "other", "ios", 0},
		{"absent header", "", "other", "other", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := NewDevice(tc.userAgent, "")

			if got.browser != tc.browser || got.browserMajor != tc.major || got.os != tc.os {
				t.Errorf(
					"NewDevice(%q) = %s %d on %s, want %s %d on %s",
					tc.userAgent,
					got.browser,
					got.browserMajor,
					got.os,
					tc.browser,
					tc.major,
					tc.os,
				)
			}
		})
	}
}

func TestNewDeviceCapsTheStoredUserAgent(t *testing.T) {
	t.Parallel()

	exact := strings.Repeat("a", 512)
	firefoxPastTheCap := strings.Repeat("a", 600) + " Firefox/146.0"
	for _, tc := range []struct {
		name, userAgent, want, browser string
	}{
		{"exactly 512 bytes", exact, exact, "other"},
		{"longer is cut to 512 bytes", exact + "b", exact, "other"},
		{"families come from the full header", firefoxPastTheCap, firefoxPastTheCap[:512], "firefox"},
		{
			"multi-byte character across the boundary",
			strings.Repeat("a", 511) + "é",
			strings.Repeat("a", 511),
			"other",
		},
		{"absent", "", "", "other"},
		{"invalid UTF-8 is replaced", "Agent\xff", "Agent�", "other"},
		{"NUL is replaced", "Agent\x00", "Agent�", "other"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := NewDevice(tc.userAgent, "")

			if got.userAgent != tc.want {
				t.Errorf("stored user agent = %q (%d bytes), want %q", got.userAgent, len(got.userAgent), tc.want)
			}
			if got.browser != tc.browser {
				t.Errorf("browser = %s, want %s", got.browser, tc.browser)
			}
		})
	}
}

func TestNewDeviceParsesTheClientIP(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, ip string
		want     netip.Addr
	}{
		{"IPv4", "203.0.113.24", netip.MustParseAddr("203.0.113.24")},
		{"IPv6", "2001:db8::7a1", netip.MustParseAddr("2001:db8::7a1")},
		{"IPv4-mapped IPv6 is unmapped", "::ffff:198.51.100.7", netip.MustParseAddr("198.51.100.7")},
		{"zone is dropped", "fe80::1%eth0", netip.MustParseAddr("fe80::1")},
		{"unparseable", "pipe", netip.Addr{}},
		{"absent", "", netip.Addr{}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := NewDevice("", tc.ip)

			if got.ip != tc.want {
				t.Errorf("NewDevice IP from %q = %v, want %v", tc.ip, got.ip, tc.want)
			}
		})
	}
}
