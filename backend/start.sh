#!/bin/sh
# Boot the API server IMMEDIATELY; bring Tailscale up in the background.
#
# Why: the Railway /health/live healthcheck has a fixed window from container
# start. Running `tailscale up` synchronously before `exec node` (esp. with an
# expired or single-use TS_AUTHKEY, where the CLI no longer returns fast) pushed
# node's boot past that window, so the container never became healthy and the
# service crash-looped into a 502. Tailscale provides Malta egress for the
# scraper only — it is NOT required for the API to serve users, and in V1
# ALLOW_NON_MALTA_EGRESS=true skips the egress assertion and uses no proxy.
# So the API must never block on it. (Headless Worker Bootstrap Rule.)

start_tailscale() {
  if [ -z "$TS_AUTHKEY" ]; then
    echo "[start.sh] TS_AUTHKEY not set — no Malta egress"
    return
  fi

  echo "[start.sh] Starting tailscaled (userspace)..."
  # --outbound-http-proxy-listen exposes an HTTP CONNECT proxy that bridges the
  # app's TCP traffic into the userspace tailscaled stack. Without it,
  # got-scraping's connect("100.x.x.x", ...) hits the container's kernel routing
  # table — which has NO route to tailnet IPs in userspace mode — and fails with
  # ETIMEDOUT. The local proxy lets the kernel hand off to tailscaled, which
  # routes via the tailnet (and the configured exit node) to the destination.
  tailscaled --tun=userspace-networking \
    --socks5-server=127.0.0.1:1080 \
    --outbound-http-proxy-listen=127.0.0.1:1055 \
    --state=mem: &
  sleep 4

  echo "[start.sh] Joining tailnet..."
  tailscale up \
    --authkey="$TS_AUTHKEY" \
    --hostname="prezzreali-railway" \
    --accept-routes=false \
    2>&1 || true

  # Set exit node separately (avoids blocking if not yet approved).
  if [ -n "$TS_EXIT_NODE" ]; then
    echo "[start.sh] Setting exit node: $TS_EXIT_NODE"
    tailscale set --exit-node="$TS_EXIT_NODE" 2>&1 || true
  fi

  echo "[start.sh] Tailscale IP: $(tailscale ip -4 2>/dev/null || echo 'pending')"
  echo "[start.sh] SOCKS5 ready on 127.0.0.1:1080"
}

# Background the entire Tailscale bring-up so the healthcheck never waits on it.
start_tailscale &

echo "[start.sh] Starting Node.js..."
exec node src/server.js
