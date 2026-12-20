# Package-local targets for minecraft-session.

.PHONY: test test-integration demo demo-agent

test:
	node --test --test-concurrency=1 --test-timeout=1500000 test/*.js

test-integration:
	node --test --test-concurrency=1 --test-timeout=1500000 test/supervisor-acceptance.js test/isolation-demo-acceptance.js

demo:
	node isolation-demo/server.js

demo-agent:
	node isolation-demo/demo-agent.js $(ARGS)
