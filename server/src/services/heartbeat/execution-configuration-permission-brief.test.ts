import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  companies,
  createDb,
  departmentAgents,
  departmentStandingRules,
  departments,
  heartbeatRuns,
  issues,
  projects,
} from "@paperclipai/db";
import { renderPaperclipWakePrompt, selectPaperclipPromptSections } from "@paperclipai/adapter-utils/server-utils";
import { execute as executeClaude, resetClaudeCliCapabilitiesCacheForTests } from "@paperclipai/adapter-claude-local/server";
import { execute as executeCodex } from "@paperclipai/adapter-codex-local/server";
import { agentRunBriefFor, deliverAgentRunBrief } from "../agent-integration-run-brief.js";
import { agentIntegrationService } from "../agent-integrations.js";
import { companySkillService } from "../company-skills.js";
import { ROOM_RULES_BRIEF_INTRO, ROOM_RULES_BRIEF_TITLE, roomRulesBriefFor } from "../departments/room-rules-brief.js";
import { instanceSettingsService } from "../instance-settings.js";
import { secretService } from "../secrets.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../__tests__/helpers/embedded-postgres.js";
import { prepareHeartbeatExecutionConfiguration } from "./execution-configuration.js";

/**
 * Fork: every run of an agent gets its run brief: the permission summary
 * (plan §7.6) and the active standing rules of its rooms (§5.3). The
 * execution configuration puts it into the run's task-context section, which
 * every CLI adapter joins into each prompt, and keeps it out of the wake: a
 * non-empty wake makes a resumed session a "resume delta" that leaves out the
 * heartbeat prompt template (and codex's instructions).
 */
const support = await getEmbeddedPostgresTestSupport();
const describePostgres = support.supported ? describe : describe.skip;

const TEMPLATE = "Follow the paperclip heartbeat.";
const INSTRUCTIONS = "You are the managed agent instructions.";
const SERVER_RULE = "Sunucu güncellemeleri izinli saat penceresinde yapılır.";
const BACKEND_RULE = "QA'den geçmiş küçük backend düzeltmeleri canlıya çıkar.";
const OFF_RULE = "Kapatılan deneme kuralı: her şeyi sor.";
const PUSH_RULE = "Yerel saatle gece yarısından sonra bildirim gönderilmez.";

async function writeCapturingCli(commandPath: string, kind: "claude" | "codex") {
  const output = kind === "claude"
    ? [
      { type: "system", subtype: "init", session_id: "11111111-1111-4111-8111-111111111111", model: "claude-sonnet" },
      { type: "assistant", session_id: "11111111-1111-4111-8111-111111111111", message: { content: [{ type: "text", text: "ok" }] } },
      { type: "result", session_id: "11111111-1111-4111-8111-111111111111", result: "ok", usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 } },
    ]
    : [
      { type: "thread.started", thread_id: "codex-session-1" },
      { type: "item.completed", item: { type: "agent_message", text: "ok" } },
      { type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
    ];
  const script = `#!/usr/bin/env node
if (process.argv.includes("--version")) { console.log("2.1.286 (Claude Code)"); process.exit(0); }
const fs = require("node:fs");
const capturePath = process.env.PAPERCLIP_TEST_CAPTURE_PATH;
if (capturePath) fs.writeFileSync(capturePath, JSON.stringify({ argv: process.argv.slice(2), prompt: fs.readFileSync(0, "utf8") }), "utf8");
${output.map((line) => `console.log(${JSON.stringify(JSON.stringify(line))});`).join("\n")}
`;
  await fs.writeFile(commandPath, script, "utf8");
  await fs.chmod(commandPath, 0o755);
}

describePostgres("execution configuration: the agent's run brief (permissions and room rules)", () => {
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let home: string;
  const previousHome = process.env.PAPERCLIP_HOME;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const companyId = randomUUID();
  const projectId = randomUUID();
  const token = "dop_v1_RUN_BRIEF_SECRET_0001";
  const localEnvironmentId = randomUUID();
  let briefedAgentId = "";
  let roomOnlyAgentId = "";
  let switchedOffAgentId = "";
  /** The briefed agent's full run text: its permission summary, then its room's rules. */
  let expected = "";
  let permissionPart = "";
  let rulesPart = "";
  /** The room-only agent's run text: its room's rules alone. */
  let roomOnlyExpected = "";

  beforeAll(async () => {
    home = await fs.mkdtemp(path.join(tmpdir(), "paperclip-permission-brief-"));
    process.env.PAPERCLIP_HOME = home;
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(home, "master.key");
    temporary = await startEmbeddedPostgresTestDatabase("heartbeat-permission-brief-");
    db = createDb(temporary.connectionString);
    await db.insert(companies).values({ id: companyId, name: "Permission brief", issuePrefix: `P${companyId.slice(0, 6)}` });
    await db.insert(projects).values({ id: projectId, companyId, name: "Brief project" });
    const agent = await seedAgent("BackendEngineer");
    briefedAgentId = agent.id;
    const permissions = agentIntegrationService(db);
    await permissions.grant({
      companyId,
      agentId: agent.id,
      key: "digitalocean",
      values: { DIGITALOCEAN_ACCESS_TOKEN: token },
      limits: { allowed: ["Kayıtları okuma"], needsDecision: ["Yeni sunucu açma"] },
      actorUserId: "local-board",
    });
    await permissions.grant({ companyId, agentId: agent.id, key: "adapty", values: {}, actorUserId: "local-board" });
    // The briefed agent works in Teknoloji: two rules on (the newer one last), one switched off.
    await seedRoom({
      key: "teknoloji",
      name: "Teknoloji",
      sortOrder: 1,
      agentIds: [agent.id],
      rules: [
        { body: BACKEND_RULE, at: "2026-11-20T09:00:00Z" },
        { body: OFF_RULE, at: "2026-11-19T09:00:00Z", off: true },
        { body: SERVER_RULE, at: "2026-11-18T09:00:00Z" },
      ],
    });
    // An agent without permissions that leads Pazarlama (and is not listed among its agents).
    roomOnlyAgentId = (await seedAgent("Pazarlama Yöneticisi")).id;
    await seedRoom({
      key: "pazarlama",
      name: "Pazarlama ve büyüme",
      sortOrder: 2,
      leadAgentId: roomOnlyAgentId,
      rules: [{ body: PUSH_RULE, at: "2026-11-21T09:00:00Z" }],
    });
    // An agent whose room has only a switched-off rule.
    switchedOffAgentId = (await seedAgent("Video Yapımcısı")).id;
    await seedRoom({
      key: "kreatif",
      name: "Kreatif stüdyo",
      sortOrder: 3,
      agentIds: [switchedOffAgentId],
      rules: [{ body: "Kapalı kreatif kuralı.", at: "2026-11-22T09:00:00Z", off: true }],
    });

    permissionPart = (await permissions.briefFor(companyId, agent.id)).text!;
    rulesPart = (await roomRulesBriefFor(db, companyId, agent.id)).text!;
    expected = (await agentRunBriefFor(db, companyId, agent.id)).text!;
    roomOnlyExpected = (await agentRunBriefFor(db, companyId, roomOnlyAgentId)).text!;
  }, 60_000);

  afterEach(() => {
    resetClaudeCliCapabilitiesCacheForTests();
  });

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
    if (previousHome === undefined) delete process.env.PAPERCLIP_HOME;
    else process.env.PAPERCLIP_HOME = previousHome;
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    if (home) await fs.rm(home, { recursive: true, force: true });
  });

  async function seedAgent(name: string) {
    const [agent] = await db.insert(agents).values({
      companyId,
      name,
      role: "engineer",
      status: "idle",
      adapterType: "codex_local",
      adapterConfig: { model: "agent-model", env: { AGENT_ONLY: { type: "plain", value: "kept" } } },
    }).returning();
    return agent!;
  }

  async function seedRoom(input: {
    key: string;
    name: string;
    sortOrder: number;
    leadAgentId?: string;
    agentIds?: string[];
    rules: Array<{ body: string; at: string; off?: boolean }>;
  }) {
    const [room] = await db.insert(departments).values({
      companyId,
      key: input.key,
      name: input.name,
      sortOrder: input.sortOrder,
      leadAgentId: input.leadAgentId ?? null,
    }).returning();
    for (const agentId of input.agentIds ?? []) {
      await db.insert(departmentAgents).values({ companyId, departmentId: room!.id, agentId });
    }
    for (const rule of input.rules) {
      const at = new Date(rule.at);
      await db.insert(departmentStandingRules).values({
        companyId, departmentId: room!.id, body: rule.body, createdAt: at, archivedAt: rule.off ? at : null,
      });
    }
    return room!;
  }

  /** Runs the real preparation step for one run of the agent, as the heartbeat does. */
  async function prepare(agentId: string, issueId: string | null, initialContext: Record<string, unknown> = {}) {
    const [agent] = await db.select().from(agents).where(eq(agents.id, agentId));
    const [run] = await db.insert(heartbeatRuns).values({
      companyId,
      agentId,
      status: "running",
      ...(issueId ? { issueId, scopeKind: "issue" } : {}),
      contextSnapshot: issueId ? { issueId } : {},
    }).returning();
    const context: Record<string, unknown> = { ...(issueId ? { issueId } : {}), ...initialContext };
    const result = await prepareHeartbeatExecutionConfiguration(db, {
      run: run!,
      agent: agent!,
      task: {
        issueId,
        context,
        responsibleUserId: null,
        acceptedPlanContinuationWake: false,
        acceptedPlanWakeRoutingDecision: null,
        taskProjectContext: null,
        routineEnvContext: { routineId: null, env: null, responsibleUserId: null },
      },
      config: { sourceWorkspaceConfig: agent!.adapterConfig as Record<string, unknown>, aiBinding: undefined },
      policy: {
        trustPreset: { kind: "standard", preset: "standard", boundary: null, sourcePresets: {} },
        useIsolatedTaskDirectory: false,
        explicitTaskDirectory: false,
      },
      environment: {
        // Only recorded in the run's config snapshot here; the run stays on the local machine.
        selectedEnvironmentId: localEnvironmentId,
        selectedEnvironmentForConfig: null,
        resolvedInstanceSettings: await instanceSettingsService(db).get(),
        persistedNativeExecutionInput: null,
      },
      services: {
        secretsSvc: secretService(db),
        companySkills: companySkillService(db),
        appendRunEvent: vi.fn(),
        finalizeAiConnectionBusyDeferral: vi.fn(),
      },
      onFailureSecretsResolved: () => {},
      onManagedAiRuntimeAcquired: () => {},
      onIdentityRedactorPrepared: () => {},
    });
    if (!result.prepared) throw new Error("preparation did not finish");
    return { result, context };
  }

  function expectNoSecret(...values: unknown[]) {
    for (const value of values) expect(JSON.stringify(value)).not.toContain(token);
  }

  it("builds one run text: the permission summary, then the active rules of the agent's room", () => {
    expect(permissionPart).toContain("## Yetkilerin");
    expect(permissionPart).toContain("- DigitalOcean (kurulum yarım) · ortam değişkeni: DIGITALOCEAN_ACCESS_TOKEN");
    expect(permissionPart).toContain("Kendi başına yapabilirsin: Kayıtları okuma.");
    expect(permissionPart).toContain("Önce karar iste: Yeni sunucu açma.");
    expect(permissionPart).toContain("- Adapty (bağlı) · anahtar yok");
    // Grouped by room, oldest first and newest last; the switched-off rule stays out.
    expect(rulesPart).toBe([
      ROOM_RULES_BRIEF_TITLE,
      "",
      ROOM_RULES_BRIEF_INTRO,
      "",
      "### Teknoloji",
      `- ${SERVER_RULE}`,
      `- ${BACKEND_RULE}`,
    ].join("\n"));
    expect(expected).toBe(`${permissionPart}\n\n${rulesPart}`);
    expect(expected).not.toContain(OFF_RULE);
    // Another room's rules never reach this agent.
    expect(expected).not.toContain(PUSH_RULE);
    // A room lead without permissions gets its room's rules alone.
    expect(roomOnlyExpected.startsWith(ROOM_RULES_BRIEF_TITLE)).toBe(true);
    expect(roomOnlyExpected).toContain(`### Pazarlama ve büyüme\n- ${PUSH_RULE}`);
    expect(roomOnlyExpected).not.toContain("## Yetkilerin");
    expectNoSecret(expected, roomOnlyExpected);
  });

  it("puts the brief in the task context of timer runs and task runs, never in the wake, with names and never a value", async () => {
    // A timer run: no task, an empty wake.
    const timer = await prepare(briefedAgentId, null);
    expect(timer.context.paperclipTaskMarkdown).toBe(expected);
    expect(timer.context.paperclipTaskMarkdownCompact).toBe(expected);
    const timerWake = timer.context.paperclipWake as { connectionInstructions: unknown };
    expect(timerWake.connectionInstructions).toBeNull();
    expect(renderPaperclipWakePrompt(timer.context.paperclipWake)).toBe("");
    // A resumed session still sees an empty wake, so it keeps its full prompt, and gets the brief.
    for (const resumedSession of [false, true]) {
      const sections = selectPaperclipPromptSections(timer.context, { resumedSession, includeCommunicationGuidance: false });
      expect(sections.wakePrompt, `resumed: ${resumedSession}`).toBe("");
      expect(sections.taskContextNote, `resumed: ${resumedSession}`).toBe(expected);
    }
    // The process and HTTP adapters read the run's connection instructions; the native runner its runtime config.
    expect((timer.context.connectionInstructions as { text: string }).text).toBe(expected);
    const delivered = timer.result.runtimeConfig.paperclipConnectionInstructions as { text: string; digest: string };
    expect(delivered.text).toBe(expected);
    expect(delivered.digest).toMatch(/^[0-9a-f]{64}$/);
    // The key itself still reaches the run, only as the environment variable.
    expect((timer.result.runtimeConfig.env as Record<string, unknown>).DIGITALOCEAN_ACCESS_TOKEN).toBe(token);
    expectNoSecret(timer.context, delivered);
    // The same rules give the same text in the next run, so a resumed native session keeps its context digest.
    const again = await prepare(briefedAgentId, null);
    expect((again.result.runtimeConfig.paperclipConnectionInstructions as { digest: string }).digest).toBe(delivered.digest);

    // A task run: the brief follows each task brief variant the adapters choose from.
    const [issue] = await db.insert(issues).values({
      companyId, projectId, title: "Brief task", status: "todo", assigneeAgentId: briefedAgentId, issueNumber: 1,
    }).returning();
    const taskContext = {
      paperclipTaskMarkdown: "## Task\n\nFull brief with comments",
      paperclipTaskMarkdownAssignment: "## Task\n\nFull brief",
      paperclipTaskMarkdownCompact: "## Task\n\nCompact brief with comments",
      paperclipTaskMarkdownAssignmentCompact: "## Task\n\nCompact brief",
      paperclipWake: { reason: "issue_commented", issue: { id: issue!.id, identifier: "P-1", title: "Brief task", status: "todo" } },
    };
    const task = await prepare(briefedAgentId, issue!.id, taskContext);
    for (const key of Object.keys(taskContext).filter((name) => name.startsWith("paperclipTaskMarkdown"))) {
      expect(task.context[key], key).toBe(`${taskContext[key as keyof typeof taskContext] as string}\n\n${expected}`);
    }
    expect((task.context.paperclipWake as { connectionInstructions: unknown }).connectionInstructions).toBeNull();
    const resumedTask = selectPaperclipPromptSections(task.context, { resumedSession: true, includeCommunicationGuidance: false });
    expect(resumedTask.taskContextNote).toBe(`## Task\n\nCompact brief\n\n${expected}`);
    expect(resumedTask.wakePrompt).not.toContain("## Yetkilerin");
    expect(resumedTask.wakePrompt).not.toContain(ROOM_RULES_BRIEF_TITLE);
    expectNoSecret(task.context);

    // A room agent without permissions: its timer run carries the room rules alone, outside the wake.
    const roomOnly = await prepare(roomOnlyAgentId, null);
    expect(roomOnly.context.paperclipTaskMarkdown).toBe(roomOnlyExpected);
    expect(roomOnly.context.paperclipTaskMarkdownCompact).toBe(roomOnlyExpected);
    expect((roomOnly.context.paperclipWake as { connectionInstructions: unknown }).connectionInstructions).toBeNull();
    expect(renderPaperclipWakePrompt(roomOnly.context.paperclipWake)).toBe("");
    expect((roomOnly.result.runtimeConfig.paperclipConnectionInstructions as { text: string }).text).toBe(roomOnlyExpected);
  });

  it("keeps the heartbeat template and codex's instructions in resumed timer runs, and delivers the room rules", async () => {
    const root = await fs.mkdtemp(path.join(tmpdir(), "paperclip-permission-brief-adapters-"));
    const workspace = path.join(root, "workspace");
    const bin = path.join(root, "bin");
    const capturePath = path.join(root, "capture.json");
    const instructionsPath = path.join(root, "AGENTS.md");
    await fs.mkdir(workspace, { recursive: true });
    await fs.mkdir(bin, { recursive: true });
    await fs.mkdir(path.join(root, ".codex"), { recursive: true });
    await fs.writeFile(path.join(root, ".codex", "auth.json"), `${JSON.stringify({ OPENAI_API_KEY: "sk-test-codex-local" })}\n`, "utf8");
    await fs.writeFile(instructionsPath, `${INSTRUCTIONS}\n`, "utf8");
    await writeCapturingCli(path.join(bin, "claude"), "claude");
    await writeCapturingCli(path.join(bin, "codex"), "codex");
    const previous = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME };
    process.env.HOME = root;
    process.env.CODEX_HOME = path.join(root, ".codex");
    // The agent with permissions and room rules, and the room lead with room rules alone.
    const cases = [
      { agentId: briefedAgentId, name: "BackendEngineer", brief: expected, rule: BACKEND_RULE, room: "### Teknoloji" },
      { agentId: roomOnlyAgentId, name: "Pazarlama Yöneticisi", brief: roomOnlyExpected, rule: PUSH_RULE, room: "### Pazarlama ve büyüme" },
    ];
    try {
      for (const item of cases) {
        const { context } = await prepare(item.agentId, null);
        const agent = { id: item.agentId, companyId, name: item.name };

        let claudeMetrics: Record<string, number> = {};
        const claude = await executeClaude({
          runId: `run-claude-resumed-timer-${item.agentId}`,
          agent: { ...agent, adapterType: "claude_local", adapterConfig: { engine: "cli" } },
          runtime: { sessionId: "11111111-1111-4111-8111-111111111111", sessionParams: null, sessionDisplayId: null, taskKey: null },
          config: {
            engine: "cli",
            command: path.join(bin, "claude"),
            cwd: workspace,
            env: { PAPERCLIP_TEST_CAPTURE_PATH: capturePath },
            promptTemplate: TEMPLATE,
          },
          context: structuredClone(context),
          authToken: "run-token",
          onLog: async () => {},
          onMeta: async (meta) => { claudeMetrics = (meta.promptMetrics ?? {}) as Record<string, number>; },
        });
        expect(claude.exitCode, item.name).toBe(0);
        const claudeCapture = JSON.parse(await fs.readFile(capturePath, "utf8")) as { argv: string[]; prompt: string };
        expect(claudeCapture.argv, item.name).toContain("--resume");
        expect(claudeCapture.prompt, item.name).toContain(TEMPLATE);
        expect(claudeCapture.prompt, item.name).toContain(item.brief);
        expect(claudeCapture.prompt, item.name).toContain(`${ROOM_RULES_BRIEF_TITLE}\n\n${ROOM_RULES_BRIEF_INTRO}`);
        expect(claudeCapture.prompt, item.name).toContain(`${item.room}\n`);
        expect(claudeCapture.prompt, item.name).toContain(`- ${item.rule}`);
        expect(claudeCapture.prompt, item.name).not.toContain(OFF_RULE);
        expect(claudeCapture.prompt, item.name).not.toContain(token);
        expect(claudeMetrics.wakePromptChars, item.name).toBe(0);
        expect(claudeMetrics.heartbeatPromptChars, item.name).toBeGreaterThan(0);

        let codexMetrics: Record<string, number> = {};
        const codex = await executeCodex({
          runId: `run-codex-resumed-timer-${item.agentId}`,
          agent: { ...agent, adapterType: "codex_local", adapterConfig: { engine: "cli" } },
          runtime: {
            sessionId: null,
            sessionParams: { sessionId: "codex-session-1", cwd: workspace },
            sessionDisplayId: null,
            taskKey: null,
          },
          config: {
            engine: "cli",
            command: path.join(bin, "codex"),
            cwd: workspace,
            instructionsFilePath: instructionsPath,
            env: { PAPERCLIP_TEST_CAPTURE_PATH: capturePath },
            promptTemplate: TEMPLATE,
          },
          context: structuredClone(context),
          authToken: "run-token",
          onLog: async () => {},
          onMeta: async (meta) => { codexMetrics = (meta.promptMetrics ?? {}) as Record<string, number>; },
        });
        expect(codex.exitCode, item.name).toBe(0);
        const codexCapture = JSON.parse(await fs.readFile(capturePath, "utf8")) as { argv: string[]; prompt: string };
        expect(codexCapture.argv, item.name).toEqual(expect.arrayContaining(["resume", "codex-session-1"]));
        expect(codexCapture.prompt, item.name).toContain(INSTRUCTIONS);
        expect(codexCapture.prompt, item.name).toContain(TEMPLATE);
        expect(codexCapture.prompt, item.name).toContain(item.brief);
        expect(codexCapture.prompt, item.name).toContain(`${item.room}\n`);
        expect(codexCapture.prompt, item.name).toContain(`- ${item.rule}`);
        expect(codexCapture.prompt, item.name).not.toContain(OFF_RULE);
        expect(codexCapture.prompt, item.name).not.toContain(token);
        expect(codexMetrics.wakePromptChars, item.name).toBe(0);
        expect(codexMetrics.instructionsChars, item.name).toBeGreaterThan(0);
        expect(codexMetrics.heartbeatPromptChars, item.name).toBeGreaterThan(0);
      }
    } finally {
      if (previous.HOME === undefined) delete process.env.HOME;
      else process.env.HOME = previous.HOME;
      if (previous.CODEX_HOME === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous.CODEX_HOME;
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("adds nothing to the runs of an agent with neither permissions nor active room rules", async () => {
    // No permission and no room; then a room whose only rule is switched off.
    const outsider = await seedAgent("NoPermissions");
    for (const agentId of [outsider.id, switchedOffAgentId]) {
      const { result, context } = await prepare(agentId, null);
      expect(result.runtimeConfig.paperclipConnectionInstructions ?? null).toBeNull();
      expect(context.connectionInstructions ?? null).toBeNull();
      expect((context.paperclipWake as { connectionInstructions: unknown }).connectionInstructions).toBeNull();
      expect(context.paperclipTaskMarkdown).toBeUndefined();
      expect(context.paperclipTaskMarkdownCompact).toBeUndefined();
      expect(renderPaperclipWakePrompt(context.paperclipWake)).not.toContain("Yetkilerin");
      expect((await agentRunBriefFor(db, companyId, agentId)).text).toBeNull();
    }
  });

  it("gives the native runner the brief in its runtime context and keeps a task wake's description", async () => {
    const upstream = { text: "## Connection instructions\n\nupstream", digest: "upstream-digest" };
    const native = await deliverAgentRunBrief(db, { companyId, agentId: briefedAgentId, native: true }, {
      context: { connectionInstructions: upstream, paperclipWake: { connectionInstructions: null } },
      runtimeConfig: { paperclipConnectionInstructions: upstream },
    });
    expect(native.carrier).toBe("runtime_context");
    expect((native.runtimeConfig.paperclipConnectionInstructions as { text: string }).text).toBe(`${upstream.text}\n\n${expected}`);

    // A task wake without a task brief keeps its issue description; the brief rides in that wake.
    const issueWake = { reason: "issue_assigned", issue: { id: randomUUID(), identifier: "P-2", title: "Wake only", description: "Read the logs." } };
    const context: Record<string, unknown> = { paperclipWake: { ...issueWake, connectionInstructions: null } };
    const wake = await deliverAgentRunBrief(db, { companyId, agentId: briefedAgentId, native: false }, { context, runtimeConfig: {} });
    expect(wake.carrier).toBe("wake");
    expect(context.paperclipTaskMarkdown).toBeUndefined();
    const prompt = renderPaperclipWakePrompt(context.paperclipWake);
    expect(prompt).toContain("Read the logs.");
    expect(prompt).toContain(expected);

    // Without permissions or rules, nothing changes.
    const other = await seedAgent("Unbriefed");
    const untouched: Record<string, unknown> = { paperclipWake: {} };
    const none = await deliverAgentRunBrief(db, { companyId, agentId: other.id, native: false }, { context: untouched, runtimeConfig: {} });
    expect(none).toEqual({ runtimeConfig: {}, carrier: "none" });
    expect(untouched).toEqual({ paperclipWake: {} });
    // A brief that cannot be built never stops the run.
    const failing = await deliverAgentRunBrief(db, { companyId, agentId: "not-a-uuid", native: false }, { context: {}, runtimeConfig: {} });
    expect(failing.carrier).toBe("none");
  });
});
