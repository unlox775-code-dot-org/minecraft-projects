# Minecraft Lab launch and checks.
# Spec 01 builds Start Session, server Session Status, Runtime Setup, history, and the agent CLI.
# Spec 02 adds the client window, Spectator, Reopen, and Fast Preview Lab handoff.

.PHONY: run test agent session

run:
	node src/server.js

test:
	node --test --test-concurrency=1 --test-timeout=1500000 test/acceptance.js test/session.js test/client.js

agent:
	node src/agent.js $(ARGS)

session:
	node src/agent.js session --experiment "$(EXPERIMENT)" --seed "$(SEED)" --mode "$(or $(MODE),server)" $(ARGS)
