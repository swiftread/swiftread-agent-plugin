# SwiftRead for Claude

Open an answer or a text file you choose in SwiftRead, and read it your way.

Ask Claude something like "open your last answer in SwiftRead" or "open notes.md
in SwiftRead". Claude sends that text to SwiftRead and gives you a link that
opens it in SwiftRead's reader in your browser. The link works for 30 minutes and
opens up to 5 times. Reading works without a SwiftRead account.

## What's inside

- **A connector** to SwiftRead's MCP server at `mcp.swiftread.com`. It has one
  tool, `open_in_swiftread`, and needs no sign-in.
- **A skill**, `read-in-swiftread`, that tells Claude when to use the tool and to
  send your text complete and unchanged.

The plugin has no scripts, and it runs nothing on your computer.

## What it opens

Plain text and Markdown, up to 100,000 characters. It doesn't open web pages,
PDFs or EPUBs. It sends only the text you ask Claude to send, never the whole
conversation.

## Privacy

The text you choose is sent to `mcp.swiftread.com` to make a private link, and
nowhere else. It is stored encrypted, and only the link can open it.

The stored text is deleted within 5 minutes after the link expires. A record
without your text (the time, its rough size and which app sent it) is kept to
prevent abuse. When an app creates a SwiftRead reading link for you, we use a
keyed, one-way hash of the sending IP address to limit how many links it can
create. We delete that record during the first scheduled cleanup after 24
hours. If you save the reading to your SwiftRead library, it is kept like any
other saved reading.

Anyone who has the link can open the text until it expires, so don't post it
publicly.

Read SwiftRead's [privacy policy](https://swiftread.com/privacy-policy) and
[terms](https://swiftread.com/terms). For help, visit
[swiftread.com/help](https://swiftread.com/help).

## License

[MIT](LICENSE)
