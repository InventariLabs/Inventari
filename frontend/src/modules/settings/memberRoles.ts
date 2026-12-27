/**
 * What an administrator may set a member to, or invite someone as; mirrors the
 * backend's `_VALID_MEMBER_ROLES`.
 */
export const MEMBER_ROLES = ["admin", "manager", "user", "viewer"] as const;

export type MemberRoleName = (typeof MEMBER_ROLES)[number];
