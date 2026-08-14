# Backend service Dockerfile
FROM node:22-alpine

# Install Tailscale for Malta egress via exit node
# tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1080
# routes all scraper traffic through the Malta exit node (Mac at home)
RUN apk add --no-cache curl tar && \
    ARCH=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/') && \
    curl -fsSL "https://pkgs.tailscale.com/stable/tailscale_1.96.4_${ARCH}.tgz" \
      -o /tmp/ts.tgz && \
    tar -C /tmp -xzf /tmp/ts.tgz && \
    mv /tmp/tailscale_1.96.4_${ARCH}/tailscale /usr/local/bin/ && \
    mv /tmp/tailscale_1.96.4_${ARCH}/tailscaled /usr/local/bin/ && \
    rm -rf /tmp/ts.tgz /tmp/tailscale_* && \
    apk del curl tar

WORKDIR /app

# Copy package files
COPY backend/package*.json ./

# Install dependencies
RUN npm ci --only=production

# Copy source code
COPY backend/src ./src

# Copy startup script
COPY backend/start.sh /start.sh
RUN chmod +x /start.sh

# Expose port
EXPOSE 5001

# Environment
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=512"

# Start via script that boots Tailscale then the server
CMD ["/start.sh"]
