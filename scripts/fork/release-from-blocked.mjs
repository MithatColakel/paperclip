#!/usr/bin/env node
/**
 * release-from-blocked.mjs — fork (release-work), plan
 * doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.10 item 4.
 *
 * Work that only waited for its release is done, not blocked. This script
 * moves such tasks onto the release: it finds (or creates) the release on the
 * roadmap, finds the tasks that are blocked by the release task(s), and for
 * each one
 *   1. sets it done, only if it is blocked and waits for nothing else: no
 *      other unfinished task, no pending question or approval, no unblock
 *      owner and no stated wait (a person, a device, a date, something else).
 *      Such a task stays blocked, because closing it would expire its pending
 *      questions and drop its wait;
 *   2. links it to the release with a one-line summary (its title, at most
 *      140 characters) — a task in another release is moved,
 *   3. removes the blocker relation to the release task(s),
 * then links the release task itself to the release without closing it and
 * runs the release label sync. Every change goes through the API, so each one
 * is in the activity log. Running it again changes nothing, and a run that
 * stopped half way is finished by the next one (the blocker relation goes
 * last, so a task is found again until it is done). The API refuses to put a
 * blocked task and a task it waits for into the same release, so a task that
 * stays blocked drops a blocker that is already in the release before it joins.
 *
 * Left alone: cancelled tasks and the tasks named with --skip (the dry run
 * lists them).
 *
 * The release is the open release of the product with this version AND this
 * platform: an iOS and a Mac build with the same version are two releases
 * (SecureField 7.6). A release with the version but no platform is used when
 * there is no better match; otherwise a new release is created. An existing
 * release's status only moves forward (planned → in_progress → testing →
 * ready → in_review → released); the script never moves it back or cancels it.
 *
 * Default is a dry run: it reads everything live and prints what it would do.
 * Add --apply to make the changes.
 *
 * Usage:
 *   PAPERCLIP_API_KEY=<board key> node scripts/fork/release-from-blocked.mjs \
 *     --api-url https://paperclip.example.com \
 *     --company VPN --project "Securezone" --platform ios \
 *     --version 5.0.8 --status in_review \
 *     --blocker VPN-916 [--blocker VPN-917] [--skip VPN-930] [--apply]
 *
 * Arguments:
 *   --api-url <url>        Paperclip address (with or without /api).
 *   --company <prefix>     Task prefix of the company (e.g. VPN).
 *   --project <name|id>    The product the release belongs to.
 *   --platform <platform>  ios | macos | android | web | backend | server | panel | other
 *                          (finds the release, and is stored when the release is created).
 *   --version <label>      The release's version label (e.g. "5.0.8", "7.6 (3)").
 *   --status <status>      planned | in_progress | testing | ready | in_review | released | cancelled
 *                          (a new release gets it; an existing one only moves forward).
 *   --blocker <identifier> A release task the blocked work waits for (repeatable).
 *   --skip <identifier>    A waiting task to leave alone (repeatable).
 *   --apply                Make the changes (default: dry run).
 *
 * The API key is read from PAPERCLIP_API_KEY and never printed; without it the
 * script only works against a local instance in local_trusted mode. Output
 * names tasks by identifier and title (and a blocked task's stated wait).
 */
import { parseArgs } from "node:util";

const RELEASE_STATUSES = ["planned", "in_progress", "testing", "ready", "in_review", "released", "cancelled"];
/** The forward order of a release; `cancelled` is not a step. */
const RELEASE_PROGRESS = ["planned", "in_progress", "testing", "ready", "in_review", "released"];
const PLATFORMS = ["ios", "macos", "android", "web", "backend", "server", "panel", "other"];
const CLOSED = new Set(["done", "cancelled"]);
const SUMMARY_MAX = 140;
/** issue-release-tags takes at most this many ids per request. */
const TAGS_CHUNK = 200;

function fail(message) {
  console.error(`release-from-blocked: ${message}`);
  process.exit(1);
}

function usage() {
  const text = [
    "Usage: PAPERCLIP_API_KEY=<key> node scripts/fork/release-from-blocked.mjs \\",
    "  --api-url <url> --company <prefix> --project <name|id> --platform <platform> \\",
    "  --version <label> --status <release status> --blocker <identifier> [--blocker ...] \\",
    "  [--skip <identifier> ...] [--apply]",
    "",
    "Default is a dry run; --apply makes the changes.",
  ];
  console.log(text.join("\n"));
}

let parsed;
try {
  parsed = parseArgs({
    options: {
      "api-url": { type: "string" },
      company: { type: "string" },
      project: { type: "string" },
      platform: { type: "string" },
      version: { type: "string" },
      status: { type: "string" },
      blocker: { type: "string", multiple: true },
      skip: { type: "string", multiple: true },
      apply: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
} catch (err) {
  usage();
  fail(err instanceof Error ? err.message : String(err));
}
const args = parsed.values;
if (args.help) {
  usage();
  process.exit(0);
}
for (const name of ["api-url", "company", "project", "platform", "version", "status"]) {
  if (!args[name] || !String(args[name]).trim()) fail(`--${name} is required (see --help)`);
}
if (!args.blocker || args.blocker.length === 0) fail("at least one --blocker is required");
if (!PLATFORMS.includes(args.platform)) fail(`--platform must be one of: ${PLATFORMS.join(", ")}`);
if (!RELEASE_STATUSES.includes(args.status)) fail(`--status must be one of: ${RELEASE_STATUSES.join(", ")}`);

const apply = args.apply === true;
const apiBase = String(args["api-url"]).replace(/\/+$/, "").replace(/\/api$/, "") + "/api";
const apiKey = process.env.PAPERCLIP_API_KEY?.trim() || null;
const version = String(args.version).trim();
const refList = (values) => Array.from(new Set((values ?? []).map((value) => value.trim().toUpperCase()).filter(Boolean)));
const blockerRefs = refList(args.blocker);
const skipRefs = new Set(refList(args.skip));

async function call(method, path, body) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (err) {
    throw new Error(`${method} ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    const reason = json?.error ?? text.slice(0, 200) ?? response.statusText;
    const code = json?.code ? ` [${json.code}]` : "";
    const error = new Error(`${method} ${path} → ${response.status}${code}: ${reason}`);
    error.status = response.status;
    throw error;
  }
  return json;
}

function oneLine(value, max = SUMMARY_MAX) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function name(issue) {
  return `${issue.identifier ?? issue.id.slice(0, 8)} "${oneLine(issue.title, 80)}"`;
}

const sameText = (a, b) => String(a ?? "").trim().toLocaleLowerCase("tr") === String(b ?? "").trim().toLocaleLowerCase("tr");
const platformOf = (item) => (typeof item?.metadata?.platform === "string" && item.metadata.platform.trim()) || null;
const isNamed = (issue, refs) =>
  refs.has(String(issue.identifier ?? "").toUpperCase()) || refs.has(String(issue.id ?? "").toUpperCase());

/** Whether `--status` may change an existing release: forward only, never back, never cancel. */
function statusDecision(current, requested) {
  if (current === requested) return { change: false, warning: null };
  if (requested === "cancelled") {
    return { change: false, warning: `the script never cancels an existing release; its status stays ${current}` };
  }
  if (current === "cancelled") return { change: false, warning: "the release is cancelled; its status is left as is" };
  const from = RELEASE_PROGRESS.indexOf(current);
  const to = RELEASE_PROGRESS.indexOf(requested);
  if (from === -1 || to > from) return { change: true, warning: null };
  return { change: false, warning: `status stays ${current}: --status ${requested} would move it back` };
}

/** Owner of an unblock descriptor, in words (its action text is not printed). */
function ownerWords(owner) {
  if (owner === "board") return "the board";
  if (owner && typeof owner === "object" && "agentId" in owner) return "an agent";
  if (owner && typeof owner === "object" && "userId" in owner) return "a person";
  return "someone";
}

/**
 * What a blocked task waits for besides other tasks: a pending question or
 * approval, a stated wait (not a `task` wait, whose blockers count instead) or
 * an unblock owner. Closing such a task would expire its questions and drop
 * its wait, so it is never set done.
 */
function otherWaits(issue, tag) {
  if (issue.status !== "blocked") return [];
  const waits = [];
  const wait = tag?.wait ?? null;
  if (wait?.pendingDecision) waits.push("a pending decision (question or approval)");
  const reason = wait?.reason ?? null;
  if (reason && reason.kind !== "task") {
    const until = reason.untilAt ? ` until ${String(reason.untilAt).slice(0, 10)}` : "";
    waits.push(`${reason.kind} wait "${oneLine(reason.note, 80)}"${until}`);
  }
  if (issue.unblockDescriptor) waits.push(`an unblock owner (${ownerWords(issue.unblockDescriptor.owner)})`);
  return waits;
}

/** The release tags (and waits) of the tasks, by task id. */
async function loadTags(companyId, issueIds) {
  const tags = new Map();
  for (let start = 0; start < issueIds.length; start += TAGS_CHUNK) {
    const chunk = issueIds.slice(start, start + TAGS_CHUNK);
    const response = await call(
      "GET",
      `/companies/${companyId}/issue-release-tags?issueIds=${chunk.map((id) => encodeURIComponent(id)).join(",")}`,
    );
    for (const tag of response?.tags ?? []) tags.set(tag.issueId, tag);
  }
  return tags;
}

async function main() {
  console.log(`release-from-blocked · ${apply ? "APPLY: changes will be made" : "dry run: nothing is changed (add --apply)"}`);
  console.log(`API: ${apiBase} · key: ${apiKey ? "from PAPERCLIP_API_KEY" : "none (local trusted mode only)"}`);

  // Company, product and release.
  const companies = await call("GET", "/companies");
  const company = (Array.isArray(companies) ? companies : companies?.companies ?? []).find((item) =>
    sameText(item.issuePrefix, args.company),
  );
  if (!company) fail(`no company with prefix ${args.company}`);
  const projects = await call("GET", `/companies/${company.id}/projects`);
  const projectMatches = (projects ?? []).filter((item) => item.id === args.project || sameText(item.name, args.project));
  if (projectMatches.length !== 1) {
    fail(projectMatches.length === 0 ? `no project "${args.project}" in ${company.issuePrefix}` : `"${args.project}" matches ${projectMatches.length} projects; use the id`);
  }
  const project = projectMatches[0];
  const roadmap = await call("GET", `/companies/${company.id}/roadmap?kind=release&projectId=${encodeURIComponent(project.id)}`);
  const candidates = (roadmap?.items ?? []).filter((item) => item.kind === "release" && !item.archivedAt && sameText(item.label, version));
  // Same version and same platform; a release without a platform only when nothing better exists.
  const samePlatform = candidates.filter((item) => platformOf(item) === args.platform);
  const noPlatform = candidates.filter((item) => !platformOf(item));
  const otherPlatforms = candidates.filter((item) => platformOf(item) && platformOf(item) !== args.platform);
  if (samePlatform.length > 1) {
    fail(`${samePlatform.length} open ${args.platform} releases have version ${version}; archive the extra ones first`);
  }
  if (samePlatform.length === 0 && noPlatform.length > 1) {
    fail(`${noPlatform.length} open releases without a platform have version ${version}; archive the extra ones or set their platform first`);
  }
  const release = samePlatform[0] ?? noPlatform[0] ?? null;

  const status = release ? statusDecision(release.status, args.status) : { change: false, warning: null };
  const plan = { createRelease: !release, statusChange: status.change ? release.status : null };
  console.log(`Company ${company.issuePrefix} · product ${project.name}`);
  if (!release) {
    console.log(`Release ${project.name} ${version}: will be created (platform ${args.platform}, status ${args.status})`);
    for (const other of otherPlatforms) {
      console.log(`  (${other.title} [${platformOf(other)}] has the same version for another platform and is not used)`);
    }
  } else {
    const where = `${release.title} [${platformOf(release) ?? "no platform"}]`;
    if (plan.statusChange) console.log(`Release ${where}: found, status ${release.status} → ${args.status}`);
    else console.log(`Release ${where}: found, status ${release.status}`);
    if (status.warning) console.log(`  Warning: ${status.warning}`);
  }

  // The release tasks and the tasks they block.
  const blockers = [];
  for (const ref of blockerRefs) {
    try {
      blockers.push(await call("GET", `/issues/${encodeURIComponent(ref)}`));
    } catch (err) {
      fail(`blocker ${ref}: ${err.message}`);
    }
  }
  const blockerIds = new Set(blockers.map((issue) => issue.id));
  const waitingIds = [];
  const skipped = [];
  const seen = new Set();
  for (const blocker of blockers) {
    const blocked = (blocker.blocks ?? []).filter((item) => !blockerIds.has(item.id));
    console.log(`Blocker ${name(blocker)}: ${blocked.length} task(s) wait for it`);
    for (const item of blocked) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (isNamed(item, skipRefs)) skipped.push({ issue: item, why: "--skip" });
      else if (item.status === "cancelled") skipped.push({ issue: item, why: "cancelled" });
      else waitingIds.push(item.id);
    }
  }
  for (const ref of skipRefs) {
    if (!skipped.some((entry) => isNamed(entry.issue, new Set([ref])))) {
      console.log(`  Warning: --skip ${ref} is not among the tasks that wait for the blocker(s)`);
    }
  }

  // A pending question or approval, an unblock owner or a stated wait keeps a task blocked.
  const tags = await loadTags(company.id, waitingIds);
  const steps = [];
  for (const id of waitingIds) {
    const issue = await call("GET", `/issues/${encodeURIComponent(id)}`);
    const links = await call("GET", `/issues/${encodeURIComponent(id)}/roadmap-items`);
    const current = (links ?? []).find((link) => link.kind === "release") ?? null;
    const blockedBy = issue.blockedBy ?? [];
    const remaining = blockedBy.filter((item) => !blockerIds.has(item.id));
    const stillWaitingOn = remaining.filter((item) => !CLOSED.has(item.status));
    const realWaits = otherWaits(issue, tags.get(issue.id));
    const removesBlocker = remaining.length !== blockedBy.length;
    const step = {
      issue,
      link: !release || current?.id !== release.id,
      movesFrom: current && (!release || current.id !== release.id) ? current : null,
      summary: current?.id === release?.id && current?.summary ? null : oneLine(issue.title),
      removesBlocker,
      remainingIds: remaining.map((item) => item.id),
      done: issue.status === "blocked" && stillWaitingOn.length === 0 && realWaits.length === 0,
      stillWaitingOn,
      realWaits,
    };
    if (!step.link && !step.removesBlocker && !step.done) continue;
    steps.push(step);
  }
  const blockerLinks = [];
  for (const blocker of blockers) {
    const links = await call("GET", `/issues/${encodeURIComponent(blocker.id)}/roadmap-items`);
    const current = (links ?? []).find((link) => link.kind === "release") ?? null;
    if (!release || current?.id !== release.id) blockerLinks.push({ issue: blocker, movesFrom: current });
  }

  // A release task that is already in the release: a task still blocked by it
  // must drop that blocker before it joins (the API refuses the link otherwise).
  const blockersInRelease = new Set(
    release ? blockers.filter((blocker) => !blockerLinks.some((entry) => entry.issue.id === blocker.id)).map((blocker) => blocker.id) : [],
  );
  for (const step of steps) {
    step.unblockFirst =
      !step.done &&
      step.issue.status === "blocked" &&
      step.removesBlocker &&
      (step.issue.blockedBy ?? []).some((item) => blockersInRelease.has(item.id));
  }

  // Printed in the order the changes are made.
  for (const step of steps) {
    const parts = [];
    const removing = `remove blocker ${blockers
      .filter((b) => (step.issue.blockedBy ?? []).some((x) => x.id === b.id))
      .map((b) => b.identifier)
      .join(", ")}`;
    if (step.done) parts.push("set done");
    if (step.unblockFirst) parts.push(removing);
    if (step.link) parts.push(step.movesFrom ? `move from ${step.movesFrom.title} to the release` : "link to the release");
    if (step.removesBlocker && !step.unblockFirst) parts.push(removing);
    if (!step.done && step.issue.status === "blocked") {
      const why = [];
      if (step.stillWaitingOn.length > 0) {
        why.push(`still waits for ${step.stillWaitingOn.map((item) => item.identifier ?? item.id.slice(0, 8)).join(", ")}`);
      }
      why.push(...step.realWaits);
      parts.push(`stays blocked: ${why.join("; ")}`);
    }
    console.log(`  ${name(step.issue)} [${step.issue.status}] → ${parts.join(" · ")}`);
  }
  for (const entry of blockerLinks) {
    console.log(`  ${name(entry.issue)} [release task, stays ${entry.issue.status}] → ${entry.movesFrom ? `move from ${entry.movesFrom.title} to` : "link to"} the release`);
  }
  for (const entry of skipped) {
    const why = entry.why === "--skip" ? "named with --skip" : "cancelled";
    console.log(`  ${name(entry.issue)} [${entry.issue.status}] → skipped (${why}): left as is`);
  }
  const totals = {
    releaseCreated: plan.createRelease ? 1 : 0,
    releaseStatus: plan.statusChange ? 1 : 0,
    links: steps.filter((step) => step.link).length + blockerLinks.length,
    blockerRemovals: steps.filter((step) => step.removesBlocker).length,
    done: steps.filter((step) => step.done).length,
  };
  const nothing = Object.values(totals).every((value) => value === 0);
  console.log(
    `${apply ? "To apply" : "Planned"}: ${totals.releaseCreated} release created, ${totals.releaseStatus} status change, ${totals.links} links, ${totals.blockerRemovals} blocker removals, ${totals.done} set done${skipped.length > 0 ? ` · ${skipped.length} skipped` : ""}${nothing ? " (nothing to change)" : ""}`,
  );
  if (!apply) {
    console.log("Label sync: runs with --apply.");
    return;
  }

  // Apply.
  const failures = [];
  let target = release;
  if (!target) {
    target = await call("POST", `/companies/${company.id}/roadmap-items`, {
      kind: "release",
      title: `${project.name} ${version}`,
      projectId: project.id,
      label: version,
      status: args.status,
      metadata: { platform: args.platform },
    });
    console.log(`Created release ${target.title} (${target.status})`);
  } else if (plan.statusChange) {
    target = await call("PATCH", `/roadmap-items/${target.id}`, { status: args.status });
    console.log(`Release ${target.title}: status ${plan.statusChange} → ${target.status}`);
  }
  for (const step of steps) {
    try {
      // Order: done first and the blocker relation last, so a task whose later
      // step fails still waits for the release task and the next run finds it
      // again. A task that stays blocked drops a blocker that is already in the
      // release before it joins.
      let status = step.issue.status;
      const dropBlocker = async () => {
        const updated = await call("PATCH", `/issues/${step.issue.id}`, { blockedByIssueIds: step.remainingIds });
        status = updated?.status ?? status;
      };
      if (step.done) {
        const updated = await call("PATCH", `/issues/${step.issue.id}`, { status: "done" });
        status = updated?.status ?? status;
      }
      if (step.unblockFirst) await dropBlocker();
      if (step.link || step.summary) {
        try {
          await call("PUT", `/issues/${step.issue.id}/roadmap-item`, {
            kind: "release",
            roadmapItemId: target.id,
            ...(step.summary ? { summary: step.summary } : {}),
          });
        } catch (err) {
          // It no longer waits for the release task, so the next run will not find it.
          if (step.unblockFirst) err.message = `${err.message} (its release-task blocker is already removed: link it to the release by hand)`;
          throw err;
        }
      }
      if (step.removesBlocker && !step.unblockFirst) await dropBlocker();
      console.log(`  applied ${name(step.issue)} → ${status}`);
    } catch (err) {
      failures.push(`${name(step.issue)}: ${err.message}`);
      console.log(`  FAILED ${name(step.issue)}: ${err.message}`);
    }
  }
  for (const entry of blockerLinks) {
    try {
      await call("PUT", `/issues/${entry.issue.id}/roadmap-item`, { kind: "release", roadmapItemId: target.id });
      console.log(`  applied ${name(entry.issue)} → linked (stays ${entry.issue.status})`);
    } catch (err) {
      failures.push(`${name(entry.issue)}: ${err.message}`);
      console.log(`  FAILED ${name(entry.issue)}: ${err.message}`);
    }
  }
  const sync = await call("POST", `/companies/${company.id}/release-labels/sync`, {});
  const mine = (sync?.releases ?? []).find((item) => item.roadmapItemId === target.id);
  console.log(
    `Label sync: ${sync?.added ?? 0} added, ${sync?.removed ?? 0} removed${mine ? ` · release label "${mine.label}"` : ""}`,
  );
  for (const item of sync?.releases ?? []) {
    if (item.error) failures.push(`label sync ${item.label}: ${item.error}`);
  }
  if (failures.length > 0) {
    console.log(`${failures.length} change(s) failed:`);
    for (const failure of failures) console.log(`  ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
