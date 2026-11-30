.PHONY: up down reset logs test

up:
	docker compose up -d --build

down:
	docker compose down

# wipes every uploaded file (the uploads volume) and starts again
reset:
	docker compose down -v
	docker compose up -d

logs:
	docker compose logs -f --tail=100

test:
	cd app && npm test
