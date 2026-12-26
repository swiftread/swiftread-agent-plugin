# SwiftRead for AI agents

Open the answer or text file you choose in SwiftRead, and read it your way.

Ask your coding agent something like "open your last answer in SwiftRead" or
"open notes.md in SwiftRead". The agent sends that exact text to SwiftRead and
gives you a link that opens it in SwiftRead's reader in your browser. The link
works for 30 minutes and opens up to 5 times. Reading works without a SwiftRead
account.

This repository contains one skill, `read-in-swiftread`, with a small Node.js
script that creates the link, plus plugin files for agents that install plugins.
When SwiftRead's MCP server is connected, the agent can use its
`open_in_swiftread` tool instead; the script works without it.

## What it opens

- Plain text and Markdown, up to 100,000 characters.
- UTF-8 `.md` and `.txt` files, up to 1 MiB.

It doesn't open web pages, PDFs or EPUBs. It sends only the text you ask your
agent to send, never the whole conversation.

## Install

Pick the line for your agent. Each one installs the same skill. The Claude Code,
Codex and Gemini CLI versions also connect SwiftRead's MCP server.

**skills.sh** (Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot and
[others](https://skills.sh)), from your project folder:

    npx skills add swiftread/swiftread-agent-plugin

The installer needs Node.js 22.20 or later. Add `-g` to install it for all your
projects, or `-a claude-code` to choose one agent.

**Claude Code plugin:**

    claude plugin marketplace add swiftread/swiftread-agent-plugin
    claude plugin install swiftread@swiftread

**Codex plugin** (Codex CLI):

    codex plugin marketplace add swiftread/swiftread-agent-plugin
    codex plugin add swiftread@swiftread

You can also install it from `/plugins` inside `codex`. Start a new session
before you use it.

**Gemini CLI extension:**

    gemini extensions install https://github.com/swiftread/swiftread-agent-plugin

**Perplexity:** upload this repository as a custom plugin from the Plugins page.

**Any other MCP client:** connect SwiftRead's MCP server by its URL, as
[docs/remote-mcp-server.md](docs/remote-mcp-server.md) explains.

The [claude-plugin](claude-plugin) folder holds the version for Claude's plugin
directory. It uses only the MCP server and contains no script.

## Requirements

The script needs Node.js 18 or later and network access to SwiftRead. It opens
your browser on macOS, Windows and Linux desktops. In a remote or cloud session
it prints the link instead, so you can open it on your own device.

If your agent runs commands in a sandbox without network access, allow network
access for this one command when the agent asks.

## Using the script directly

    node skills/read-in-swiftread/scripts/read-in-swiftread.mjs --file examples/sample.md
    pbpaste | node skills/read-in-swiftread/scripts/read-in-swiftread.mjs --title "Clipboard"

Run it with `--help` for every option. [docs/reading-handoff-v1.md](docs/reading-handoff-v1.md)
describes the request it sends and the answers it understands.

## Privacy

The text you choose is sent to SwiftRead to make a private link. The script and
the MCP server both send it to `mcp.swiftread.com` and nowhere else. It is stored
encrypted, and only the link can open it. The link works for 30 minutes and
opens at most 5 times.

The stored text is deleted within 5 minutes after the link expires. A record
without your text (the time, its rough size and which app sent it) is kept to
prevent abuse. When an app creates a SwiftRead reading link for you, we use a
keyed, one-way hash of the sending IP address to limit how many links it can
create. We delete that record during the first scheduled cleanup after 24
hours. If you save the reading to your SwiftRead library, it is kept like any
other saved reading.

The script never prints the text or puts it in a URL; the link carries a random
token instead. Anyone who has the link can open the text until it expires, so
don't post it publicly.

Read SwiftRead's [privacy policy](https://swiftread.com/privacy-policy) and
[terms](https://swiftread.com/terms). For help, visit
[swiftread.com/help](https://swiftread.com/help).

## License

[MIT](LICENSE)
