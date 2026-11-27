import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { resolve } from "node:path";
import { promisify } from "node:util";
import express from "express";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  authUsers,
  companies,
  companyMemberships,
  createDb,
  issueLabels,
  issueRelations,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import { errorHandler } from "../middleware/index.js";
import { companyRoutes } from "../routes/companies.js";
import { departmentRoutes } from "../routes/departments.js";
import { issueRoutes } from "../routes/issues.js";
import { projectRoutes } from "../routes/projects.js";
import { releaseWorkRoutes } from "../routes/release-work.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

const run = promisify(execFile);
const SCRIPT = resolve(import.meta.dirname, "../../../scripts/fork/release-from-blocked.mjs");
const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

describeEmbeddedPostgres("scripts/fork/release-from-blocked.mjs (plan §7.10 item 4)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let server: Server | null = null;
  let apiUrl = "";
  const companyId = randomUUID();
  const projectId = randomUUID();
  const user = `board-${randomUUID().slice(0, 8)}`;
  const prefix = `S${randomUUID().replace(/-/g, "").slice(0, 5).toUpperCase()}`;
  const ids: Record<string, string> = {};

  async function script(
    extra: string[],
    env: Record<string, string> = {},
    target: { project: string; platform: string; version: string; status: string; blocker: string } = {
      project: "Securezone",
      platform: "ios",
      version: "5.0.8",
      status: "in_review",
      blocker: `${prefix}-1`,
    },
  ) {
    const args = [
      SCRIPT,
      "--api-url",
      apiUrl,
      "--company",
      prefix,
      "--project",
      target.project,
      "--platform",
      target.platform,
      "--version",
      target.version,
      "--status",
      target.status,
      "--blocker",
      target.blocker,
      ...extra,
    ];
    try {
      const result = await run(process.execPath, args, { env: { ...process.env, ...env }, timeout: 60_000 });
      return { code: 0, out: result.stdout, err: result.stderr };
    } catch (error) {
      const failure = error as { code?: number; stdout?: string; stderr?: string };
      return { code: failure.code ?? 1, out: failure.stdout ?? "", err: failure.stderr ?? "" };
    }
  }

  async function status(key: string) {
    return (await db.select({ status: issues.status }).from(issues).where(eq(issues.id, ids[key]!)))[0]!.status;
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-release-script-");
    db = createDb(tempDb.connectionString);
    const now = new Date();
    await db.insert(companies).values({ id: companyId, name: "Betik testi", issuePrefix: prefix, requireBoardApprovalForNewAgents: false });
    await db.insert(authUsers).values({ id: user, name: "Sahip", email: `${user}@example.test`, createdAt: now, updatedAt: now });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: user, status: "active", membershipRole: "owner" });
    await db.insert(projects).values({ id: projectId, companyId, name: "Securezone" });
    const rows: Array<[string, string, string]> = [
      ["rc", "Securezone 5.0.8 (3) cihaz testi", "in_review"],
      ["a", "Arapça Restore düğmesi", "blocked"],
      ["b", "Açılış kampanyası süre sınırı", "blocked"],
      ["c", "Kampanya ekranı ölçümü", "blocked"],
      ["other", "Backend uç noktası", "todo"],
      ["d", "Hem sürümü hem backend'i bekleyen iş", "blocked"],
    ];
    for (const [index, [key, title, state]] of rows.entries()) {
      const [row] = await db
        .insert(issues)
        .values({ companyId, projectId, title, status: state, priority: "medium", identifier: `${prefix}-${index + 1}`, issueNumber: index + 1 })
        .returning();
      ids[key] = row!.id;
    }
    await db.insert(issueRelations).values(
      [
        [ids.rc, ids.a],
        [ids.rc, ids.b],
        [ids.rc, ids.c],
        [ids.rc, ids.d],
        [ids.other, ids.d],
      ].map(([blocker, blocked]) => ({ companyId, issueId: blocker!, relatedIssueId: blocked!, type: "blocks" as const })),
    );

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = {
        type: "board",
        userId: user,
        companyIds: [companyId],
        memberships: [{ companyId, membershipRole: "owner", status: "active" }],
        isInstanceAdmin: true,
        source: "local_implicit",
      } as Express.Request["actor"];
      next();
    });
    app.use("/api/companies", companyRoutes(db));
    app.use("/api", projectRoutes(db));
    app.use("/api", releaseWorkRoutes(db));
    app.use("/api", departmentRoutes(db));
    app.use("/api", issueRoutes(db, {} as never));
    app.use(errorHandler);
    server = await new Promise<Server>((done) => {
      const listening = app.listen(0, "127.0.0.1", () => done(listening));
    });
    apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 120_000);

  afterAll(async () => {
    await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
    await tempDb?.cleanup();
  });

  it("refuses to run without its arguments", async () => {
    const result = await run(process.execPath, [SCRIPT, "--api-url", "http://127.0.0.1:9"]).catch((error) => error as { code: number; stderr: string });
    expect((result as { code: number }).code).toBe(1);
    expect((result as { stderr: string }).stderr).toContain("--company is required");
  });

  it("plans in a dry run, applies, and changes nothing the second time", async () => {
    const secret = `pc-key-${randomUUID()}`;
    const dry = await script([], { PAPERCLIP_API_KEY: secret });
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out).toContain("dry run");
    expect(dry.out).toContain("Release Securezone 5.0.8: will be created");
    // Printed in the order the changes are made: done first, the blocker relation last.
    expect(dry.out).toMatch(new RegExp(`${prefix}-2 "Arapça Restore düğmesi" \\[blocked\\] → set done · link to the release · remove blocker ${prefix}-1`));
    expect(dry.out).toContain(`stays blocked: still waits for ${prefix}-5`);
    expect(dry.out).toContain("Planned: 1 release created, 0 status change, 5 links, 4 blocker removals, 3 set done");
    expect(`${dry.out}${dry.err}`).not.toContain(secret);
    // Nothing changed.
    expect(await db.select().from(roadmapItems).where(eq(roadmapItems.companyId, companyId))).toHaveLength(0);
    expect(await status("a")).toBe("blocked");

    const applied = await script(["--apply"], { PAPERCLIP_API_KEY: secret });
    expect(applied.code, `${applied.out}\n${applied.err}`).toBe(0);
    expect(`${applied.out}${applied.err}`).not.toContain(secret);
    const [release] = await db.select().from(roadmapItems).where(eq(roadmapItems.companyId, companyId));
    expect(release).toMatchObject({ kind: "release", label: "5.0.8", status: "in_review", metadata: { platform: "ios" } });
    expect(applied.out).toContain('release label "Securezone iOS 5.0.8"');
    expect([await status("a"), await status("b"), await status("c")]).toEqual(["done", "done", "done"]);
    expect(await status("d")).toBe("blocked");
    expect(await status("rc")).toBe("in_review");
    const edges = await db.select().from(issueRelations).where(eq(issueRelations.companyId, companyId));
    expect(edges.map((edge) => [edge.issueId, edge.relatedIssueId])).toEqual([[ids.other, ids.d]]);
    const links = await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.roadmapItemId, release!.id));
    expect(links.map((link) => link.issueId).sort()).toEqual([ids.rc, ids.a, ids.b, ids.c, ids.d].sort());
    expect(links.find((link) => link.issueId === ids.a)?.summary).toBe("Arapça Restore düğmesi");
    const labelled = await db
      .select({ issueId: issueLabels.issueId })
      .from(issueLabels)
      .where(and(eq(issueLabels.companyId, companyId), eq(issueLabels.labelId, release!.issueLabelId!)));
    expect(labelled).toHaveLength(5);

    const again = await script(["--apply"]);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("(nothing to change)");
    expect(again.out).toContain("Label sync: 0 added, 0 removed");
  });

  it("works when the release task is already in the release (the API refuses to put a waiting task beside it)", async () => {
    const fieldProject = randomUUID();
    await db.insert(projects).values({ id: fieldProject, companyId, name: "SecureField" });
    const rows: Array<[string, string, string]> = [
      ["rc2", "SecureField 7.6 (3) gönderimi", "in_review"],
      ["e", "Arapça Restore metni", "blocked"],
      ["backend", "Panel uç noktası", "todo"],
      ["f", "Hem sürümü hem paneli bekleyen iş", "blocked"],
    ];
    for (const [offset, [key, title, state]] of rows.entries()) {
      const number = 10 + offset;
      const [row] = await db
        .insert(issues)
        .values({ companyId, projectId: fieldProject, title, status: state, priority: "medium", identifier: `${prefix}-${number}`, issueNumber: number })
        .returning();
      ids[key] = row!.id;
    }
    await db.insert(issueRelations).values(
      [
        [ids.rc2, ids.e],
        [ids.rc2, ids.f],
        [ids.backend, ids.f],
      ].map(([blocker, blocked]) => ({ companyId, issueId: blocker!, relatedIssueId: blocked!, type: "blocks" as const })),
    );
    // Someone made the release and put the release task into it before the script runs.
    const created = await fetch(`${apiUrl}/api/companies/${companyId}/roadmap-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "release", title: "SecureField 7.6", projectId: fieldProject, label: "7.6", status: "ready", metadata: { platform: "macos" } }),
    });
    const release = (await created.json()) as { id: string; issueLabelId: string };
    const linked = await fetch(`${apiUrl}/api/issues/${ids.rc2}/roadmap-item`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "release", roadmapItemId: release.id, summary: "Sürüm görevi." }),
    });
    expect(linked.status).toBe(200);

    const target = { project: "SecureField", platform: "macos", version: "7.6", status: "ready", blocker: `${prefix}-10` };
    const dry = await script([], {}, target);
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out).toContain("Release SecureField 7.6 [macos]: found, status ready");
    // The task that stays blocked drops the release task first, then joins.
    expect(dry.out).toContain(`${prefix}-13 "Hem sürümü hem paneli bekleyen iş" [blocked] → remove blocker ${prefix}-10 · link to the release · stays blocked: still waits for ${prefix}-12`);
    expect(dry.out).toContain("Planned: 0 release created, 0 status change, 2 links, 2 blocker removals, 1 set done");

    const applied = await script(["--apply"], {}, target);
    expect(applied.code, `${applied.out}\n${applied.err}`).toBe(0);
    expect(applied.out).not.toContain("FAILED");
    expect([await status("e"), await status("f"), await status("rc2")]).toEqual(["done", "blocked", "in_review"]);
    const links = await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.roadmapItemId, release.id));
    expect(links.map((link) => link.issueId).sort()).toEqual([ids.rc2, ids.e, ids.f].sort());
    const edges = await db.select().from(issueRelations).where(eq(issueRelations.relatedIssueId, ids.f));
    expect(edges.map((edge) => edge.issueId)).toEqual([ids.backend]);
    expect(applied.out).toContain('release label "SecureField macOS 7.6"');

    const again = await script(["--apply"], {}, target);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("(nothing to change)");
  });

  it("never closes a task that still waits for a decision, a person or an unblock owner, leaves cancelled and --skip tasks alone, and picks the release of the right platform", async () => {
    const vaultProject = randomUUID();
    await db.insert(projects).values({ id: vaultProject, companyId, name: "Kasa" });
    // The Mac build has the same version: it is another release and must not be used.
    const macCreated = await fetch(`${apiUrl}/api/companies/${companyId}/roadmap-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "release", title: "Kasa 2.0", projectId: vaultProject, label: "2.0", status: "testing", metadata: { platform: "macos" } }),
    });
    const mac = (await macCreated.json()) as { id: string };
    const rows: Array<[string, string, string]> = [
      ["rc3", "Kasa 2.0 iOS gönderimi", "in_review"],
      ["g", "Sahibin kararını bekleyen iş", "blocked"],
      ["h", "Cihaz testini bekleyen iş", "blocked"],
      ["i", "Kurulun işini bekleyen iş", "blocked"],
      ["j", "Yalnız sürümü bekleyen iş", "blocked"],
      ["k", "İptal edilmiş iş", "cancelled"],
      ["l", "Sahibin ayırdığı iş", "blocked"],
    ];
    for (const [offset, [key, title, state]] of rows.entries()) {
      const number = 20 + offset;
      const [row] = await db
        .insert(issues)
        .values({
          companyId,
          projectId: vaultProject,
          title,
          status: state,
          priority: "medium",
          identifier: `${prefix}-${number}`,
          issueNumber: number,
          ...(key === "i" ? { unblockDescriptor: { owner: "board" as const, action: "Mağaza sözleşmesini onayla" } } : {}),
        })
        .returning();
      ids[key] = row!.id;
    }
    await db.insert(issueRelations).values(
      ["g", "h", "i", "j", "k", "l"].map((key) => ({ companyId, issueId: ids.rc3!, relatedIssueId: ids[key]!, type: "blocks" as const })),
    );
    const [question] = await db
      .insert(issueThreadInteractions)
      .values({ companyId, issueId: ids.g!, kind: "request_confirmation", status: "pending", payload: { version: 1, prompt: "Yayına alayım mı?" } as never })
      .returning();
    await db.insert(issueWaitReasons).values({ companyId, issueId: ids.h!, kind: "device", note: "Berna iPhone'u şarjda" });

    const target = { project: "Kasa", platform: "ios", version: "2.0", status: "testing", blocker: `${prefix}-20` };
    const skip = ["--skip", `${prefix}-26`];
    const dry = await script(skip, {}, target);
    expect(dry.code, dry.err).toBe(0);
    expect(dry.out).toContain("Release Kasa 2.0: will be created (platform ios, status testing)");
    expect(dry.out).toContain("(Kasa 2.0 [macos] has the same version for another platform and is not used)");
    expect(dry.out).toContain(`${prefix}-21 "Sahibin kararını bekleyen iş" [blocked] → link to the release · remove blocker ${prefix}-20 · stays blocked: a pending decision (question or approval)`);
    expect(dry.out).toContain(`${prefix}-22 "Cihaz testini bekleyen iş" [blocked] → link to the release · remove blocker ${prefix}-20 · stays blocked: device wait "Berna iPhone'u şarjda"`);
    expect(dry.out).toContain(`${prefix}-23 "Kurulun işini bekleyen iş" [blocked] → link to the release · remove blocker ${prefix}-20 · stays blocked: an unblock owner (the board)`);
    expect(dry.out).toContain(`${prefix}-24 "Yalnız sürümü bekleyen iş" [blocked] → set done · link to the release · remove blocker ${prefix}-20`);
    expect(dry.out).toContain(`${prefix}-25 "İptal edilmiş iş" [cancelled] → skipped (cancelled): left as is`);
    expect(dry.out).toContain(`${prefix}-26 "Sahibin ayırdığı iş" [blocked] → skipped (named with --skip): left as is`);
    expect(dry.out).toContain("Planned: 1 release created, 0 status change, 5 links, 4 blocker removals, 1 set done · 2 skipped");

    const applied = await script([...skip, "--apply"], {}, target);
    expect(applied.code, `${applied.out}\n${applied.err}`).toBe(0);
    expect(applied.out).not.toContain("FAILED");
    const releases = await db.select().from(roadmapItems).where(eq(roadmapItems.projectId, vaultProject));
    const ios = releases.find((row) => row.id !== mac.id)!;
    expect(ios).toMatchObject({ label: "2.0", status: "testing", metadata: { platform: "ios" } });
    expect(await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.roadmapItemId, mac.id))).toHaveLength(0);
    // Real waits stay blocked, keep their question, wait and unblock owner, and join the release.
    expect([await status("g"), await status("h"), await status("i"), await status("j")]).toEqual(["blocked", "blocked", "blocked", "done"]);
    const [stillPending] = await db.select().from(issueThreadInteractions).where(eq(issueThreadInteractions.id, question!.id));
    expect(stillPending!.status).toBe("pending");
    expect(await db.select().from(issueWaitReasons).where(eq(issueWaitReasons.issueId, ids.h!))).toHaveLength(1);
    const [owned] = await db.select({ unblockDescriptor: issues.unblockDescriptor }).from(issues).where(eq(issues.id, ids.i!));
    expect(owned!.unblockDescriptor).toMatchObject({ owner: "board" });
    const links = await db.select().from(roadmapItemIssues).where(eq(roadmapItemIssues.roadmapItemId, ios.id));
    expect(links.map((link) => link.issueId).sort()).toEqual([ids.rc3, ids.g, ids.h, ids.i, ids.j].sort());
    // Cancelled and skipped tasks: not linked, still waiting for the release task.
    expect([await status("k"), await status("l")]).toEqual(["cancelled", "blocked"]);
    const left = await db.select().from(issueRelations).where(eq(issueRelations.issueId, ids.rc3!));
    expect(left.map((edge) => edge.relatedIssueId).sort()).toEqual([ids.k, ids.l].sort());

    const again = await script([...skip, "--apply"], {}, target);
    expect(again.code, again.err).toBe(0);
    expect(again.out).toContain("· 2 skipped (nothing to change)");

    // A lower --status never moves the release back.
    const back = await script(skip, {}, { ...target, status: "planned" });
    expect(back.code, back.err).toBe(0);
    expect(back.out).toContain("Release Kasa 2.0 [ios]: found, status testing");
    expect(back.out).toContain("Warning: status stays testing: --status planned would move it back");
    expect(back.out).toContain("0 status change");
  });
});
