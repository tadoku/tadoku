.PHONY: help dev-up dev-down dev-reset dev-seed dev-logs
.DEFAULT_GOAL := dev-up

help:
	@echo "make dev-up | dev-down | dev-logs: dev-cli shortcuts; make dev-seed [EXECUTE=1]: scripts/dev/seed-db.sh, see its --help"

dev-up:
	dev up

dev-down:
	dev down

dev-reset:
	@echo 'dev-reset is disabled. Use dev down for overlay cleanup; database deletion requires an explicitly approved, scoped runbook.' >&2
	@exit 1

dev-seed:
	./scripts/dev/seed-db.sh $(if $(and $(filter command line,$(origin EXECUTE)),$(filter 1,$(EXECUTE))),--execute)

dev-logs:
	dev logs
