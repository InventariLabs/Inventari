import type { TFunction } from "i18next";
import type { InvitationCheck } from "@/lib/api/organizations";

/**
 * The invitation sentence, without a second pair of quotation marks around a
 * name that carries its own: the two closing ones would end up side by side.
 */
export function quotedOnce(sentence: string, name: string): string {
  if (!/[„“”"«»]/.test(name)) return sentence;
  return sentence.replace(`„${name}”`, () => name);
}

/**
 * The invitation code carried by the in-app address a sign-in returns to
 * (`/join?code=…`, or an older `/join/<code>` link), if that is where the
 * reader came from.
 */
export function joinCodeFromPath(path: string | null): string | null {
  if (!path) return null;
  try {
    const url = new URL(path, "http://inventari.local");
    if (url.pathname === "/join") {
      return url.searchParams.get("code");
    }
    if (url.pathname.startsWith("/join/")) {
      const code = url.pathname.slice("/join/".length);
      return code ? decodeURIComponent(code) : null;
    }
  } catch {
    return null;
  }
  return null;
}

function invitationVars(t: TFunction, invitation: InvitationCheck | undefined) {
  const role = invitation?.role;
  // Built-in levels travel by key (`user`, `viewer`); every other screen
  // calls `user` Member, so this one does too and leaves a custom role's
  // name as its author typed it.
  let roleLabel: string | undefined;
  if (role) {
    // i18n-keys: admin | manager | user | viewer
    roleLabel = t(`common:settings.organization.memberRoles.${role}`, {
      defaultValue: role,
    });
  }
  return {
    organization: invitation?.organization_name,
    inviter: invitation?.inviter_name,
    role: roleLabel,
  };
}

/** What an invited visitor is about to create an account to join. */
export function invitationContext(
  t: TFunction,
  invitation: InvitationCheck | undefined,
): string | null {
  if (!invitation?.organization_name) return null;
  const vars = invitationVars(t, invitation);
  const sentence = invitation.inviter_name
    ? t("auth:inviteContext", vars)
    : t("auth:inviteContextNoInviter", vars);
  return quotedOnce(sentence, invitation.organization_name);
}

/** The invitation an existing account is signing in to accept. */
export function signInInvitationContext(
  t: TFunction,
  invitation: InvitationCheck | undefined,
): string | null {
  if (!invitation?.organization_name) return null;
  const vars = invitationVars(t, invitation);
  return quotedOnce(
    t("auth:signInInviteContext", vars),
    invitation.organization_name,
  );
}
