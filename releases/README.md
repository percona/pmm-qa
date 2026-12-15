# PMM release status (GitHub Pages)

One page per PMM release: every step of the release checklist and its state, so anyone can see what is done, what
failed and where, and what is still missing, and finish a step by hand if the automation stops.

- `pages/index.html` — the page source, copied to `releases/index.html` on `gh-pages` by every publish. `?v=X.Y.Z`
  picks a release; without it, the newest one.
- `data/index.json` — array of every report, oldest version first. **The only file the page reads**; rebuilt from
  `reports/` on each publish.
- `reports/<version>.json` — one report per release, rewritten on every run of the release-orchestrator agent.

Reports are published by `releases/ci/publish_status.sh <report.json>` on `main`, run by the pmm-ai
release-orchestrator agent. It clones `gh-pages`, copies the page and the landing page, writes the report, rebuilds
`data/index.json`, and pushes, retrying when another publish wins the race. The commit message carries the counts
(`release 3.12.0: 8 done, 1 failed, ...`), so `git log -- releases/reports/<version>.json` is the step history.
Do not edit `data/index.json` by hand.

## Report schema (`reports/<version>.json`)

```json
{
  "version": "3.12.0",
  "thread": "<release thread url>",
  "updated": "2026-12-09T12:10:00Z",
  "dates": { "rc": "2026-12-11", "ga": "2026-12-16" },
  "steps": [
    { "n": "14", "phase": "RC", "name": "RC cut", "owner": "Talha",
      "state": "done", "at": "2026-12-09T11:40:00Z", "link": "<build url>", "note": "" }
  ]
}
```

`n` identifies the step; the page does not show it and numbers the steps 1, 2, 3… in report order, grouped by `phase`, which is required. `state` is one of `done`, `failed`, `running`, `waiting` (due, waits for a
person), `pending` (not due yet) or `skipped`. A `failed` or `waiting` step says what and who in `note`.

`dates` is optional: the planned RC and GA days, from the Jira fix version's start and release dates. The page shows them
in a Planned / Done table beside its intro; Done is the day the RC was cut (step `14`, with its build) and the GA ran (step `29`).

The site is public, so a report carries no security details and no personal contact data: the publisher rejects CVE and GHSA
ids, email addresses and Slack mentions in any field. A failed security step says only that it failed and points to the release
thread.
