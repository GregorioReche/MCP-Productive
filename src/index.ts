import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import axios, { AxiosInstance } from "axios";
import { z } from "zod";
import * as dotenv from "dotenv";
import { fileURLToPath } from "url";
import path from "path";

// Load .env relative to this file so it works regardless of cwd (e.g. when launched by Claude Desktop)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

// ---------------------------------------------------------------------------
// Productive.io API client
// ---------------------------------------------------------------------------

function createProductiveClient(): AxiosInstance {
  const apiKey = process.env.PRODUCTIVE_API_KEY;
  const orgId = process.env.PRODUCTIVE_ORG_ID;
  const baseURL = process.env.PRODUCTIVE_BASE_URL ?? "https://api.productive.io/api/v2/";

  if (!apiKey || !orgId) {
    throw new Error(
      "Missing required environment variables: PRODUCTIVE_API_KEY and PRODUCTIVE_ORG_ID"
    );
  }

  return axios.create({
    baseURL,
    headers: {
      "X-Auth-Token": apiKey,
      "X-Organization-Id": orgId,
      "Content-Type": "application/vnd.api+json",
    },
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildIncludedMap(
  included: Array<{ type: string; id: string; attributes: Record<string, unknown> }> = []
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const item of included) {
    map.set(`${item.type}:${item.id}`, item.attributes);
  }
  return map;
}

function formatMinutesToHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatCurrency(amount: number | null | undefined, currency = "USD"): string {
  if (amount == null) return "N/A";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount / 100);
}

function handleAxiosError(error: unknown): never {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const message =
      (error.response?.data as { errors?: Array<{ detail?: string }> })?.errors?.[0]?.detail ??
      error.message;

    if (status === 401 || status === 403) {
      throw new Error(
        `Productive.io authentication failed (${status}): check PRODUCTIVE_API_KEY and PRODUCTIVE_ORG_ID`
      );
    }
    if (status === 404) throw new Error(`Resource not found: ${message}`);
    if (status === 429) throw new Error("Productive.io rate limit exceeded — try again shortly");
    throw new Error(`Productive.io API error (${status}): ${message}`);
  }
  throw error;
}

// ---------------------------------------------------------------------------
// Tool handlers
// ---------------------------------------------------------------------------

async function listProjects(
  client: AxiosInstance,
  args: { status: "active" | "archived" | "all"; page: number }
): Promise<string> {
  const params: Record<string, string | number> = {
    "page[number]": args.page,
    "page[size]": 50,
  };

  if (args.status !== "all") {
    params["filter[status]"] = args.status === "archived" ? "2" : "1";
  }

  const response = await client.get("projects", { params });
  const projects: Array<{ id: string; attributes: Record<string, unknown> }> =
    response.data.data ?? [];

  if (projects.length === 0) return "No projects found.";

  const meta = response.data.meta ?? {};
  const lines: string[] = [
    `Projects (page ${args.page}, total: ${meta["total-count"] ?? "?"})`,
    "─".repeat(60),
  ];

  for (const project of projects) {
    const a = project.attributes;
    lines.push(
      `ID: ${project.id}  |  ${a["name"]}` +
        (a["number"] ? `  [#${a["number"]}]` : "") +
        (a["status"] != null ? `  status:${a["status"] === 1 ? "active" : "archived"}` : "")
    );
  }

  return lines.join("\n");
}

async function getTimeEntries(
  client: AxiosInstance,
  args: {
    project_id?: string;
    person_id?: string;
    after?: string;
    before?: string;
    page: number;
  }
): Promise<string> {
  const params: Record<string, string | number> = {
    "page[number]": args.page,
    "page[size]": 100,
    include: "person,service",
  };

  if (args.project_id) params["filter[project_id]"] = args.project_id;
  if (args.person_id) params["filter[person_id]"] = args.person_id;
  if (args.after) params["filter[after]"] = args.after;
  if (args.before) params["filter[before]"] = args.before;

  const response = await client.get("time_entries", { params });
  const entries: Array<{
    id: string;
    attributes: Record<string, unknown>;
    relationships: Record<string, { data: { id: string; type: string } | null }>;
  }> = response.data.data ?? [];

  if (entries.length === 0) return "No time entries found for the given filters.";

  const included = buildIncludedMap(response.data.included);
  const meta = response.data.meta ?? {};

  const byPerson = new Map<string, { name: string; minutes: number; entries: number }>();
  let grandTotalMinutes = 0;

  for (const entry of entries) {
    const minutes = Number(entry.attributes["time"]) || 0;
    grandTotalMinutes += minutes;

    const personData = entry.relationships["person"]?.data;
    const personAttrs = personData ? included.get(`person:${personData.id}`) : null;
    const personName = personAttrs
      ? `${personAttrs["first_name"]} ${personAttrs["last_name"]}`
      : `Person ${personData?.id ?? "unknown"}`;

    const existing = byPerson.get(personName) ?? { name: personName, minutes: 0, entries: 0 };
    existing.minutes += minutes;
    existing.entries += 1;
    byPerson.set(personName, existing);
  }

  const lines: string[] = [
    `Time Entries (page ${args.page}, total entries: ${meta["total-count"] ?? entries.length})`,
    `Grand total: ${formatMinutesToHours(grandTotalMinutes)}`,
    "─".repeat(60),
    "By person:",
  ];

  for (const p of Array.from(byPerson.values()).sort((a, b) => b.minutes - a.minutes)) {
    lines.push(
      `  ${p.name.padEnd(30)} ${formatMinutesToHours(p.minutes).padStart(8)}  (${p.entries} entries)`
    );
  }

  const detailed = entries.slice(0, 20);
  lines.push(
    "",
    `Recent entries (showing ${detailed.length} of ${entries.length}):`,
    "─".repeat(60)
  );

  for (const entry of detailed) {
    const a = entry.attributes;
    const personData = entry.relationships["person"]?.data;
    const personAttrs = personData ? included.get(`person:${personData.id}`) : null;
    const personName = personAttrs
      ? `${personAttrs["first_name"]} ${personAttrs["last_name"]}`
      : "?";

    lines.push(
      `${String(a["date"]).padEnd(12)} ${personName.padEnd(25)} ${formatMinutesToHours(Number(a["time"]) || 0).padStart(7)}` +
        (a["note"] ? `  "${a["note"]}"` : "")
    );
  }

  return lines.join("\n");
}

async function getBudget(
  client: AxiosInstance,
  args: { project_id: string }
): Promise<string> {
  const projectRes = await client.get(`projects/${args.project_id}`);
  const project = projectRes.data.data;
  if (!project) throw new Error(`Project ${args.project_id} not found`);
  const projectName = project.attributes["name"] as string;

  const budgetRes = await client.get("budgets", {
    params: { "filter[project_id]": args.project_id, "page[size]": 50 },
  });

  const budgets: Array<{ id: string; attributes: Record<string, unknown> }> =
    budgetRes.data.data ?? [];

  if (budgets.length === 0) {
    return `No budget found for project "${projectName}" (ID: ${args.project_id}).`;
  }

  const lines: string[] = [
    `Budget for project: ${projectName} (ID: ${args.project_id})`,
    "─".repeat(60),
  ];

  for (const budget of budgets) {
    const a = budget.attributes;
    const currency = (a["currency"] as string) ?? "USD";
    const total = a["budget_amount"] as number | null;
    const used = a["budget_amount_used"] as number | null;
    const remaining = total != null && used != null ? total - used : null;

    lines.push(
      `Budget ID : ${budget.id}`,
      `Name      : ${a["name"] ?? "—"}`,
      `Total     : ${formatCurrency(total, currency)}`,
      `Used      : ${formatCurrency(used, currency)}`,
      `Remaining : ${formatCurrency(remaining, currency)}`,
      `% Used    : ${total && used != null ? ((used / total) * 100).toFixed(1) + "%" : "N/A"}`,
      ""
    );
  }

  return lines.join("\n").trimEnd();
}

async function listPeople(
  client: AxiosInstance,
  args: { page: number }
): Promise<string> {
  const response = await client.get("people", {
    params: { "page[number]": args.page, "page[size]": 100, "filter[status]": "1" },
  });

  const people: Array<{ id: string; attributes: Record<string, unknown> }> =
    response.data.data ?? [];

  if (people.length === 0) return "No people found.";

  const meta = response.data.meta ?? {};
  const lines: string[] = [
    `People (page ${args.page}, total: ${meta["total-count"] ?? "?"})`,
    "─".repeat(60),
  ];

  for (const person of people) {
    const a = person.attributes;
    const name = `${a["first_name"]} ${a["last_name"]}`;
    const email = a["email"] as string | null;
    lines.push(`ID: ${person.id.padEnd(8)}  ${name.padEnd(30)}${email ? `  <${email}>` : ""}`);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({ name: "mcp-productive", version: "1.0.0" });

server.tool(
  "list_projects",
  "List projects in Productive.io. Returns project IDs, names and status. Use the returned IDs with other tools.",
  {
    status: z
      .enum(["active", "archived", "all"])
      .optional()
      .default("active")
      .describe("Filter projects by status"),
    page: z.number().int().positive().optional().default(1).describe("Page number for pagination"),
  },
  async (args) => {
    try {
      const text = await listProjects(createProductiveClient(), args);
      return { content: [{ type: "text", text }] };
    } catch (e) {
      handleAxiosError(e);
    }
  }
);

server.tool(
  "get_time_entries",
  "Get time entries logged in Productive.io. Can be filtered by project, person and date range. Returns a summary aggregated by person plus individual entries.",
  {
    project_id: z.string().optional().describe("Productive project ID (from list_projects)"),
    person_id: z.string().optional().describe("Productive person ID (from list_people)"),
    after: z.string().optional().describe("Start date in YYYY-MM-DD format (inclusive)"),
    before: z.string().optional().describe("End date in YYYY-MM-DD format (inclusive)"),
    page: z
      .number()
      .int()
      .positive()
      .optional()
      .default(1)
      .describe("Page number (100 entries per page)"),
  },
  async (args) => {
    try {
      const text = await getTimeEntries(createProductiveClient(), args);
      return { content: [{ type: "text", text }] };
    } catch (e) {
      handleAxiosError(e);
    }
  }
);

server.tool(
  "get_budget",
  "Get the budget information for a Productive.io project: total amount, amount used and remaining.",
  {
    project_id: z.string().describe("Productive project ID (from list_projects)"),
  },
  async (args) => {
    try {
      const text = await getBudget(createProductiveClient(), args);
      return { content: [{ type: "text", text }] };
    } catch (e) {
      handleAxiosError(e);
    }
  }
);

server.tool(
  "list_people",
  "List active people (team members / developers) in the Productive.io organization. Returns IDs, names and emails.",
  {
    page: z.number().int().positive().optional().default(1).describe("Page number for pagination"),
  },
  async (args) => {
    try {
      const text = await listPeople(createProductiveClient(), args);
      return { content: [{ type: "text", text }] };
    } catch (e) {
      handleAxiosError(e);
    }
  }
);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("mcp-productive server running on stdio\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
