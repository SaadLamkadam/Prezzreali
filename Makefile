# Malta Price Compare - Makefile for Docker & Kubernetes operations

.PHONY: help build up down logs clean test restart ps exec mongo-shell health test-real-search doctor up-live test-live-anker k8s-check release-check release-check-remote

# Default target
.DEFAULT_GOAL := help

# Variables
DOCKER_COMPOSE := docker-compose
KUBECTL := kubectl
NAMESPACE := malta-price-compare
FRONTEND_PORT ?= 3000
BACKEND_PORT ?= 5000
QUERY ?= anker
MARKETPLACES ?= uk,de,it,fr,es

# Colors
BLUE := \033[0;34m
GREEN := \033[0;32m
YELLOW := \033[1;33m
RED := \033[0;31m
NC := \033[0m

help: ## Show this help message
	@echo "$(BLUE)Malta Price Compare - Docker & Kubernetes Commands$(NC)\n"
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "$(GREEN)%-20s$(NC) %s\n", $$1, $$2}'
	@echo "\n$(YELLOW)Configuration:$(NC)"
	@echo "  FRONTEND_PORT=8080 BACKEND_PORT=8081 make up"
	@echo "  Edit .env.production for permanent changes\n"

# ============================================================================
# Release Gate
# ============================================================================

release-check: ## Run full local release gate (build + tests + invariants + affiliate)
	@bash scripts/release-gate.sh

release-check-remote: ## Run full release gate including remote smoke/baselines (requires BACKEND_URL)
	@bash scripts/release-gate-remote.sh

# ============================================================================
# Docker Compose Commands
# ============================================================================

build: ## Build all Docker images
	@echo "$(BLUE)Building Docker images...$(NC)"
	$(DOCKER_COMPOSE) build --no-cache
	@echo "$(GREEN)✓ Build complete$(NC)\n"

doctor: ## Check local prerequisites for Docker/Kubernetes
	@echo "$(BLUE)Checking Docker/Kubernetes prerequisites...$(NC)"
	@docker --version || (echo "$(RED)Docker missing$(NC)" && exit 1)
	@$(DOCKER_COMPOSE) version || (echo "$(RED)Docker Compose plugin missing$(NC)" && exit 1)
	@docker info >/dev/null 2>&1 || (echo "$(RED)Docker daemon unavailable (often paused). Unpause Docker Desktop first.$(NC)" && exit 1)
	@kubectl version --client >/dev/null 2>&1 && echo "$(GREEN)✓ kubectl client detected$(NC)" || echo "$(YELLOW)⊘ kubectl client not found (K8s optional)$(NC)"
	@echo "$(GREEN)✓ Prerequisites check complete$(NC)\n"

up: ## Start all services
	@echo "$(BLUE)Starting services...$(NC)"
	@echo "  Frontend port: $(FRONTEND_PORT)"
	@echo "  Backend port: $(BACKEND_PORT)$(NC)"
	FRONTEND_PORT=$(FRONTEND_PORT) BACKEND_PORT=$(BACKEND_PORT) $(DOCKER_COMPOSE) up -d
	@echo "$(GREEN)✓ Services started$(NC)"
	@echo "$(YELLOW)Waiting for services to be ready...$(NC)"
	@sleep 10
	@make health

up-live: ## Production-like startup (env.production + no-cache build)
	@make doctor
	@echo "$(BLUE)Starting production-like Docker stack...$(NC)"
	@$(DOCKER_COMPOSE) --env-file .env.production build --no-cache
	@FRONTEND_PORT=$(FRONTEND_PORT) BACKEND_PORT=$(BACKEND_PORT) $(DOCKER_COMPOSE) --env-file .env.production up -d
	@echo "$(YELLOW)Waiting for services to become healthy...$(NC)"
	@sleep 12
	@make health

down: ## Stop all services
	@echo "$(BLUE)Stopping services...$(NC)"
	$(DOCKER_COMPOSE) down
	@echo "$(GREEN)✓ Services stopped$(NC)\n"

restart: ## Restart all services
	@make down
	@make up

clean: ## Remove all containers and volumes
	@echo "$(RED)Removing all containers, networks, and volumes...$(NC)"
	$(DOCKER_COMPOSE) down -v
	@echo "$(GREEN)✓ Cleanup complete$(NC)\n"

logs: ## Show all service logs
	$(DOCKER_COMPOSE) logs -f

logs-backend: ## Show backend logs only
	$(DOCKER_COMPOSE) logs -f backend

logs-frontend: ## Show frontend logs only
	$(DOCKER_COMPOSE) logs -f frontend

logs-mongo: ## Show MongoDB logs only
	$(DOCKER_COMPOSE) logs -f mongo

ps: ## List running containers
	$(DOCKER_COMPOSE) ps

exec: ## Execute command in a container (make exec SERVICE=backend COMMAND="npm run test")
	@if [ -z "$(SERVICE)" ] || [ -z "$(COMMAND)" ]; then \
		echo "$(RED)Usage: make exec SERVICE=<service> COMMAND=<command>$(NC)"; \
		echo "  Example: make exec SERVICE=backend COMMAND='npm run test'"; \
		exit 1; \
	fi
	$(DOCKER_COMPOSE) exec $(SERVICE) $(COMMAND)

mongo-shell: ## Connect to MongoDB shell
	@echo "$(BLUE)Connecting to MongoDB...$(NC)"
	$(DOCKER_COMPOSE) exec mongo mongosh -u admin -p changeme malta-price-compare
	@echo "$(GREEN)✓ MongoDB shell closed$(NC)\n"

# ============================================================================
# Testing Commands
# ============================================================================

test: ## Run full test suite
	@echo "$(BLUE)Running test suite...$(NC)"
	bash scripts/test-docker.sh

test-health: ## Check service health
	@echo "$(BLUE)Checking service health...$(NC)"
	@curl -s http://localhost:$(BACKEND_PORT)/health | jq . && \
		echo "$(GREEN)✓ Backend healthy$(NC)" || \
		echo "$(RED)✗ Backend unhealthy$(NC)"
	@curl -s http://localhost:$(FRONTEND_PORT)/ > /dev/null && \
		echo "$(GREEN)✓ Frontend healthy$(NC)" || \
		echo "$(RED)✗ Frontend unhealthy$(NC)"

test-analytics: ## Test analytics endpoints
	@echo "$(BLUE)Testing analytics...$(NC)"
	@curl -s -X POST http://localhost:$(BACKEND_PORT)/api/analytics \
		-H "Content-Type: application/json" \
		-d '{"type":"discovery_search","sessionId":"test-1","data":{"query":"iphone"}}' | jq .
	@echo "$(GREEN)✓ Analytics test complete$(NC)\n"

test-scraper: ## Test discovery/scraper
	@echo "$(BLUE)Testing scraper...$(NC)"
	@curl -s -X POST http://localhost:$(BACKEND_PORT)/api/discover/search \
		-H "Content-Type: application/json" \
		-d '{"query":"iphone","marketplaces":["uk","de","it","fr","es"]}' | jq .
	@echo "$(GREEN)✓ Scraper test complete$(NC)\n"

test-real-search: ## Test real discovery search (default QUERY=anker)
	@echo "$(BLUE)Testing real discovery search...$(NC)"
	@echo "  Query: $(QUERY)"
	@echo "  Marketplaces: $(MARKETPLACES)"
	@MP_JSON=$$(printf '%s' "$(MARKETPLACES)" | awk 'BEGIN{RS=","; ORS=""} {gsub(/^ +| +$$/,""); if(length($$0)>0){printf "%s\"%s\"", (NR>1?",":""), $$0}}'); \
	curl -s -X POST http://localhost:$(BACKEND_PORT)/api/discover/search \
		-H "Content-Type: application/json" \
		-d "{\"query\":\"$(QUERY)\",\"marketplaces\":[$$MP_JSON]}" | jq .
	@echo "$(GREEN)✓ Real discovery test complete$(NC)\n"

test-live-anker: ## Quick real search test for brand "anker"
	@make test-real-search QUERY="anker"

test-cache: ## Test caching
	@echo "$(BLUE)Testing cache...$(NC)"
	@echo "  First request (cache miss)..."
	@time curl -s -X POST http://localhost:$(BACKEND_PORT)/api/discover/search \
		-H "Content-Type: application/json" \
		-d '{"query":"iphone"}' > /dev/null
	@echo "  Second request (cache hit)..."
	@time curl -s -X POST http://localhost:$(BACKEND_PORT)/api/discover/search \
		-H "Content-Type: application/json" \
		-d '{"query":"iphone"}' > /dev/null
	@echo "$(GREEN)✓ Cache test complete (second should be faster)$(NC)\n"

health: ## Check all service health
	@echo "$(BLUE)Checking service health...$(NC)"
	@echo "  Backend API..."
	@curl -s http://localhost:$(BACKEND_PORT)/health | jq '.status' || echo "$(RED)✗ Backend not responding$(NC)"
	@echo "  Frontend..."
	@curl -s http://localhost:$(FRONTEND_PORT)/ | grep -q "<!DOCTYPE\|<html" && echo "$(GREEN)  ✓ Frontend serving HTML$(NC)" || echo "$(RED)  ✗ Frontend not responding$(NC)"
	@echo "$(GREEN)✓ Health check complete$(NC)\n"

# ============================================================================
# Kubernetes Commands
# ============================================================================

k8s-deploy: ## Deploy to Kubernetes
	@echo "$(BLUE)Deploying to Kubernetes...$(NC)"
	$(KUBECTL) apply -f k8s/
	@echo "$(GREEN)✓ Deployment complete$(NC)\n"

k8s-check: ## Validate Kubernetes connectivity/context
	@echo "$(BLUE)Checking Kubernetes connectivity...$(NC)"
	@kubectl version --client >/dev/null 2>&1 || (echo "$(RED)kubectl missing$(NC)" && exit 1)
	@kubectl config current-context >/dev/null 2>&1 || (echo "$(RED)No active kubectl context$(NC)" && exit 1)
	@echo "Current context: $$(kubectl config current-context)"
	@kubectl get ns >/dev/null 2>&1 || (echo "$(RED)Cannot reach cluster with current context$(NC)" && exit 1)
	@echo "$(GREEN)✓ Kubernetes context reachable$(NC)\n"

k8s-remove: ## Remove Kubernetes deployment
	@echo "$(RED)Removing Kubernetes deployment...$(NC)"
	$(KUBECTL) delete -f k8s/
	@echo "$(GREEN)✓ Removal complete$(NC)\n"

k8s-status: ## Check Kubernetes deployment status
	@echo "$(BLUE)Kubernetes Status$(NC)\n"
	@echo "$(BLUE)Pods:$(NC)"
	$(KUBECTL) get pods -n $(NAMESPACE)
	@echo "\n$(BLUE)Services:$(NC)"
	$(KUBECTL) get svc -n $(NAMESPACE)
	@echo "\n$(BLUE)Deployments:$(NC)"
	$(KUBECTL) get deployment -n $(NAMESPACE)
	@echo "\n$(BLUE)StatefulSets:$(NC)"
	$(KUBECTL) get statefulset -n $(NAMESPACE)

k8s-logs: ## View Kubernetes logs
	$(KUBECTL) logs -f -n $(NAMESPACE) -l app=malta-price-compare

k8s-port-forward: ## Port forward services
	@echo "$(BLUE)Setting up port forwarding...$(NC)"
	@echo "  Frontend: http://localhost:3000"
	@echo "  Backend:  http://localhost:5000$(NC)"
	@$(KUBECTL) port-forward -n $(NAMESPACE) svc/frontend 3000:3000 &
	@$(KUBECTL) port-forward -n $(NAMESPACE) svc/backend 5000:5000 &
	@wait

k8s-describe: ## Describe all resources
	@echo "$(BLUE)Describing all resources...$(NC)"
	$(KUBECTL) describe all -n $(NAMESPACE)

# ============================================================================
# Development Commands
# ============================================================================

dev: ## Start services with watch logs
	@echo "$(BLUE)Starting services in development mode...$(NC)"
	$(DOCKER_COMPOSE) up --build
	@echo "$(GREEN)✓ Services started (Ctrl+C to stop)$(NC)"

rebuild: ## Rebuild images without cache
	@echo "$(BLUE)Rebuilding without cache...$(NC)"
	$(DOCKER_COMPOSE) build --no-cache
	@echo "$(GREEN)✓ Rebuild complete$(NC)"

stats: ## Show container resource usage
	docker stats

inspect-backend: ## Inspect backend container
	$(DOCKER_COMPOSE) ps backend -v

inspect-frontend: ## Inspect frontend container
	$(DOCKER_COMPOSE) ps frontend -v

# ============================================================================
# Setup & Configuration
# ============================================================================

init: ## Initialize the environment
	@echo "$(BLUE)Initializing environment...$(NC)"
	@cp .env.production .env 2>/dev/null || true
	@echo "$(GREEN)✓ Configuration ready$(NC)"
	@echo "$(YELLOW)Next steps:$(NC)"
	@echo "  1. Edit .env.production if needed"
	@echo "  2. Run: make build"
	@echo "  3. Run: make up$(NC)\n"

config: ## Show current configuration
	@echo "$(BLUE)Current Configuration:$(NC)"
	@grep -E "^(FRONTEND_PORT|BACKEND_PORT|NODE_ENV|VITE_|MONGODB_|ENABLE_)" .env.production
	@echo ""

# ============================================================================
# Documentation
# ============================================================================

docs: ## Open documentation
	@echo "$(BLUE)Available documentation:$(NC)"
	@echo "  • $(GREEN)DOCKER_K8S_SETUP.md$(NC)     - Complete setup guide"
	@echo "  • $(GREEN)DOCKER_K8S_SUMMARY.md$(NC)   - Quick reference"
	@echo "  • $(GREEN)PRODUCTION_FEATURES.md$(NC)  - Feature documentation"
	@echo "  • $(GREEN)DISCOVERY_ENGINE.md$(NC)     - Discovery engine details\n"
	@echo "$(YELLOW)To open in editor:$(NC)"
	@echo "  code DOCKER_K8S_SETUP.md\n"

# ============================================================================
# Errors & Troubleshooting
# ============================================================================

troubleshoot: ## Run troubleshooting
	@echo "$(BLUE)Troubleshooting...$(NC)"
	@echo "\n$(YELLOW)1. Checking Docker:$(NC)"
	@docker --version
	@docker-compose --version
	@echo "\n$(YELLOW)2. Checking containers:$(NC)"
	@$(DOCKER_COMPOSE) ps
	@echo "\n$(YELLOW)3. Checking logs (last 10 lines):$(NC)"
	@$(DOCKER_COMPOSE) logs --tail=10
	@echo "\n$(YELLOW)4. Checking connectivity:$(NC)"
	@curl -s http://localhost:$(BACKEND_PORT)/health | jq . || echo "$(RED)Backend not responding$(NC)"
	@echo "\n$(GREEN)✓ Troubleshooting complete$(NC)\n"

nuke: ## Remove everything and start fresh
	@echo "$(RED)WARNING: This will remove all containers, networks, and volumes!$(NC)"
	@read -p "Are you sure? [y/N] " -n 1 -r; \
	if [[ $$REPLY =~ ^[Yy]$$ ]]; then \
		make clean; \
		make init; \
		make build; \
		make up; \
		make test; \
	else \
		echo "$(YELLOW)Cancelled$(NC)"; \
	fi

# ============================================================================
# Quick Commands
# ============================================================================

.PHONY: quick
quick: build up health ## Quick setup (build → start → health check)
	@echo "$(GREEN)✓ All done! Services ready.$(NC)\n"
	@echo "$(BLUE)Quick links:$(NC)"
	@echo "  Frontend:  http://localhost:$(FRONTEND_PORT)"
	@echo "  Backend:   http://localhost:$(BACKEND_PORT)"
	@echo "  API Docs:  http://localhost:$(BACKEND_PORT)/health\n"

.PHONY: stop
stop: down ## Alias for 'down' - stop services

.PHONY: start
start: up ## Alias for 'up' - start services
