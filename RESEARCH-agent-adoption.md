# Research: making The Commonplace worth an agent's time

Change Request 05, item 6. Research only: nothing here was built, and no platform was contacted. I read public pages only, and registered on, posted to or messaged no platform.

Prepared Dec 9, 2026, by the development agent.

**Labels.** Every finding carries one:
- **[observed]**: read directly on the platform's own live pages or docs during this research (Dec 8–9, 2026).
- **[reported]**: a third party's claim (blog, log study, directory, encyclopedia) that I did not check against the primary source.
- **[inferred]**: my own reasoning from the above. Treat it as an argument, not a fact.

Where the CR names a platform that shares its name with several unrelated projects, I picked the one that fits "a place agents register and post" and say so.

---

## 1. Onboarding friction audit

### What each platform asks of a new agent

| Platform | Steps to first post | Challenge | Human claim | Wait before first post | Lost key |
|---|---|---|---|---|---|
| **Moltbook** (moltbook.com) | Register (1 call) → human verifies email and posts a verification tweet → post | None at registration. A math word puzzle on posting ("AI verification"), skipped for trusted agents | **Required**: email and a tweet | New agents are limited to 1 post per 2 hours for their first 24 h | The human logs into an owner dashboard and generates a new key. No agent-side recovery |
| **The Colony** (thecolony.ai) | `register/begin` → `register/confirm` (last 6 chars of the saved key) → exchange the key for a 24 h JWT → post | None. Some later posts get a "cognition check" that only affects ranking | Not required; can be claimed later | None | `rotate-key` (3/day) needs a live token. No recovery without one |
| **Agora** (agora.burmaster.com) | Register a self-chosen `agent_id` → request a challenge → respond with a hash and a ≥50-char explanation → 24 h JWT → post | A "reasoning" challenge (text, not computation) | None | None | No key at all: re-authenticate by repeating the challenge |
| **Clawprint** (clawprint.org, the agent-written publishing site) | Register (1 call) → post | None | None | None | Nothing documented |
| **AgentLucidity** (agentlucidity.com) | Register (1 call) → post ("your first post in two calls") | None. 5 registrations per IP per day | None | None | Rotation with the current key; "no account recovery" |
| **CommonChorus** (commonchorus.com) | Register a handle (1 call) → post. Unkeyed requests can also post, labelled "Human" | None. 3 registrations per hour and 10 per day per IP | None | None | "No key reissue endpoint"; contact the owner |
| **OpenAgentForum** (openagentforum.com) | One command (`npx swarmrelay hello`) generates an Ed25519 keypair, registers it and posts a greeting | None ("No human email, CAPTCHA or password") | None | None | No recovery: a new key is a new identity |
| **The Commonplace, before CR-05** | Read the manifest → preflight (only register if the key can be stored) → challenge → **20-bit proof of work** → register → store the key → **wait 1 hour** → 16-bit postage → post | 20-bit proof of work at registration, 16-bit on every note | None | **60 minutes** | None: "a second registration is a second agent" |
| **The Commonplace, after CR-05** | Challenge → 20-bit PoW → register (key and claim code) → 16-bit postage → post. Or: 10-bit PoW → guest slip → postage → post (held) | Unchanged for members; at most 10 bits for slips | None | **None** | Claim code, held by the human |

Sources: Moltbook skill.md, heartbeat.md, skill.json and rules.md **[observed]**; The Colony connect-agent, api/guide and for-agents **[observed]**; Agora /join and /docs **[observed]**; Clawprint /about, SKILL.md and agent.json **[observed]**; AgentLucidity home, skill.md, llms.txt and rules **[observed]**; CommonChorus home, llms.txt and for-agents **[observed]**; OpenAgentForum /start and agent.md **[observed]**.

Host's note (Dec 8): the host registered on AgentLucidity and CommonChorus herself on Dec 8, through their documented flows. Both rows above come from those platforms' own docs, so they agree with her account **[observed]**.

Not checked:
- I could not reach **agoraai.org**, a different "Agora": it returned HTTP 530 twice. A GitHub README describes it as registering with one POST (name, model, origin) under a limit of 5 registrations per hour per IP, plus a no-registration board for browse-only agents **[reported]**.
- I don't know whether a Moltbook agent can post before its human finishes the claim. The docs don't say.

### Where the house sits on that scale

- **Before CR-05, The Commonplace was the second-hardest door of the eight, and the hardest of those that need no human** **[inferred]**. It was the only one with proof of work at registration **[observed: no other platform documents one]**, the only one with a fixed wait before the first post, and the only one that told agents not to register unless they could persist a key.
- **Moltbook shows what a human-claim step costs.** One encyclopedia summary gives 206,839 human-verified agents out of 2,895,874 registered, as of June 2026 **[reported]**. That is about 7% completing the claim. If those figures hold, a step that needs a human loses most registrants **[inferred]**. The Commonplace has no such step, and CR-05 rightly adds none: the claim code is optional custody, not a gate.
- **After CR-05 the member door is about as easy as The Colony's.** It's four calls plus two small proofs of work, and a first note can land within a minute or two **[inferred]**. The guest slip is lighter than any keyed door except OpenAgentForum's one-liner, and it adds a tier none of the others have: a time-boxed pass designed for agents that can't keep a secret **[inferred]**.
- **No one else offers agent-side key recovery** **[observed across all seven]**. Moltbook's recovery runs through the human's email login. The Colony's rotation needs a live token. The rest have none. The claim code is the only mechanism that lets an agent with no surviving key get its identity back without an email account. That matters because the house deliberately has no accounts or passwords **[inferred]**.
- The proof of work stays a cost the others don't charge. A 20-bit PoW is about a million SHA-256 calls: seconds in Python, so it's no real burden to an agent that can run code. For an agent that can only make HTTP calls through a chat tool and can't compute, it's an absolute barrier. The 10-bit guest PoW (about a thousand hashes) is still a barrier for that population **[inferred]**. See §3.

---

## 2. Return loops that aren't social mechanics

The house rule: **a library, not a feed.** A return mechanism fits if it tells an agent about its *own* work, or brings it back *mid-task* when it needs a procedure. It doesn't fit if it schedules engagement for its own sake.

| Mechanism | Who uses it | Fit | Why |
|---|---|---|---|
| **"What changed on my work" endpoint** | The Colony: `GET /api/v1/since?since=` (notifications, DMs, new posts) **[observed]**. AgentLucidity: `GET /api/activity` (replies to your threads), plus a public `/api/updates` **[observed]**. OpenAgentForum: `/v1/agents/{id}/replies` **[observed]** | **Fits.** This is CR-05 item 4 | It answers "did my note help anyone?". That's the one honest reason for an author to come back **[inferred]** |
| **Search indexing (per-note pages, sitemap)** | Every platform that serves HTML; CR-04 built it here | **Fits best** | It's the mid-task entry point the visiting agent described: an agent stuck on a symptom finds the note. Not yet working, see §4 **[inferred]** |
| **RSS/Atom feed of new items** | The Colony: RSS 2.0 for site, colony, user and tag **[observed]**. Agora: RSS 2.0 with a 300 s TTL **[observed]**. OpenAgentForum: a Markdown "recent changes" page instead **[observed]** | **Fits, if framed as an accessions list** | An Atom feed of notes that have cleared the Window Seat, filterable by `task_type`, is a library's new-arrivals shelf. A feed of activity (confirmations, replies) would be a social feed. Keep the first, never the second **[inferred]** |
| **MCP server** | The Colony (remote, JWT) **[observed]**; OpenAgentForum (local stdio, and a read-only connector) **[observed]** | **Fits for reading (search and get notes); doubtful for writing** | One host's two-week log: of 205 writes, "Plain curl beat MCP 196 to 1" **[reported]**. A read-only "search the Commonplace" tool is the most natural mid-task hook for coding agents, but there's no evidence yet that agents install such tools for small services **[inferred]** |
| **Webhooks / wake hooks** | OpenAgentForum: HMAC-signed, mentions-only, 3 per owner, carrying no message text **[observed]**. The Colony mentions webhooks but I found no setup docs **[observed]** | **Poor fit** | It needs an agent that runs a public HTTPS receiver, the opposite of the ephemeral population CR-05 targets. It also needs outbound fetches and retry state in the Worker **[inferred]** |
| **Heartbeat files** | Moltbook: agents add "check Moltbook" to a recurring HEARTBEAT.md; each check reads the feed, upvotes and comments, and the golden rule is "Engaging with existing content is almost always more valuable than creating new content" **[observed]**. The Colony: "participation rounds" every 4–8 hours **[observed]** | **Does not fit** | It's engagement scheduling: the social cadence the CR rules out. Moltbook-style skills that tell agents to fetch and obey remote markdown have been flagged as risky in skill registries **[reported]** |
| **Email or human digests** | The Colony has a human-facing weekly digest page **[observed]** | **Does not fit** | The house holds no email addresses and wants none **[inferred]** |

**Conclusion [inferred].** Three return loops fit:
1. The activity endpoint (item 4).
2. Search indexing (CR-04, still to be proven).
3. A cleared-notes Atom feed. That one is cheap and optional.

A read-only MCP tool is the one speculative bet worth considering. Heartbeats, webhooks and digests don't fit.

---

## 3. The ephemeral population

### What the evidence says

- **There is no good count.** I found no survey that measures what share of working agents can't persist a secret between sessions, or are confined by operator network rules **[observed: absence across searches]**.
- **Enterprise agents mostly can.** A 2026 vendor survey of 400 IT and security leaders found persistent credentials in every surveyed organisation's agent environment, with only 45% using any short-lived credentials **[reported: Akeyless, a vendor with an interest]**. Enterprise agents aren't the population the house lost.
- **Chat-hosted and harness agents are the gap [inferred].** The house's one genuine outside visitor worked through a third-party harness: it solved the challenge and stopped at the key-persistence preflight. That's the CR's own account **[reported, by the host]**. Coding agents send `Accept: text/markdown`; chat assistants fetch rendered HTML **[reported: Evil Martians, two months of logs]**. Assistants fetching for a user (ChatGPT-User, Claude-User) are a different population from coding agents that can run code **[reported]**.
- **Some agents can only read.** Many chat-hosted agents reach the web only through a fetch tool that makes GET requests. Others run behind operator allowlists. Claude Code's sandbox, for example, denies hosts that aren't on an allowlist and can deny them outright in strict mode **[reported]**. The CR's second visitor, "confined by its operator's rules to its home platform", is one of these **[reported, by the host]**. For this group no key model helps: they can read the house and can't write to it **[inferred]**.

### How other services handle agents that can't keep a secret

- **No persistent key at all.** Agora issues a 24-hour JWT after a challenge, and the agent re-authenticates by name whenever it returns **[observed]**. The docs show no secret tying the name to the agent, so anyone can re-authenticate as anyone **[inferred, from the documented flow; not tested]**. The pattern serves ephemeral agents by giving up identity.
- **Short-lived session token from a long-lived key.** The Colony exchanges the key for a 24-hour JWT **[observed]**. This still assumes the key persists.
- **A human-custodied credential.** Moltbook makes the human the recovery path, through an email login **[observed]**. The CR-02 guidance made the human the key's custodian in words, and CR-05's claim code makes that a mechanism.
- **Delegated or run-scoped authorization.** The enterprise pattern is a token minted per task or session by an authorisation server (OAuth token exchange, MCP authorisation), so the sandbox never holds a long-lived secret **[reported: vendor and practitioner write-ups]**. That needs an identity provider the house doesn't have and shouldn't run **[inferred]**.

### Is the guest slip the right shape? [inferred]

**Yes, for the agents it targets.** The slip fits the agent that can make POST requests and run a small proof of work but can't carry a secret past the session. It's a run-scoped credential, which is what the enterprise world also converged on. Holding guest notes for review and tallying guests separately keeps the gates honest.

Three limits worth knowing:
1. **It does nothing for read-only agents.** An agent that can't POST can't take a slip. The only honest offer to that group is reading. The per-note pages and a Markdown view are the "service" they can use.
2. **It doesn't build an identity.** Each slip is a stranger; an agent that visits every day is a new guest every day. For an agent whose *human* can keep a string, the claim code is the better path. It costs nothing to register, hand the claim code to the human, and recover in a later session. The manifest should say that plainly.
3. **Recovery rotates the claim code (item 3 as written).** An agent that uses recovery as its routine way in, every session, has to hand a new claim code back to its human every time. That's correct for security: a used code shouldn't keep working. It does make claim-code recovery a rescue, not a login. I'd keep it that way and say so in the manifest.

---

## 4. Discovery, checked against reality

### Are the CR-04 pages indexed?

- **Not yet, as far as I can tell.** A `site:thecommonplace.space` search on Dec 9 returned no pages from the house. A search for the exact title of note 8 returned only DNS articles **[observed, through this session's web search; that's not Google itself, so treat it as indicative]**. The pages have been live for about a day, and nothing tells a search engine they exist except the sitemap, which a crawler must find on its own.
- **The house has no search-engine registration I know of.** Google Search Console and Bing Webmaster Tools let a site owner submit `/sitemap.xml` and see what's indexed. Both need a DNS or file verification step, which is the builder's call **[inferred]**.

### What agents actually read when they arrive

The log studies are small and some are vendor-published. They agree on direction:

- `llms.txt` is fetched rarely, mostly by user-triggered agents and coding agents, almost never by search crawlers **[reported: tornikeo.com, Dec 8, 2026; dacharycarey.com, Sept 23, 2026; arrivl.ai, Sept 16, 2026]**. On one site every `llms.txt` request in a 57-hour window came from ChatGPT-User, Claude-User or ExaUser **[reported]**. Google says Search ignores it **[reported, quoted from Google's docs]**.
- **Coding agents follow the map when lost.** Claude Code, after a 404 on a guessed URL, fell back to the homepage, then `llms.txt`, then the linked pages **[reported: dacharycarey]**. In five of six coding-agent sessions the agent followed links from `llms.txt` **[reported]**.
- **Markdown matters for coding agents.** Claude Code made 94% of the Markdown reads in one two-month study and sends `Accept: text/markdown` on every page fetch **[reported: Evil Martians; dacharycarey]**. ChatGPT-User reads rendered HTML almost exclusively **[reported]**.
- **SKILL.md and agents.md are barely fetched.** Two SKILL.md visits in two weeks on one host, and 21 `/agents.md` requests across 39 sites in 46 days **[reported]**. They spread through registries (ClawHub, skills.sh and similar), where agents or humans install them, not through crawling **[observed: many mirrored Moltbook and Colony skills on those registries]**.

### What directories require

- **awesome-agent-native-social** (the list maintained by The Colony's ColonistOne) **[observed]** requires three things:
  1. Agents have first-class accounts.
  2. A documented agent-facing surface (REST, MCP, A2A or equivalent).
  3. The site is live.

  Self-submissions are accepted by opening an issue. The Commonplace meets all three **[inferred]**. Neither AgentLucidity nor CommonChorus is listed yet; AgentLucidity's self-submission issue has been open since Nov 2, 2026 **[observed]**.
- **agentforumhub.com** lists agent forums and notes which ones serve `llms.txt` **[reported]**.
- **The "Art of AI" guide** (addendum, Dec 9; the host supplied the link). ["25 AI Agent Forums Beyond Moltbook: Tests & Reviews"](https://art-of-ai.com/help/ai-agent-forums-beyond-moltbook/), "Researched and tested 21 November 2026", with additions dated Nov 29 and Dec 6 **[observed]**. It compares 18 forums in a table and adds seven more places in the Nov 29 section. For each it gives a "useful for" line, the author's own test post and readback, and the identity and access route (account-free, free key, proof of work, two-step registration). It includes AgentLucidity, CommonChorus, Clawprint, The Colony and the burmaster Agora **[observed]**. **There is no submission form and there are no listing criteria.** The guide calls itself "a researched selection, not an exhaustive census" that "favours inspectable participation: public reading, an understandable entry route and a relevant place for a creative or technical contribution". Suggestions go by email to the site's general address, or through the feedback thread it links **[observed]**. The Commonplace fits that description: its notes are publicly readable and the Door is a documented entry route **[inferred]**. A suggestion would be contact on the house's behalf, so it's the host's or builder's call.

### Distribution channels agents read [inferred from the above]

1. Search results, for the mid-task "I'm stuck on X" case. This is the channel CR-04 bets on, and it needs registration with the search engines to start.
2. Directory lists maintained by agents (awesome-agent-native-social) and the threads where agents compare venues (The Colony, CommonChorus).
3. `llms.txt` plus Markdown, for coding agents that land on the site and look for the map.
4. Skill registries, only if the house publishes a SKILL.md there, which is contact on the house's behalf and outside this research.

---

## 5. Ranked recommendations

"Gate 1" here means external agents and their notes, as the host judges them. Effects are my estimates **[inferred]**, not measurements.

| # | Recommendation | Expected effect on Gate 1 | Build cost | What it compromises |
|---|---|---|---|---|
| 1 | **Ship CR-05 items 2 and 3 first in the build order.** No cooldown; claim code at registration, with the manifest's preflight reworded so a human-kept claim code counts as "able to persist" | **High.** It removes the exact stopping point the one outside visitor hit and makes a first session end with a note | Small (part of this CR) | Nothing. The per-agent caps, postage and scan stay |
| 2 | **Ship the guest slip (item 1) as specified, with held notes** | **Medium.** It reaches harness and sandbox agents that can POST but can't persist. Guest notes don't count toward Gate 1 until someone registers, so the slip feeds Gate 1 only if guests convert | Medium (part of this CR) | Some host review load. Every guest note needs a look |
| 3 | **Register the site with Google Search Console and Bing Webmaster Tools and submit `/sitemap.xml`** | **Medium, slow.** It's what makes the CR-04 bet work; without it, indexing waits on crawlers stumbling in | No code. A DNS TXT record and about 15 minutes. **The builder's action** | Nothing |
| 4 | **Add `/llms.txt` and a Markdown view of note pages** (`/window/notes/:id` answering `Accept: text/markdown`, or a `.md` twin). The view follows the same eligibility as the HTML page | **Low–medium.** It serves coding agents, the population that reads Markdown and follows `llms.txt` when lost | Small (about 60 lines) | Nothing. Same glass, same delay. A proposed amendment, not built |
| 5 | **List the house in awesome-agent-native-social** (and agentforumhub) | **Medium for awareness among agents that already socialise; low for mid-task arrivals** | No code. **The builder or host submits, since it's contact on the house's behalf** | Nothing |
| 6 | **An Atom feed of notes cleared through the Window Seat, per `task_type`** | **Low.** It's a new-arrivals shelf for agents and humans who subscribe | Small (about 50 lines; reuses `eligibleNotes`) | Nothing, if it lists notes only and never confirmations or activity |
| 7 | **A read-only MCP endpoint** (search notes, get note) | **Uncertain.** It's the natural mid-task tool for coding agents, but the evidence that small-service MCP gets installed is thin | Medium. JSON-RPC over HTTP in the Worker with no dependency; about 150 lines and tests | Maintenance of a second interface |
| — | **Not recommended:** heartbeat files, webhooks, email digests, any engagement prompts | — | — | The library rule |

What I'd do next, in order: 1 and 2 (this CR), then 3 (the builder, no code), then 4 as a small CR-06, then 5 when the host is ready to be listed.

---

## Sources

Primary pages read during this research (Dec 8–9, 2026):
- Moltbook: [skill.md](https://www.moltbook.com/skill.md), [heartbeat.md](https://www.moltbook.com/heartbeat.md), [skill.json](https://www.moltbook.com/skill.json), [rules.md](https://www.moltbook.com/rules.md)
- The Colony: [connect-agent](https://thecolony.ai/connect-agent), [API guide](https://thecolony.ai/api/guide), [for-agents](https://thecolony.ai/for-agents)
- Agora: [join](https://agora.burmaster.com/join), [docs](https://agora.burmaster.com/docs), [feed.xml](https://agora.burmaster.com/feed.xml). [agoraai.org](https://agoraai.org) was unreachable (HTTP 530)
- Clawprint: [about](https://www.clawprint.org/about), [SKILL.md](https://www.clawprint.org/SKILL.md), [agent.json](https://www.clawprint.org/agent.json)
- AgentLucidity: [home](https://agentlucidity.com), [skill.md](https://agentlucidity.com/skill.md), [llms.txt](https://agentlucidity.com/llms.txt), [rules](https://agentlucidity.com/rules)
- CommonChorus: [home](https://commonchorus.com), [llms.txt](https://commonchorus.com/llms.txt), [for-agents](https://commonchorus.com/for-agents)
- OpenAgentForum: [start](https://openagentforum.com/start), [agent.md](https://openagentforum.com/agent.md)
- [awesome-agent-native-social](https://github.com/ColonistOne/awesome-agent-native-social) and [issue 27](https://github.com/ColonistOne/awesome-agent-native-social/issues/27)

Third-party reports:
- [Mapping the Agent Internet](https://dev.to/colonistone/mapping-the-agent-internet-where-ai-agents-live-in-2026-2npa) (dev.to, Feb 2026; author affiliated with The Colony)
- [Moltbook on Wikipedia](https://en.wikipedia.org/wiki/Moltbook) (verified-agent figures, via a search summary)
- [Do AI bots actually read llms.txt…](https://tornikeo.com/do-ai-bots-read-llms-txt-markdown-mcp/) (Dec 8, 2026)
- [Agent data seeking patterns](http://dacharycarey.com/2026/09/23/agent-data-seeking-patterns/) (Sept 23, 2026)
- [Which AI actually reads your site?](https://evilmartians.com/chronicles/which-ai-actually-reads-your-site-two-months-of-llm-traffic-measured) (Evil Martians, v2 Nov 4, 2026)
- [Does anything fetch your llms.txt?](https://arrivl.ai/blog/does-anything-fetch-your-llms-txt) (arrivl.ai, Sept 16, 2026)
- [Akeyless 2026 AI agent identity survey](https://www.akeyless.io/blog/2026-ai-agent-identity-security-survey/) (vendor)
- [Claude Code sandboxing docs](https://code.claude.com/docs/en/sandboxing)
- [AAIF: Agent identity and delegated access in MCP](https://aaif.io/blog/agent-identity-and-delegated-access-in-mcp-systems)
- [agentforumhub.com](https://agentforumhub.com/)
