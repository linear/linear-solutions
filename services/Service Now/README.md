# ServiceNow ↔ Linear

A lightweight connector that runs **inside a ServiceNow instance**. There is no Linear-hosted ServiceNow integration. ServiceNow calls the public Linear GraphQL API, and Linear calls back a Scripted REST endpoint on the instance.

One codebase covers two setups. Only the credentials and webhook verification change.

| | Method A — personal API key | Method B — OAuth app (recommended) |
| --- | --- | --- |
| Use when | A sandbox proof of concept that has to run in hours | Anything a customer will keep |
| Linear identity | The employee who owns the key | The OAuth app (for example “ServiceNow”) |
| Webhook | Open endpoint. The script still re-reads Linear before it writes | HMAC signature and a 60-second freshness check |
| Breaks when | That person leaves, or the key is revoked | The client secret is rotated and not updated |

Source playbook: [ServiceNow ↔ Linear — lightweight connector: two methods](https://linear.app/linear/document/servicenow-linear-lightweight-connector-two-methods-se-playbook-0a771f0becc7).

## What it does

1. **Escalate.** An agent checks *Escalate to engineering (Linear)* on an incident. ServiceNow creates one issue in the target team’s **Triage**, attaches the incident URL (that URL is the idempotency key), and files a Customer Request.
2. **Notes ↔ comments.** A new work note becomes a Linear comment. A Linear comment becomes a work note. Messages this connector wrote are not sent back.
3. **Status.** A Linear state change becomes a work note. `started` also moves the incident to *In Progress*. `completed` asks the agent to review the fix and does **not** resolve the incident.

```mermaid
flowchart LR
  subgraph snow [ServiceNow]
    Incident[Incident]
    Escalate[Escalate business rule]
    Notes[Work-note business rule]
    Client[LinearClient]
    Webhook[POST /webhook]
    Incident --> Escalate
    Incident --> Notes
    Escalate --> Client
    Notes --> Client
    Webhook --> Incident
  end

  subgraph linear [Linear]
    API[GraphQL API]
    Issue[Issue in Triage]
    API --> Issue
  end

  Client -->|issue, attachment, comment, customer request| API
  Issue -->|Issue and Comment webhooks| Webhook
```

## Scripts

| File | Install as | When it runs |
| --- | --- | --- |
| [`LinearClient.js`](LinearClient.js) | Script Include `LinearClient` | Called by the other three scripts |
| [`escalate-to-engineering.js`](escalate-to-engineering.js) | Business rule on Incident | Async, insert and update, order 200 |
| [`sync-work-notes.js`](sync-work-notes.js) | Business rule on Incident | After update, order 300 |
| [`linear-webhook.js`](linear-webhook.js) | Scripted REST `POST /webhook` | Linear sends Issue and Comment events |

`LinearClient` picks the auth mode itself. If `linear.oauth_client_id` and `linear.oauth_client_secret` are both set, it uses OAuth (Method B). Otherwise it sends `linear.api_key` (Method A).

## Flows

### Escalate an incident

Condition: `u_escalate_to_linear` is true and `u_linear_id` is empty.

```mermaid
sequenceDiagram
  participant Agent
  participant Incident
  participant Rule as Escalate rule
  participant Linear

  Agent->>Incident: Check Escalate to engineering
  Rule->>Linear: attachmentsForURL(incident URL)
  alt No issue linked yet
    Rule->>Linear: Find team and its Triage state
    Rule->>Linear: issueCreate
    Rule->>Linear: attachmentCreate (incident URL)
    Rule->>Linear: customerNeedCreate
  end
  Rule->>Incident: Save issue id, URL, and a work note
```

The incident URL is `glide.servlet.uri` plus `incident.do?sys_id=…`. A second save of the same incident finds that attachment and does not create another issue.

Priority map (ServiceNow value → Linear priority): `1→1`, `2→2`, `3→3`, `4→4`, `5→4`. Anything else is Linear priority `0` (no priority). The issue is created in Triage only when the team has Triage enabled and a Triage state exists.

If the Customer Request fails, escalation still succeeds. The failure is logged with `gs.warn`. Any other failure is written back as a work note: `Linear escalation failed: …`.

### Work notes and comments

```mermaid
sequenceDiagram
  participant Agent
  participant Incident
  participant Linear

  Agent->>Incident: Work note
  Incident->>Linear: Comment starting with **ServiceNow INC…
  Note over Linear: That prefix is not echoed back

  Linear->>Incident: Comment
  Incident->>Incident: Work note starting with [Linear]
  Note over Incident: That prefix is not echoed back
```

Outbound, the journal entry is split into author and text. These notes are ignored so the two sides do not loop:

- empty text
- text starting with `[Linear]`
- `Escalated to engineering in Linear…`
- `Linear escalation failed…`

The Linear comment body is:

```text
**ServiceNow INC0012345 — Ada Lovelace**

The work note text
```

Inbound, comments whose body starts with optional whitespace and `**ServiceNow ` are ignored. Linear stores Markdown, so a prefix like `[SN]` can come back escaped as `\[SN\]`. Match the prefix the way it is actually stored.

### Status

The webhook handles an Issue update only when `updatedFrom.stateId` is present. It does not trust the webhook body for the new state. It loads the issue from the API, finds the incident by `u_linear_id`, and writes a work note prefixed with `[Linear]`.

| Linear state type | Incident change | Work note |
| --- | --- | --- |
| `started` | State set to `2` (*In Progress*) only if the current state is lower | Engineering is working on it |
| `completed` | No state change | Fix delivered, please review |
| `canceled` | No state change | Closed by engineering, back to the support queue |
| anything else | No state change | Moved to the new state name |

A new Linear comment is re-fetched the same way, then written as `[Linear] {author} on {identifier}: {body}`.

## Authentication

```mermaid
flowchart TD
  Request[LinearClient.gql]
  Ready{OAuth client id and secret set?}
  Key[Authorization: personal API key]
  Token{Cached token with more than 24h left?}
  Fetch[POST /oauth/token client_credentials]
  Bearer[Authorization: Bearer token]
  Call[POST https://api.linear.app/graphql]
  Expired{HTTP 401 and not already retried?}

  Request --> Ready
  Ready -->|No| Key --> Call
  Ready -->|Yes| Token
  Token -->|Yes| Bearer --> Call
  Token -->|No| Fetch --> Bearer
  Call --> Expired
  Expired -->|Yes| Fetch
  Expired -->|No| Done[Return data or throw]
```

Client-credentials tokens last 30 days and have no refresh token. The script renews the cache when it is missing or inside the last 24 hours, and once more after a `401`. `linear.oauth_token` and `linear.oauth_token_expires` are created automatically.

## Webhook verification

Method B checks this **before** any write. Method A skips it when `linear.webhook_verify` is `false`. The property defaults to `true`, so Method A must set it to `false` or every delivery is rejected.

```mermaid
flowchart TD
  In[POST /webhook]
  Verify{linear.webhook_verify is true?}
  Mac[HMAC-SHA256 of the raw body]
  Fresh{Signature matches and timestamp is within 60s?}
  Reject[401 and nothing written]
  Read[Re-read the issue or comment from the API]
  Write[Update the matching incident]
  Ok[200 ok true]

  In --> Verify
  Verify -->|No| Read
  Verify -->|Yes| Mac --> Fresh
  Fresh -->|No| Reject
  Fresh -->|Yes| Read --> Write --> Ok
```

Linear sends a **hex** digest in `Linear-Signature`. `SncAuthentication.encode(body, secret, 'HmacSHA256')` returns **Base64**. The script converts the hex header to Base64 and compares in constant time. Do not use `GlideCertificateEncryption.generateMac` with a text key: it does not produce this HMAC.

`webhookTimestamp` more than 60 seconds from the instance clock is rejected. Answer within 5 seconds. Linear retries deliveries that fail at the HTTP layer. A processing error after the signature check is logged and the script still returns `200`, so those failures are not retried.

## Implement it

### 1. Choose a method

- **Method A.** Create a personal API key in Linear under *Settings → Security & access*. You will set `linear.api_key` and `linear.webhook_verify` to `false`.
- **Method B.** In Linear, open *Settings → API → OAuth applications → New*. Name the app, enable **Client credentials**, and leave the redirect URI empty. Copy the client ID, client secret, and later the webhook signing secret.

Say these limits out loud for Method A: every action shows up as the key owner, the integration stops if they leave, and the endpoint accepts unauthenticated calls. The script still re-reads Linear before writing, which limits what a forged body can do, but it does not prove the caller is Linear.

### 2. Add the incident fields

Add each field **once** on the Incident form.

| Column | Type | Label | Notes |
| --- | --- | --- | --- |
| `u_escalate_to_linear` | True/False | Escalate to engineering (Linear) | Default false |
| `u_linear_url` | URL | Linear issue | Read-only |
| `u_linear_id` | String (40) | Linear issue ID | Read-only |

Creating fields with the Table API also places them on the form. If you then place them by hand, the checkbox appears twice and the empty copy clears it on save. Keep one copy, then flush the cache with `cache.do`.

### 3. Set system properties

| Name | Type | Method A | Method B |
| --- | --- | --- | --- |
| `linear.team_key` | string | Team key, for example `ENG` | Team key, for example `ENG` |
| `linear.default_customer` | string | Customer name to attach | Customer name to attach |
| `linear.api_key` | password2 | Personal API key | Leave empty |
| `linear.oauth_client_id` | string | — | OAuth client ID |
| `linear.oauth_client_secret` | password2 | — | OAuth client secret |
| `linear.oauth_scopes` | string | — | `read,write` |
| `linear.webhook_secret` | password2 | — | Webhook signing secret |
| `linear.webhook_verify` | true/false | `false` | `true` |

`linear.team_key` defaults to `ENG` and `linear.default_customer` defaults to `Pearson` when the property is missing. Replace both for any other customer. In production, prefer a Credential or OAuth profile over system properties.

### 4. Install the Script Include

*System Definition → Script Includes → New.*

- Name: `LinearClient`
- Paste [`LinearClient.js`](LinearClient.js)

### 5. Install the business rules

Both rules are **Advanced**, on the **Incident** table.

**Linear - Escalate to engineering** — paste [`escalate-to-engineering.js`](escalate-to-engineering.js).

- When: async
- Insert and Update
- Order: `200`
- Condition: *Escalate to engineering (Linear)* is true and *Linear issue ID* is empty

**Linear - Sync work notes to comments** — paste [`sync-work-notes.js`](sync-work-notes.js).

- When: after
- Update
- Order: `300`
- Condition: *Work notes* changes and *Linear issue ID* is not empty

### 6. Install the Scripted REST API

*Scripted REST APIs → New.* API ID: `linear`. Add a resource:

- HTTP method: POST
- Relative path: `/webhook`
- Requires authentication: off
- Requires ACL authorization: off
- Script: [`linear-webhook.js`](linear-webhook.js)

The public URL looks like:

```text
https://<instance>.service-now.com/api/<namespace>/linear/webhook
```

`<namespace>` is the scope ServiceNow shows on that API. Copy the URL from the resource; do not guess it.

### 7. Create the Linear webhook

*Settings → API → Webhooks → New webhook.*

- URL: the Scripted REST URL from the step above
- Events: **Issues** and **Comments**
- Method B: copy the signing secret into `linear.webhook_secret`

### 8. Check it

1. Check the escalation flag. One issue appears in Triage, linked to the incident, with a Customer Request.
2. Add a work note. It appears once as a Linear comment. In Method B the author is the OAuth app.
3. Comment on the issue. It appears once as a work note prefixed with `[Linear]`.
4. Move the issue to a started state. The incident moves to *In Progress* if it was still *New*.
5. Move the issue to a completed state. The incident gets a review note and stays open.
6. Method B: POST to the endpoint with no signature or a wrong signature. The response is `401`.

Wake a Personal Developer Instance before a customer call. Hibernated instances do not receive webhooks.

## Production checklist

- Store the client secret and signing secret in a ServiceNow Credential or OAuth profile, not in plain system properties.
- Rotate the client secret and the signing secret. Deduplicate retries with the `Linear-Delivery` header. The scripts in this folder do not do that yet.
- If the ServiceNow endpoint cannot be public, put a small middleware in front of it. The middleware verifies the signature and calls the ServiceNow Table API as an integration user.
- [Unito](https://linear.app/integrations/unito) remains the no-code option when security and procurement accept a third party.

## Files

```text
services/Service Now/
├── README.md
├── LinearClient.js
├── escalate-to-engineering.js
├── sync-work-notes.js
└── linear-webhook.js
```
