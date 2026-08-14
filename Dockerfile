# Multi-stage build for React + Vite application
# Production-ready Docker image with optimized size and performance

# Stage 1: Build stage
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Inject Vite env values at build-time for deterministic API wiring.
ARG VITE_API_URL=http://localhost:5001
ARG VITE_ANALYTICS_ENDPOINT=http://localhost:5000/api/analytics
ARG VITE_SCRAPER_ENDPOINT=http://localhost:5000/api/discover
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_ANALYTICS_ENDPOINT=${VITE_ANALYTICS_ENDPOINT}
ENV VITE_SCRAPER_ENDPOINT=${VITE_SCRAPER_ENDPOINT}

# Build the application
RUN npm run build

# Stage 2: Runtime stage
FROM node:22-alpine

WORKDIR /app

# Install serve to run the static build
RUN npm install -g serve

# Copy built application from builder stage
COPY --from=builder /app/dist ./dist

# Copy public assets if any
COPY public ./public

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3000 || exit 1

# Expose port 3000 (configurable via Docker run)
EXPOSE 3000

# Default environment
ENV NODE_ENV=production
ENV VITE_API_URL=http://localhost:5001
ENV NODE_OPTIONS="--max-old-space-size=256"

# Start the application
CMD ["serve", "-s", "dist", "-l", "3000"]
