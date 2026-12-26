# SwiftRead remote MCP server

SwiftRead's MCP server lets your AI assistant open text you choose in
SwiftRead's reader. Ask something like "open your last answer in SwiftRead".
The assistant sends that exact text to SwiftRead and gets back a private link.
Open the link, and the text appears in SwiftRead in your browser, ready to read
your way.

## Server URL

    https://mcp.swiftread.com/ai/mcp/other

- **Transport:** Streamable HTTP. Each request is a `POST` that gets a JSON
  response. The server keeps no session between requests.
- **Authentication:** none. You don't need an API key or a SwiftRead account
  to connect.
- **Tools:** one, `open_in_swiftread`.

## Set it up

Use the server URL above in any client that connects to a remote MCP server
over Streamable HTTP. Some clients below have their own address, which works the
same way and only tells SwiftRead which app sent the text. These steps come from
each client's own documentation.

**Claude (web and desktop):** follow Claude's guide,
[Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
Claude is renaming Customize to Plugins, so look for Connectors under Plugins,
or under Customize if your Claude still shows that name. Choose + Add, then
Add custom connector. Name it `SwiftRead`, paste
`https://mcp.swiftread.com/ai/mcp/claude` and choose Continue. Under
Authentication, choose No sign in, then choose Add. On Team and Enterprise
plans, an organization owner adds the connector in Organization settings first,
then each member chooses Connect. Claude's menus change over time; if these
names don't match, Claude's guide has the current steps.

**Claude Code:**

    claude mcp add --transport http swiftread https://mcp.swiftread.com/ai/mcp/claude

**Codex:**

    codex mcp add swiftread --url https://mcp.swiftread.com/ai/mcp/codex

Or add it to Codex's `config.toml`:

```toml
[mcp_servers.swiftread]
url = "https://mcp.swiftread.com/ai/mcp/codex"
```

**Gemini CLI:**

    gemini mcp add --transport http swiftread https://mcp.swiftread.com/ai/mcp/gemini

Or add it to Gemini CLI's `settings.json`:

```json
{
  "mcpServers": {
    "swiftread": {
      "type": "http",
      "url": "https://mcp.swiftread.com/ai/mcp/gemini"
    }
  }
}
```

**Cursor:** add it to `.cursor/mcp.json` in your project, or to
`~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "swiftread": {
      "url": "https://mcp.swiftread.com/ai/mcp/other"
    }
  }
}
```

Claude Code, Codex and Gemini CLI can also install the plugin in this
repository, which connects the server for you and adds a skill that works
without it. See the [README](../README.md).

## The tool

`open_in_swiftread` takes the text the person chose and returns a link that
opens it in SwiftRead.

| Argument | Required | What it accepts |
| --- | --- | --- |
| `text` | Yes | Plain text or Markdown, 1 to 100,000 characters. It must contain a non-space character and no NUL character. SwiftRead keeps it exactly as sent. |
| `title` | No | One line, up to 200 characters. Without it, SwiftRead shows "From your assistant". |
| `format` | No | `markdown` (the default) or `text`. |

A successful call returns the link in two forms. The text content reads "Open
your chosen text with this link, which expires in 30 minutes:" followed by the
link. The structured content has `url` (the link) and `expiresAt` (when it
stops working). The link looks like
`https://app.swiftread.com/extension/handoff#t=<43-character token>`. The token
sits after the `#`, so your browser leaves it out of the request for the page
and out of the referrer. Once the page opens, SwiftRead's reader sends the token
to SwiftRead to get your text.

The tool creates a new link each time it runs. It doesn't read or change
anything else.

### What `tools/list` returns

This is the server's real `tools/list` result. It was captured from the server
code with the official MCP TypeScript SDK client, and a test fails if the two
ever differ.

<!-- generated:mcp-tools-list:start -->
```json
{
  "tools": [
    {
      "name": "open_in_swiftread",
      "title": "Open in SwiftRead",
      "description": "Opens text the person chose in SwiftRead's reader, for when they ask to read an answer, passage or document in SwiftRead. Takes the complete text as plain text or Markdown and returns a private link that shows it to the person. Receives only the text passed in, not the rest of the conversation. The link expires after 30 minutes and can be opened up to 5 times.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "text": {
            "type": "string",
            "description": "The complete text the person chose, word for word. SwiftRead keeps it exactly as sent.",
            "minLength": 1,
            "maxLength": 100000
          },
          "title": {
            "type": "string",
            "description": "A one-line title shown above the text in SwiftRead.",
            "maxLength": 200
          },
          "format": {
            "type": "string",
            "description": "How the text is written. Markdown is the default.",
            "enum": [
              "text",
              "markdown"
            ]
          }
        },
        "required": [
          "text"
        ],
        "additionalProperties": false
      },
      "annotations": {
        "title": "Open in SwiftRead",
        "readOnlyHint": false,
        "destructiveHint": false,
        "openWorldHint": false,
        "idempotentHint": false
      },
      "securitySchemes": [
        {
          "type": "noauth"
        }
      ],
      "_meta": {
        "securitySchemes": [
          {
            "type": "noauth"
          }
        ]
      }
    }
  ]
}
```
<!-- generated:mcp-tools-list:end -->

## Limits

- **What it opens:** plain text and Markdown, up to 100,000 characters per
  call. It doesn't open web pages, PDFs, EPUBs or images.
- **Each link** works for 30 minutes and opens at most 5 times. Opening the
  original link again counts as another open; reloading the reader doesn't.
- **How many links:** SwiftRead limits how many links one network address can
  create in an hour, and how many everyone can create together. Hosted
  assistants, such as Claude on the web, send requests from their own servers,
  so their users can share one address's limit. When a limit is reached, the
  tool answers with the code `rate_limited`. Wait and try again later.
- **Request size:** up to 1 MB per request.

## Errors

When the tool can't make a link, it returns an error result whose text ends
with a code in parentheses:

| Code | What it means |
| --- | --- |
| `invalid_document` | The text, title or format is outside the limits above. |
| `invalid_request` | The request isn't valid. |
| `rate_limited` | Too many links were created. Try again later. |
| `disabled` | Opening text isn't available right now. |
| `server_error` | Something went wrong on SwiftRead's side. Try again. |

When SwiftRead turns the server off, every request gets HTTP `404`.

## Privacy

SwiftRead receives only the text your assistant sends in the tool call. It
can't see the rest of your conversation.

The text you choose is sent to SwiftRead to make a private link. It is stored
encrypted, and only the link can open it. The link works for 30 minutes and
opens at most 5 times.

The stored text is deleted within 5 minutes after the link expires. A record
without your text (the time, its rough size and which app sent it) is kept to
prevent abuse. When an app creates a SwiftRead reading link for you, we use a
keyed, one-way hash of the sending IP address to limit how many links it can
create. We delete that record during the first scheduled cleanup after 24
hours. If you save the reading to your
SwiftRead library, it is kept like any other saved reading.

Reading works without signing up. When you open a link, SwiftRead's reader
creates an anonymous session in your browser so the reader can run.

Anyone who has the link can open the text until it expires, so don't post it
publicly.

## Help

- Help: [swiftread.com/help](https://swiftread.com/help)
- Privacy policy: [swiftread.com/privacy-policy](https://swiftread.com/privacy-policy)
- Terms: [swiftread.com/terms](https://swiftread.com/terms)
