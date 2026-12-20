# Package-local targets for experiment-store.
# Isolation Demo launch commands are added by spec 04.

.PHONY: test demo demo-agent

test:
	node --test --test-concurrency=1 test/*.js

demo:
	node isolation-demo/server.js

demo-agent:
	node isolation-demo/demo-agent.js $(ARGS)
