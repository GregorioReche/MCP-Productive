# MCP Productive

MCP server that connects Claude with [Productive.io](https://productive.io), exposing time entries, budgets, projects and people as tools.

## Tools

| Tool | Description |
|---|---|
| `list_projects` | List active/archived projects (returns IDs for use in other tools) |
| `get_time_entries` | Time entries filtered by project, person and/or date range |
| `get_budget` | Budget totals (allocated, used, remaining) for a project |
| `list_people` | Active team members with their IDs and emails |

## Requirements

- Node.js 18+
- A Productive.io account with API access

## Setup

### 1. Install dependencies

```bash
cd /path/to/mcp-productive
npm install
```

### 2. Configure credentials

```bash
cp .env.example .env
```

Edit `.env` and fill in your credentials:

```
PRODUCTIVE_API_KEY=your_api_key_here
PRODUCTIVE_ORG_ID=your_organization_id_here
```

**Where to get these values:**
- **API Key**: Productive.io → Settings → API → Generate token
- **Org ID**: Productive.io → Settings → Organization → your numeric ID (also visible in the URL)

### 3. Build

```bash
npm run build
```

This compiles TypeScript to `dist/index.js`.

### 4. Test locally

```bash
# Quick smoke test — start the server, it should print to stderr:
node dist/index.js
# → mcp-productive server running on stdio
```

## Register in Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) and add the server under `mcpServers`:

```json
{
  "mcpServers": {
    "productive": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-productive/dist/index.js"],
      "env": {
        "PRODUCTIVE_API_KEY": "your_api_key_here",
        "PRODUCTIVE_ORG_ID": "your_organization_id_here"
      }
    }
  }
}
```

> **Tip**: use the absolute path to `dist/index.js`. You can get it with `pwd` inside the project directory.

Restart Claude Desktop after saving. The tools will appear automatically.

## Register in Claude Code (CLI)

```bash
claude mcp add productive node /absolute/path/to/mcp-productive/dist/index.js \
  -e PRODUCTIVE_API_KEY=your_api_key_here \
  -e PRODUCTIVE_ORG_ID=your_organization_id_here
```

## Example prompts

```
List all active projects in Productive.

Show me the hours logged last week on project 12345.

How much budget is left on project 12345?

Who are the developers on my team? Give me their IDs too.

Summarize the hours per person on project 12345 during March 2025.
```

## Development

```bash
# Run with hot-reload (no build step needed)
npm run dev
```

## Pagination

All tools that return lists default to page 1. Pass `page: 2`, `page: 3`, etc. to paginate through larger result sets.
