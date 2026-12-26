# Reading handoff, version 1

This is the request the `read-in-swiftread` script sends and the answers it
understands. It is a stable public interface: version 1 only gains optional
fields and new error codes, so this script keeps working as SwiftRead changes.

## Create a link

    POST https://mcp.swiftread.com/reading-handoffs
    Content-Type: application/json

    {
      "text": "# Notes from a harbor walk\n\nThe tide was low when we started.",
      "title": "Harbor walk",
      "format": "markdown",
      "host": "agent_skill"
    }

- `text` (required): 1 to 100,000 characters, counted as JavaScript string
  length. It must contain a non-space character and no NUL character. It is
  kept exactly as sent.
- `title` (optional): one line, up to 200 characters after trimming. Without
  it, SwiftRead shows "From your assistant".
- `format` (optional): `markdown` (the default) or `text`.
- `host` (required): who is asking, for SwiftRead's own counting only. This
  script sends `agent_skill`.

A successful answer is `201 Created`:

    {
      "contractVersion": 1,
      "url": "https://app.swiftread.com/extension/handoff#t=<43-character token>",
      "expiresAt": "2026-01-01T12:30:00.000Z",
      "maxOpens": 5
    }

The token is in the `#` fragment, so browsers leave it out of the request for
the reader page and out of the referrer. The reader page then sends the token to
SwiftRead to get the text. The link works for 30 minutes and opens up to 5
times. Opening the original link again counts as another open; reloading the
reader doesn't.
A client must refuse any `contractVersion` it doesn't know. This script prints
or opens only links that are exactly
`https://app.swiftread.com/extension/handoff#t=<43 base64url characters>` and
refuses anything else.

## Errors

Errors are JSON, for example `{"error": "rate_limited", "message": "...", "retryAfterSeconds": 600}`.
Clients should rely on `error`, not `message`, and treat unknown codes as a
general failure.

| Status | `error` | Meaning |
| --- | --- | --- |
| 400 | `invalid_document` | The text, title or format is outside the limits above. |
| 400 | `invalid_request` | The request isn't valid JSON or has an unknown `host`. |
| 404 | `disabled` | Opening text isn't available right now. Treat any 404 this way. |
| 413 | `invalid_document` | The request is larger than 1 MB. |
| 429 | `rate_limited` | Too many requests. Wait for `Retry-After` / `retryAfterSeconds`. |
| 410 | `expired`, `exhausted` | A link has expired or was opened too many times. |
| 500 | `server_error` | Something went wrong on SwiftRead's side. Try again later. |

Every response carries `Cache-Control: no-store`.
