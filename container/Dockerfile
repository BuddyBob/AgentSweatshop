# The robots' computer. Nothing can be installed at run time (no internet, read-only),
# so everything they may use is here.
FROM node:22-bookworm-slim
ARG CLAUDE_SDK_VERSION=0.3.358
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git jq ripgrep procps \
      python3 python3-bs4 python3-pandas python3-matplotlib \
 && rm -rf /var/lib/apt/lists/*
RUN set -e; arch=$(node -p process.arch); cd /tmp; \
    npm pack --silent @anthropic-ai/claude-agent-sdk-linux-$arch@$CLAUDE_SDK_VERSION; \
    mkdir -p /opt/claude; tar xzf anthropic-ai-*.tgz -C /opt/claude --strip-components=1; \
    chmod 755 /opt/claude/claude; rm -rf /tmp/* /root/.npm; /opt/claude/claude --version
# One Linux user per robot, never reused, so robots can't read each other's memory.
RUN groupadd -g 2000 robots; for i in $(seq 1 40); do \
      useradd -u $((2000+i)) -g robots -m -d /home/w$i -K UMASK=077 -s /bin/bash w$i; chmod 700 /home/w$i; done; \
    mkdir /project && chown root:robots /project && chmod 2775 /project
COPY relay.mjs /opt/relay.mjs
CMD ["sleep", "infinity"]
