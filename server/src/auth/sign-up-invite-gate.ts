import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { invites } from "@paperclipai/db";
import { SIGN_UP_INVITE_TOKEN_HEADER } from "@paperclipai/shared";

/** Error code the UI can tell apart from Better Auth's own sign-up errors. */
export const SIGN_UP_INVITE_REQUIRED_CODE = "SIGN_UP_INVITE_REQUIRED";

const MAX_INVITE_TOKEN_LENGTH = 512;

/**
 * True for any request Better Auth could route to an account-creating
 * endpoint. The path is decoded and lower-cased first, so an encoded or
 * differently cased spelling is gated too rather than slipping past the match.
 */
export function isSignUpRequestPath(path: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // An undecodable path is not something to wave through.
    return true;
  }
  return decoded.toLowerCase().includes("/sign-up");
}

/**
 * Whether the token names an invite a person can still accept: it exists, is
 * not revoked, not already accepted, not expired, and is not for agents only.
 * Stored hashes are sha256 of the raw token, the same as `routes/access.ts`.
 */
export async function isActiveHumanInviteToken(
  db: Db,
  token: string,
  now: Date = new Date(),
): Promise<boolean> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > MAX_INVITE_TOKEN_LENGTH) return false;
  const tokenHash = createHash("sha256").update(trimmed).digest("hex");
  const invite = await db
    .select({
      revokedAt: invites.revokedAt,
      acceptedAt: invites.acceptedAt,
      expiresAt: invites.expiresAt,
      allowedJoinTypes: invites.allowedJoinTypes,
    })
    .from(invites)
    .where(eq(invites.tokenHash, tokenHash))
    .then((rows) => rows[0] ?? null);
  if (!invite) return false;
  if (invite.revokedAt || invite.acceptedAt) return false;
  if (invite.expiresAt.getTime() <= now.getTime()) return false;
  return invite.allowedJoinTypes !== "agent";
}

/**
 * Mounted in front of the Better Auth handler when sign-up is `invite_only`.
 * Every other auth request (sign-in, session, sign-out, password reset) passes
 * through untouched. The invite is only checked here; accepting it stays a
 * separate, signed-in step, so one invite admits whoever holds its link until
 * it is accepted, revoked or expired.
 */
export function inviteOnlySignUpGate(db: Db): RequestHandler {
  return (req, res, next) => {
    if (!isSignUpRequestPath(req.path)) {
      next();
      return;
    }
    const header = req.headers[SIGN_UP_INVITE_TOKEN_HEADER];
    const token = typeof header === "string" ? header : "";
    void isActiveHumanInviteToken(db, token)
      .then((allowed) => {
        if (allowed) {
          next();
          return;
        }
        res.status(403).json({
          code: SIGN_UP_INVITE_REQUIRED_CODE,
          message: "New accounts on this instance need an invitation link. Ask a company owner to invite you.",
        });
      })
      .catch(next);
  };
}
