# Package-local targets for chunk-sampler.

.PHONY: test soak demo demo-agent

test:
	node --test --test-concurrency=1 test/*.js

soak:
	node --test --test-concurrency=1 test/soak-acceptance.js

demo:
	node isolation-demo/server.js

demo-agent:
	node isolation-demo/demo-agent.js $(ARGS)
