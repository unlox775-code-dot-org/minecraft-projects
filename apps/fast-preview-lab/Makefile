# Fast Preview Lab launch and checks.
# Spec 06 adds Minecraft Lab handoff.

.PHONY: run test agent

run:
	node src/server.js

test:
	node --test --test-concurrency=1 test/*.js

agent:
	node src/agent.js $(ARGS)
