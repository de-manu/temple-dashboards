# Temple event dashboards (Notion custom blocks)

Every push to `main` builds the blocks and publishes them to Notion through GitHub Actions.

- Worker entry: `src/index.ts` (one `worker.customBlock()` per board)
- Board frontends: `blocks/<board>/`
- Secret needed: `NOTION_API_TOKEN` (repository secret; a Notion personal access token from the IT member account)
