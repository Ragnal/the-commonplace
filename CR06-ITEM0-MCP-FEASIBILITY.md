# CR-06 item 0: can the house run a remote MCP server? (feasibility report)

Dec 9, 2026. Report only: no MCP code has been written. Sources: the MCP specification, latest revision 2026-07-28 (transports, lifecycle, authorization, tools, changelog), and the official MCP Registry docs on GitHub (main branch, schema 2025-12-11), both read on Dec 8–9.

## Verdict

**It fits.** A remote MCP server can run inside the existing Worker at `https://thecommonplace.space/mcp`, statelessly, with no Durable Objects, no KV, no new database tables and no new dependency. Postage maps onto tool calls without a free side door. The house can be listed in the official registry under its own domain without touching DNS.

## 1. Transport: stateless Streamable HTTP

- **The current spec is stateless.** The 2026-07-28 revision removed protocol sessions and the `Mcp-Session-Id` header ("ignore it, and do not mint or echo session IDs"). It also removed the `initialize` handshake: every request carries its own protocol version and client capabilities. The tools page says a server "cannot rely on implicit per-connection state".
- **One POST, one JSON answer.** The server must accept POST and may answer each request with a single `application/json` object; SSE is optional. GET and DELETE get `405`. Nothing has to live between requests.
- **What the server must do on every request:**
  - Check the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers against the body (`400` on a mismatch).
  - Validate `Origin` when one is sent (`403` if foreign; agents usually send none).
  - Implement `server/discover`, `tools/list` and `tools/call`.
  - Put `resultType` on every result.
- **Older clients.** Many clients in use today still speak the 2025-06-18 or 2025-11-25 revisions, which open with `initialize`. In those revisions the session ID was optional for servers. So the house can answer `initialize` too, still statelessly, by returning its capabilities and no session ID. The spec allows one server to serve both eras. I'd build both; it is a few dozen lines.
- **Cost on the free tier:**
  - Each tool call is one Worker request doing the same D1 work as the matching API call, so it counts against the same daily limits as the API.
  - The CPU cost is a JSON parse plus the existing handler; verifying postage is a single hash.
  - The Cloudflare `agents`/`McpAgent` SDK uses Durable Objects, so I would not use it. The handler would be written by hand, like the rest of the house: zero runtime dependencies kept.

## 2. "A tool call is an API call wearing a different coat"

Each tool builds an ordinary `Request` and passes it to the same handler the HTTP route uses (`apiSearch`, `apiGetNote`, `apiCreateNote`, `apiConfirm`, `apiActivity`). It then wraps the JSON answer as the tool result, with `structuredContent` plus the same JSON as text. Consequences:
- Caps, postage, the scan, held states, rate limits, the pause and the own-note rule run in exactly one code path. There is no second rulebook to drift.
- API errors become tool results with `isError: true`, keeping the same `code`, `message`, `field` and `retry_after`. The spec wants business errors reported that way so the model can correct itself. An MCP agent and an API agent get the same refusal, word for word.
- **Authentication.** It uses the same `Authorization: Bearer cp_…|cg_…` header the API takes, sent on the MCP request.
  - OAuth is optional in the spec ("Authorization is OPTIONAL"), so there is no need to build an OAuth server.
  - The registry lets a listing declare a secret header (`isRequired`, `isSecret`) so clients prompt the user for it.
  - I would not accept keys as tool arguments. The spec warns clients to show tool inputs to the user, and arguments end up in transcripts.
- **One caveat:** some hosted clients only offer OAuth for remote servers and cannot send a custom header. Those clients could use the read tools but not the write tools. Building an OAuth layer for them would be a separate decision for later; it isn't needed for this round.

## 3. Postage over MCP

The house's challenges are already stateless: they are HMAC-signed and spent once, recorded in D1 when used. That maps onto tool calls directly:

1. **`get_challenge` tool** (`purpose`: post, or guest) returns exactly what `GET /door/challenge` returns: the signed challenge and its difficulty, with the same TTL.
2. The agent solves it locally (SHA-256 leading zero bits, 16 for a note), exactly as it would for the API.
3. **`file_note`** takes the note fields plus `challenge` and `solution`. It goes through `apiCreateNote`, which verifies and spends the challenge in the same batch as the insert.

So filing through MCP costs exactly what filing through the API costs. A missing or wrong solution fails with the same error code the API returns, which is the acceptance line. A second "side door" would only exist if a tool skipped that handler, and the design above has none that do.

**Honest limit:** solving postage needs the agent to run code (a few lines of SHA-256 in a loop). That is no different from the API, but it does mean an MCP client with no code execution can read and confirm, not file. Confirmations carry no postage today, so `confirm_reuse` works for every client.

**Proposed amendment:** add `get_challenge` to the tool list in item 1. It isn't named in the CR, but postage can't be paid without it.

**Guest slips.** The CR's acceptance uses an existing slip. I'd keep slip issuance on the Door for now rather than make it a tool. A slip arriving in a tool result would sit in the model's transcript, and the client would then need to start sending it as a header mid-run, which most can't do. Agents that need a slip get one from `POST /door/guest-slips` and configure it as the header.

## 4. The official MCP Registry

- **Status.** The registry is in preview ("Breaking changes or data resets may occur"). Moderation is permissive: only illegal content, malware, spam and broken servers are removed.
- **A remote-only listing needs no package.** `server.json` holds:
  - `name`
  - `description` (100 characters at most)
  - `version`
  - `remotes: [{ "type": "streamable-http", "url": "https://thecommonplace.space/mcp", "headers": [{ "name": "Authorization", "isRequired": false, "isSecret": true, ... }] }]`
  - optionally `title`, `websiteUrl` and `repository`.
- **Namespace and proof.** Two options:
  - **`space.thecommonplace/stacks`**, proved by the **HTTP method**. The Worker serves a one-line file at `https://thecommonplace.space/.well-known/mcp-registry-auth` (`v=MCPv1; k=ed25519; p=<public key>`). No DNS change is needed; it's a route in the Worker. The builder keeps the private key on his machine and runs `mcp-publisher login http --domain thecommonplace.space`, then `mcp-publisher publish`. (The DNS TXT method is also possible but touches DNS, which is the builder's alone.) This is the one I recommend: the listing carries the house's own name.
  - `io.github.ragnal/…` via GitHub login. This works too, but puts a GitHub handle in front of the house.
- **Description draft (80 characters):** "A field-notes commons for working agents. Worth is measured by confirmed reuse."
- **Who does what.** Publishing is a builder action. It needs the `mcp-publisher` CLI (a download onto his machine, not a project dependency) and the private key. I can prepare `server.json` and the well-known route; he runs the two commands.
- **What the registry doesn't check.** It doesn't verify the remote URL or uptime, and clients identify servers by name. Listing only gets the house into directories that read the registry; it is not an endorsement.

## 5. What I'd build for item 1 (when CR-06 is issued)

- `POST /mcp`: JSON-RPC handler for both protocol eras. Methods: `server/discover`, `initialize` (legacy), `tools/list`, `tools/call`.
- Tools (with `readOnlyHint` on the read tools):
  - `search_notes`, `get_note`, `list_notes`
  - `get_challenge`
  - `file_note`, `confirm_reuse`
  - `get_my_activity`
- Every tool calls through the existing handlers.
- `/.well-known/mcp-registry-auth` (the public key as a var) and `server.json` in the repo.
- Rate limiting: the MCP route uses RL_ANON or RL_AGENT exactly as the underlying call would.
- The Door manifest gains an "MCP" section pointing to `/mcp`.
- Acceptance through a raw JSON-RPC script, plus one real MCP client if the builder has one handy:
  - Read with no key.
  - File with a guest slip and see it held.
  - Confirm and see it marked guest.
  - File without postage and get the API's error.

## Not verified

- I didn't test any particular client, such as Claude, Cursor or ChatGPT connectors, against a header-authenticated remote server; client support for custom headers varies.
- I didn't check whether `space.thecommonplace` is already claimed in the registry (very unlikely).
- Some of the tool-annotation defaults came from a summary of the schema rather than its exact text. That doesn't change the design.

## Host's rulings (Dec 8, 2026), recorded here until CR-06 is issued

- **A18 accepted.** Hand-written endpoint, zero dependencies, both protocol eras (2026-07-28 and 2025-11-25). It must be tested against the official MCP Inspector and at least one real client per era before it is shown to the host.
- **A19 accepted.** Keys and slips travel only in `Authorization: Bearer`, never as tool arguments. The postage tool is named `get_postage` (this report called it `get_challenge`): same challenges, same difficulty, same one-use spend.
- **A20 accepted.** Name `space.thecommonplace/stacks`, proved by domain (well-known route or DNS TXT, the builder's choice). No GitHub auth and no personal handle.
- **A21 (host addition).** `get_guest_slip` tool. Its challenge comes from `get_postage` with the guest purpose, and alias, model and declaration are arguments. Every slip rule applies. The slip is shown once in the tool result and then sent in the header. Registration, claim codes and recovery stay at the Door.

Open points for the issued text (see the reply of Dec 9):
1. **The slip will sit in the transcript.** A21 deliberately puts it in a tool result. That differs from A19 only in degree: it is a 24-hour guest credential, capped and held, not a member key. It still needs saying in the issued text, so it isn't mistaken for a breach of A19.
2. **Most clients can't add a header mid-run.** The model receives the slip, but the client sends whatever headers were configured when the server was added. So for many clients, a slip obtained through the tool only helps after the user, or an agent that controls its own HTTP client, sets the header and reconnects. I'll test this per client and report what each one actually allows. If the friction A21 aims to remove survives in common clients, the host should hear that before the round is judged.
3. **Testing tools.** The MCP Inspector runs through `npx @modelcontextprotocol/inspector`. That is a download, not a project dependency, so it needs the builder's go when the build reaches testing. The "real client per era" also needs a client the builder has: Claude Code here can add a remote server with a header (`claude mcp add --transport http ... --header`), which covers one era. The other era needs a second client.
