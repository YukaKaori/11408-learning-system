# Docker

Containerization remains unscheduled. See the [project development plan](../docs/roadmap.md#phase-d)
for deployment and recovery checks.

## Original container options

- `Dockerfile` for `server` (layered Spring Boot image)
- `Dockerfile` for `web` (static build served by nginx)
- `docker-compose.yml` for local full-stack development (MySQL, Redis, server, web)

Kept empty until then — no speculative configuration.
