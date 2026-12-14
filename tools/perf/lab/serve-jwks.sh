#!/bin/sh
# Answers one HTTP request on stdin with $JWKS_FILE; busybox nc runs it per connection in the perf lab pod.
while read -r line; do [ "${line%$(printf '\r')}" = "" ] && break; done
size=$(wc -c < "$JWKS_FILE")
printf 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %s\r\nConnection: close\r\n\r\n' "$size"
cat "$JWKS_FILE"
