# Linear Solutions

Small, purpose-built solutions created by Linear's Solutions Engineering team. Each one is a starting point for extending your Linear workspace through the API, webhooks, or AI agents: importers and migration scripts, small self-hosted services, integration guides, and agent skills.

> [!WARNING]
> These are not full integrations or supported Linear features. They are generally experimental, may have bugs, and can have unintended impacts on your workspace. Read each solution's README, test against a sandbox workspace or a small team first, and adapt, host, and maintain the code yourself.

## What's inside

| Folder | What you'll find |
|---|---|
| [`integration_guides/`](integration_guides/) | Annotated API examples (SDK and raw GraphQL) for common integration patterns |
| [`services/`](services/) | Long-running apps, mostly webhook-driven, that you host yourself |
| [`scripts/`](scripts/) | One-off or scheduled CLIs for imports, migrations, syncs, and exports |
| [`Skills/`](Skills/) | Claude Code skills for working with Linear |
| [`plugins/`](plugins/) | Claude Code plugins that bundle several skills |

Every solution lives in its own folder with a README covering prerequisites, configuration, and how to run it. Many also link to a video walkthrough.

## Integration guides

Start with the [integration guide overview](integration_guides/README.md) for authentication (OAuth vs. API keys), rate limits, and conventions shared by every scenario.

| Scenario | Shows how to |
|---|---|
| [Create issues with labels](integration_guides/scenarios/01-create-issue-with-labels/) | Create issues and make sure labels and label groups exist first |
| [Update issues](integration_guides/scenarios/02-update-issue/) | Update existing issues and the fields `issueUpdate` accepts |
| [Webhooks](integration_guides/scenarios/03-webhooks/) | Receive, verify, and filter webhook events |
| [Create a team from a template](integration_guides/scenarios/04-create-team-from-template/) | Create a team that copies another team's settings |
| [Customer request intake](integration_guides/scenarios/05-customer-request-intake/) | Attach customer requests to issues created from an external system such as HubSpot |

## Services

| Service | What it does | Stack |
|---|---|---|
| [ado_repos](services/ado_repos/) | Links Azure DevOps pull requests to Linear issues and syncs issue status, like the GitHub integration | TypeScript |
| [auto-project-updates](services/auto-project-updates/) | Posts project updates summarizing the last 7 days of issue activity | TypeScript |
| [capacity_planning](services/capacity_planning/) | Person-centric dashboard comparing estimated work to capacity across people, teams, and projects | React |
| [hubspot_intake](services/hubspot_intake/) | Creates Linear issues from HubSpot tickets and syncs HubSpot companies with Linear customers | TypeScript |
| [issue_duplication](services/issue_duplication/) | Duplicates an issue as sub-issues in other teams when a trigger label is applied | TypeScript |
| [issue_share](services/issue_share/) | Shares Asks issues on private teams back to the person who requested them | TypeScript |
| [linear-token-renew](services/linear-token-renew/) | Reference app comparing developer tokens, OAuth, and client credentials, including token renewal | Node.js |
| [project_health_report](services/project_health_report/) | Read-only dashboard of project completion and health trends for a team hierarchy | TypeScript, Cloudflare |
| [rank_guardrail](services/rank_guardrail/) | Keeps a labeled set of issues in their approved manual order | TypeScript |
| [release_management](services/release_management/) | Applies release labels to Linear issues when a GitHub release is created | TypeScript |
| [reopen_issue](services/reopen_issue/) | Reopens done issues when someone comments on a synced thread, such as Slack | TypeScript |
| [Service Now](services/Service%20Now/) | Escalates ServiceNow incidents to Linear and syncs work notes, running inside your ServiceNow instance | JavaScript |
| [sla_enforcement](services/sla_enforcement/) | Reverts unauthorized changes to protected labels, SLA fields, and priority | TypeScript |

## Scripts

| Script | What it does | Stack |
|---|---|---|
| [customer_attributes](scripts/customer_attributes/) | Updates Linear customer attributes from a CSV | Node.js |
| [jira-custom-field-importer](scripts/jira-custom-field-importer/) | Copies Jira custom field values into Linear issue descriptions, with resumable checkpoints | TypeScript |
| [jira_cf_importer](scripts/jira_cf_importer/) | Imports Jira custom fields as labels (single-select) or description text, starting from filtered Linear issues | TypeScript |
| [jira-priority-importer-main](scripts/jira-priority-importer-main/) | Syncs priorities from Jira issues to matching Linear issues | TypeScript |
| [linear_full_export](scripts/linear_full_export/) | Snapshots a whole workspace to JSONL files for backups | Python |
| [migrate-label-based-releases-to-release-pipelines](scripts/migrate-label-based-releases-to-release-pipelines/) | Migrates label-based releases to Linear releases and release pipelines | Python |
| [monday_import](scripts/monday_import/) | Imports Monday.com Excel exports into Linear projects and issues | TypeScript |
| [projects_import](scripts/projects_import/) | Imports projects, milestones, and issues from CSV, Excel, or Numbers files | Python |
| [pyairbyte](scripts/pyairbyte/) | Extracts Linear data with PyAirbyte and loads it into BigQuery | Python |

## Agent skills and plugins

| Name | What it does |
|---|---|
| [stale-labels](Skills/stale-labels/SKILL.md) | Audits a team's labels and produces a tiered, read-only cleanup report |
| [linear-triage](plugins/linear-triage/) | Polls a triage queue for issues labeled "Claude Code" and implements each one end to end, from worktree to pull request |

See the [Skills README](Skills/README.md) for how to install a skill.

## Getting started

1. Pick a solution above and read its README.
2. Create credentials. For personal scripts, create a personal API key in Linear under **Settings → Security & access**. For anything other people will rely on, prefer an OAuth app.
3. Copy the example configuration (`.env.example`, `env.example`, or `config.example.json`) and fill it in. Never commit real secrets.
4. Use dry-run mode when the solution has one, and try it on a test team before running it against your whole workspace.

The [Linear API documentation](https://linear.app/developers) covers the GraphQL API, the TypeScript SDK, webhooks, and OAuth in depth.

## Contributing

When you add a solution:

- Put it in its own folder under the right top-level directory, named after what it does.
- Include a README with what it does, prerequisites, setup, and how to run it, plus a video walkthrough if you have one.
- Ship example configuration files instead of real credentials, and add a `.gitignore` for local config and build output.
- Make destructive actions opt-in, for example with a dry-run default.
- Add a row for it to the matching table in this README.
