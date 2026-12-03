/**
 * Fork: the fork's agent routes on the sandbox callback bridge.
 *
 * Sandbox, SSH-runner and Mac Fleet runs reach Paperclip only through the
 * callback bridge. Its route list carried upstream's routes only, so on
 * 2026-11-30 a Project Manager run got 403 "Route not allowed" on every
 * roadmap read, and the Finance kit's setup report would be refused the same
 * way. These tests read the fork's agent references and check that every
 * `METHOD /api/...` route they tell an agent to call passes the route list on
 * both transports, while the routes they give to people, the owner-only
 * Finance routes and the signed Finance device routes stay refused.
 */
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { duplexPair, type Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { CommandManagedDuplexChannel } from "./command-managed-runtime.js";
import { createHttp2BridgeServer, resetBridgeBodyReservationsForTest } from "./http2-bridge-server.js";
import {
  authorizeSandboxCallbackBridgeRequestWithRoutes,
  createFileSystemSandboxCallbackBridgeQueueClient,
  createSandboxHttp2BridgeGateway,
  DEFAULT_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST,
  HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST,
  sandboxCallbackBridgeDirectories,
  startSandboxCallbackBridgeWorker,
} from "./sandbox-callback-bridge.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const REFERENCES_DIR = "skills/paperclip/references";

/** The fork's own references: every route in them is one an agent is told to call. */
const FORK_REFERENCES = ["agent-chat.md", "business-finance.md", "design-work.md", "release-work.md"];
/** Upstream's references; upstream's part of the route list answers for them. */
const UPSTREAM_REFERENCES = [
  "api-reference.md",
  "artifacts.md",
  "cases.md",
  "company-skills.md",
  "issue-documents.md",
  "issue-workspaces.md",
  "routines.md",
  "run-diagnostics.md",
  "workflows.md",
];

/** The fork's parts of two upstream files: a heading with its section, or one paragraph led by bold text. */
const FORK_PARTS = [
  { file: "skills/paperclip/SKILL.md", start: "## Board policy: who creates and assigns work" },
  { file: "skills/paperclip/SKILL.md", start: "**Answer first.**" },
  { file: "skills/paperclip/SKILL.md", start: "**Your permissions and room rules.**" },
  { file: "skills/paperclip/SKILL.md", start: "**Your knowledge.**" },
  { file: "skills/paperclip/SKILL.md", start: "**Chat turns.**" },
  { file: "skills/paperclip/SKILL.md", start: "**Company with rooms:**" },
  { file: "skills/paperclip/SKILL.md", start: "**Design work:**" },
  { file: "skills/paperclip/SKILL.md", start: "## Finance (Finans)" },
  { file: `${REFERENCES_DIR}/api-reference.md`, start: "### Board questions in a company with rooms" },
  { file: `${REFERENCES_DIR}/api-reference.md`, start: "### Waiting work in a company with rooms" },
  { file: `${REFERENCES_DIR}/api-reference.md`, start: "### Design revisions (company with rooms)" },
];

/** Documented routes the references give to people only; they stay off the bridge. */
const PEOPLE_ONLY_ROUTES = [
  // release-work.md: "Board only. Puts every release's label back on exactly the release's tasks."
  { method: "POST", path: "/api/companies/{companyId}/release-labels/sync" },
  // api-reference.md, design revisions: "Owners and admins: designer, builder, decision type, design site".
  { method: "PUT", path: "/api/projects/:projectId/design-roles" },
  // api-reference.md, design revisions: "Owners, admins, deciders: open a missing build task".
  { method: "POST", path: "/api/creative-items/:id/build-task" },
];

/**
 * Routes agents call that no reference in this repository spells out: the
 * role texts of the VPNProjects room agents (2026-11-30) and the Finance kit's
 * setup report (doc/business-finance.md §9.3).
 */
const ROLE_TEXT_AND_KIT_ROUTES = [
  // Project Manager: the roadmap reads that answered 403 on 2026-11-30, then its role text's writes.
  { method: "GET", path: "/api/companies/company-1/roadmap" },
  { method: "GET", path: "/api/roadmap-items/item-1" },
  { method: "PUT", path: "/api/issues/issue-1/roadmap-item" },
  { method: "POST", path: "/api/companies/company-1/roadmap-items" },
  { method: "PATCH", path: "/api/roadmap-items/item-1" },
  // NodeOps and PanelEngineer: a release's status and rollout, then one checklist step.
  { method: "PATCH", path: "/api/roadmap-items/item-1/checklist/canary" },
  { method: "PATCH", path: "/api/roadmap-items/item-1/checklist/deploy" },
  // The Finance kit's setup report, sent with the setup run's identity.
  { method: "POST", path: "/api/companies/company-1/business-finance/device-setups/setup-1/report" },
];

const DENIED_ROUTES = [
  // Owner-only Finance: the profit and loss, the ledger, sources, settings, the month close, the cash
  // view, campaign mapping and money settings, direct budgets and budget requests (business-finance.md
  // "Hard rules"; doc/business-finance.md §5.2).
  { method: "GET", path: "/api/companies/company-1/business-finance/summary" },
  { method: "GET", path: "/api/me/business-finance/summary" },
  { method: "GET", path: "/api/companies/company-1/business-finance/entries" },
  { method: "POST", path: "/api/companies/company-1/business-finance/entries" },
  { method: "GET", path: "/api/companies/company-1/business-finance/fx-rates" },
  { method: "GET", path: "/api/companies/company-1/business-finance/sources" },
  { method: "POST", path: "/api/companies/company-1/business-finance/sources/source-1/connect" },
  { method: "GET", path: "/api/companies/company-1/business-finance/settings" },
  { method: "PUT", path: "/api/companies/company-1/business-finance/settings" },
  { method: "POST", path: "/api/companies/company-1/business-finance/enable" },
  { method: "GET", path: "/api/companies/company-1/business-finance/month-closes/2026-11" },
  { method: "POST", path: "/api/companies/company-1/business-finance/month-closes/2026-11/close" },
  { method: "GET", path: "/api/companies/company-1/business-finance/cash" },
  { method: "PUT", path: "/api/companies/company-1/business-finance/cash/balance" },
  { method: "GET", path: "/api/companies/company-1/business-finance/campaigns" },
  { method: "PATCH", path: "/api/companies/company-1/business-finance/campaigns/campaign-1" },
  { method: "PUT", path: "/api/companies/company-1/business-finance/roadmap-items/item-1/money-settings" },
  { method: "PUT", path: "/api/companies/company-1/business-finance/budgets/areas/area-1/months/2026-12" },
  { method: "PUT", path: "/api/companies/company-1/business-finance/budgets/campaigns/item-1" },
  { method: "POST", path: "/api/companies/company-1/business-finance/budget-requests" },
  { method: "POST", path: "/api/companies/company-1/business-finance/areas" },
  { method: "GET", path: "/api/companies/company-1/business-finance/decision-links/interaction-1" },
  // The owner's steps of a device setup.
  { method: "POST", path: "/api/companies/company-1/business-finance/sources/source-1/device-setup" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device-setups/setup-1/provider-done" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device-setups/setup-1/recheck" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device-setups/setup-1/cancel" },
  // The signed device routes: the kit calls them at the public URL, never through a run's bridge.
  { method: "POST", path: "/api/companies/company-1/business-finance/device/check" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device/ingest" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device/rotate" },
  { method: "GET", path: "/api/companies/company-1/business-finance/device/status" },
  // The setup report takes exactly its one method and path.
  { method: "GET", path: "/api/companies/company-1/business-finance/device-setups/setup-1/report" },
  { method: "POST", path: "/api/companies/company-1/business-finance/device-setups/setup-1/report/extra" },
  // Fork (agent knowledge, 2026-12-03): people's routes for an agent's knowledge, and the campaign panel's chat.
  { method: "GET", path: "/api/agents/agent-1/knowledge" },
  { method: "POST", path: "/api/agents/agent-1/knowledge" },
  { method: "PATCH", path: "/api/agent-knowledge/entry-1" },
  { method: "DELETE", path: "/api/agents/me/knowledge/entry-1" },
  { method: "GET", path: "/api/companies/company-1/business-finance/campaigns/campaign-1/chat" },
  { method: "POST", path: "/api/companies/company-1/business-finance/campaigns/campaign-1/chat" },
  // People's room setup, the Decision Center and Kararlarım.
  { method: "POST", path: "/api/companies/company-1/departments" },
  { method: "GET", path: "/api/companies/company-1/departments/settings" },
  { method: "PATCH", path: "/api/departments/department-1" },
  { method: "PUT", path: "/api/departments/department-1/members" },
  { method: "POST", path: "/api/departments/department-1/standing-rules" },
  { method: "GET", path: "/api/companies/company-1/decision-center" },
  { method: "GET", path: "/api/me/decisions" },
  // Nothing past the documented method and path of each room, release and design route.
  { method: "GET", path: "/api/departments/department-1/flow-waits/extra" },
  { method: "GET", path: "/api/companies/company-1/roadmap/unassigned" },
  { method: "DELETE", path: "/api/roadmap-items/item-1" },
  { method: "GET", path: "/api/roadmap-items/item-1/release-notes" },
  { method: "PATCH", path: "/api/roadmap-items/item-1/checklist" },
  { method: "PATCH", path: "/api/roadmap-items/item-1/checklist/canary/extra" },
  { method: "GET", path: "/api/roadmap-items/item-1/checklist/canary" },
  { method: "DELETE", path: "/api/issues/issue-1/roadmap-item" },
  { method: "GET", path: "/api/issues/issue-1/wait-reason" },
  { method: "DELETE", path: "/api/design-screens/screen-1" },
  { method: "GET", path: "/api/design-screens/screen-1/comments" },
  { method: "DELETE", path: "/api/creative-items/piece-1" },
  // Unrelated paths.
  { method: "GET", path: "/api/companies/company-1/costs/summary" },
  { method: "POST", path: "/api/companies/company-1/unrelated" },
];

interface DocumentedRoute {
  method: string;
  path: string;
  source: string;
}

// `GET /api/...` in prose, inline code and code blocks, and `| GET | `/api/...` |` table rows.
const INLINE_ROUTE = /\b(GET|POST|PUT|PATCH|DELETE)[ \t]+(\/api\/[^\s`|)]+)/g;
const TABLE_ROUTE = /^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`(\/api\/[^`\s]+)`/gm;

function readRepoFile(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

/** The section under a heading (to the next heading of its level or higher), or the paragraph a bold lead-in starts. */
function forkPart(text: string, start: string): string {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line.startsWith(start));
  if (first < 0) throw new Error(`Fork part not found: ${start}`);
  const level = /^(#+) /.exec(start)?.[1].length ?? 0;
  const sectionEnd = new RegExp(`^#{1,${Math.max(level, 1)}} `);
  let inFence = false;
  let end = first + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end];
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    if (level === 0 ? line.trim() === "" : sectionEnd.test(line)) break;
  }
  return lines.slice(first, end).join("\n");
}

function routesIn(text: string, source: string): DocumentedRoute[] {
  const found: DocumentedRoute[] = [];
  for (const pattern of [INLINE_ROUTE, TABLE_ROUTE]) {
    for (const match of text.matchAll(pattern)) {
      found.push({ method: match[1], path: match[2].replace(/[.,;:]+$/, ""), source });
    }
  }
  return found;
}

/** A documented path as a request path: the query goes, and each `{id}`, `:id` or `<id>` becomes a sample segment. */
function requestPath(documentedPath: string): string {
  return documentedPath.split("?")[0].replace(/\{[^}/]+\}|<[^>/]+>|:[A-Za-z][A-Za-z0-9]*/g, "sample-1");
}

const routeKey = (route: { method: string; path: string }) => `${route.method} ${requestPath(route.path)}`;

/** Every route the fork references and the fork parts document, as written. */
const documented: DocumentedRoute[] = [
  ...FORK_REFERENCES.flatMap((file) => routesIn(readRepoFile(`${REFERENCES_DIR}/${file}`), file)),
  ...FORK_PARTS.flatMap(({ file, start }) => routesIn(forkPart(readRepoFile(file), start), `${path.basename(file)} ${start}`)),
];
const peopleOnlyKeys = new Set(PEOPLE_ONLY_ROUTES.map(routeKey));
/** The documented agent routes, once per method and request path, where each is first written. */
const agentRoutes: DocumentedRoute[] = [];
for (const route of documented) {
  const key = routeKey(route);
  if (peopleOnlyKeys.has(key) || agentRoutes.some((seen) => routeKey(seen) === key)) continue;
  agentRoutes.push(route);
}

describe("fork agent references", () => {
  it("lists every reference file as a fork reference or an upstream one", () => {
    // A new fork reference must join FORK_REFERENCES, so its routes are checked below.
    expect(readdirSync(path.join(repoRoot, REFERENCES_DIR)).filter((name) => name.endsWith(".md")).sort())
      .toEqual([...FORK_REFERENCES, ...UPSTREAM_REFERENCES].sort());
  });

  it("finds the routes of the references, their tables and the fork parts of SKILL.md and api-reference.md", () => {
    const keys = documented.map((route) => `${route.method} ${route.path}`);
    expect(keys).toEqual(expect.arrayContaining([
      "PUT /api/issues/{issueId}/roadmap-item",
      "PATCH /api/roadmap-items/{id}/checklist/{stepKey}",
      "GET /api/companies/{companyId}/roadmap",
      "DELETE /api/issues/{issueId}/wait-reason",
      "PATCH /api/design-screens/:screenId",
      "GET /api/departments/{departmentId}/open-work",
      "POST /api/creative-items/{id}/versions",
      "PUT /api/companies/{companyId}/business-finance/budget-drafts",
      "POST /api/companies/{companyId}/business-finance/connection-requests",
      "GET /api/companies/{companyId}/business-finance/returns/long-term",
    ]));
    for (const route of PEOPLE_ONLY_ROUTES) expect(keys).toContain(`${route.method} ${route.path}`);
  });

  it("names the kit's setup report route as the device contract gives it", () => {
    const contract = readRepoFile("doc/business-finance.md");
    const report = /^POST \{PAPERCLIP_API_URL\}(\/api\/\S+)$/m.exec(contract)?.[1];
    expect(report).toBe("/api/companies/{PAPERCLIP_COMPANY_ID}/business-finance/device-setups/{setupId}/report");
    expect(requestPath(report ?? "")).toBe("/api/companies/sample-1/business-finance/device-setups/sample-1/report");
  });

  it("uses one route list for the queue and HTTP/2 transports", () => {
    expect(HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST).toBe(DEFAULT_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST);
  });
});

describe.each([
  ["queue", undefined],
  ["HTTP/2", HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST],
] as const)("fork agent routes over the %s bridge", (_transport, routes) => {
  it.each(agentRoutes)("admits documented $method $path ($source)", (route) => {
    const request = { method: route.method, path: requestPath(route.path) };
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes)).toBeNull();
  });

  it.each(ROLE_TEXT_AND_KIT_ROUTES)("admits $method $path", (request) => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes)).toBeNull();
  });

  it.each(PEOPLE_ONLY_ROUTES)("keeps the people-only $method $path refused", (route) => {
    const request = { method: route.method, path: requestPath(route.path) };
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes))
      .toBe(`Route not allowed: ${request.method} ${request.path}`);
  });

  it.each(DENIED_ROUTES)("keeps $method $path refused", (request) => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes))
      .toBe(`Route not allowed: ${request.method} ${request.path}`);
  });
});

const PM_ROADMAP_READ = { method: "GET", path: "/api/companies/company-1/roadmap", query: "?kind=release" };
const KIT_REPORT = {
  method: "POST",
  path: "/api/companies/company-1/business-finance/device-setups/setup-1/report",
  query: "",
};
const OWNER_SUMMARY = { method: "GET", path: "/api/companies/company-1/business-finance/summary", query: "" };

describe("the host side of each transport", () => {
  it("the queue worker's default route policy forwards the fork routes and refuses an owner-only one", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-bridge-fork-routes-"));
    try {
      const queueDir = path.posix.join(rootDir, "queue");
      const directories = sandboxCallbackBridgeDirectories(queueDir);
      const client = createFileSystemSandboxCallbackBridgeQueueClient();
      const forwarded: string[] = [];
      const worker = await startSandboxCallbackBridgeWorker({
        client,
        queueDir,
        handleRequest: async (request) => {
          forwarded.push(`${request.method} ${request.path}${request.query}`);
          return { status: 200, headers: { "content-type": "application/json" }, body: "{}" };
        },
      });
      const requests = { roadmap: PM_ROADMAP_READ, report: KIT_REPORT, summary: OWNER_SUMMARY };
      for (const [id, request] of Object.entries(requests)) {
        await client.writeTextFile(
          path.posix.join(directories.requestsDir, `${id}.json`),
          `${JSON.stringify({ id, ...request, headers: {}, body: "", createdAt: new Date().toISOString() })}\n`,
        );
      }
      await worker.stop({ drainTimeoutMs: 2_000 });

      const response = async (id: string) => JSON.parse(
        await readFile(path.posix.join(directories.responsesDir, `${id}.json`), "utf8"),
      ) as { status: number; body: string };
      expect((await response("roadmap")).status).toBe(200);
      expect((await response("report")).status).toBe(200);
      const refused = await response("summary");
      expect(refused.status).toBe(403);
      expect(JSON.parse(refused.body)).toEqual({ error: `Route not allowed: GET ${OWNER_SUMMARY.path}` });
      expect(forwarded.sort()).toEqual([`GET ${PM_ROADMAP_READ.path}?kind=release`, `POST ${KIT_REPORT.path}`]);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  it("the HTTP/2 server with the route list the host passes forwards the fork routes and refuses an owner-only one", async () => {
    resetBridgeBodyReservationsForTest();
    const bridgeToken = "fork-routes-bridge-token-32-chars";
    const forwarded: string[] = [];
    const [serverSide, clientSide] = duplexPair();
    const handle = createHttp2BridgeServer({
      bridgeToken,
      routes: HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST,
      forwardRequest: async (request) => {
        forwarded.push(`${request.method} ${request.pathname}${request.query}`);
        return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}") };
      },
    });
    handle.bindChannel(channelFromDuplex(serverSide));
    const gateway = createSandboxHttp2BridgeGateway({ bridgeToken, createConnection: () => clientSide });
    try {
      const send = (request: { method: string; path: string; query: string }) => gateway.forwardRequest({
        ...request,
        headers: { "content-type": "application/json" },
        body: request.method === "GET" ? Buffer.alloc(0) : Buffer.from("{}"),
        receivedToken: bridgeToken,
      });
      expect((await send(PM_ROADMAP_READ)).status).toBe(200);
      expect((await send(KIT_REPORT)).status).toBe(200);
      const refused = await send(OWNER_SUMMARY);
      expect(refused.status).toBe(403);
      expect(JSON.parse(refused.body.toString("utf8"))).toEqual({ error: `Route not allowed: GET ${OWNER_SUMMARY.path}` });
      expect(forwarded).toEqual([`GET ${PM_ROADMAP_READ.path}?kind=release`, `POST ${KIT_REPORT.path}`]);
    } finally {
      await gateway.close();
      await handle.close();
    }
  });
});

/** One side of an in-memory duplex pair as the command channel the HTTP/2 server binds (as http2-bridge-server.test.ts). */
function channelFromDuplex(duplex: Duplex): CommandManagedDuplexChannel {
  const dataListeners: Array<(chunk: Uint8Array) => void> = [];
  const exitListeners: Array<(exit: { exitCode: number | null; transportClosed?: boolean }) => void> = [];
  duplex.on("data", (chunk: Buffer) => {
    for (const listener of dataListeners) listener(chunk);
  });
  duplex.on("end", () => {
    for (const listener of exitListeners) listener({ exitCode: null, transportClosed: true });
  });
  return {
    write: (data) => {
      duplex.write(Buffer.from(data));
    },
    onData: (listener) => {
      dataListeners.push(listener);
    },
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    stop: () => {
      duplex.destroy();
    },
    close: async () => {
      duplex.end();
    },
  };
}
