# Package-local targets for worldgen-files.

.PHONY: test ensure-cache demo demo-agent

ensure-cache:
	node scripts/ensure-vanilla-cache.js

test: ensure-cache
	node --test --test-concurrency=1 test/*.js

demo: ensure-cache
	node isolation-demo/server.js

demo-agent: ensure-cache
	node isolation-demo/demo-agent.js $(ARGS)
