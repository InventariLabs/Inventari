// The role sets live in `@/hooks/partnerRoles`, where any module can read them without
// a cross-module edge; this keeps the partners module's own imports short.
export * from "@/hooks/partnerRoles";
