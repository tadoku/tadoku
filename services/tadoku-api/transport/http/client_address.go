package http

import (
	"net"
	stdhttp "net/http"
	"net/netip"
)

// clientAddress is the request's client IP: the peer, or X-Real-IP when the peer is a trusted proxy.
func (s *server) clientAddress(r *stdhttp.Request) string {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	peer, peerErr := netip.ParseAddr(ip)
	forwarded, forwardedErr := netip.ParseAddr(r.Header.Get("X-Real-IP"))
	if peerErr == nil && forwardedErr == nil && len(r.Header.Values("X-Real-IP")) == 1 {
		for _, prefix := range s.identityTrustedProxies {
			if prefix.Contains(peer.Unmap()) {
				return forwarded.Unmap().String()
			}
		}
	}
	return ip
}
