import { lazy } from "react";
import { LayoutDashboard, Settings, CheckCheck, Workflow } from "lucide-react";

import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";

import { ApprovalStatusSlot } from "./slots/ApprovalStatusSlot";
import { ApprovalRequestBadgeSlot } from "./slots/ApprovalRequestBadgeSlot";
import { ApprovalDecisionPanelSlot } from "./slots/ApprovalDecisionPanelSlot";
import { ApprovalParkedRequestsSlot } from "./slots/ApprovalParkedRequestsSlot";
import { DocumentApprovalSetupNoticeSlot } from "./slots/DocumentApprovalSetupNoticeSlot";
import { useApprovalActionItems } from "./hooks/useApprovalActionItems";

const ApprovalsDashboard = lazy(() => import("./pages/ApprovalsDashboard"));
const WorkflowSettingsPage = lazy(() => import("./pages/WorkflowSettingsPage"));
const ApprovalsSettingsPage = lazy(
  () => import("./pages/ApprovalsSettingsPage"),
);
const ApprovalsModuleSettingsPage = lazy(
  () => import("./pages/ApprovalsModuleSettingsPage"),
);

moduleRegistry.register({
  name: "approvals",
  launcher: {
    displayName: "approvals:launcher.title",
    mobileDisplayName: "approvals:launcher.titleShort",
    description: "approvals:launcher.description",
    icon: CheckCheck,
    category: "business",
    color: "bg-violet-500",
    order: 25,
  },
  // The sidebar builds from this list; without it the self-approve setting is
  // reachable only by URL.
  settingsSections: [
    {
      title: "approvals:navigation.settings",
      path: "modules/approvals",
      icon: Settings,
      component: ApprovalsModuleSettingsPage,
    },
  ],
  moduleNav: {
    basePath: "/approvals",
    items: [
      {
        path: "/approvals",
        icon: LayoutDashboard,
        labelKey: "approvals:navigation.dashboard",
        order: 10,
      },
      {
        path: "/approvals/workflows",
        icon: Workflow,
        labelKey: "approvals:navigation.workflows",
        order: 20,
      },
      {
        path: "/approvals/settings",
        icon: Settings,
        labelKey: "approvals:navigation.moduleSettings",
        titleKey: "approvals:settings.title",
        // Module settings are read and written by an admin-only endpoint.
        roles: ["admin"],
        // Settings sit last in the module bar (UI_GUIDELINES §2.14a).
        order: 90,
      },
    ],
  },
  // A member without `approvals:read` still finds their own requests here.
  readPermission: [],
  routes: [
    { path: "/approvals", component: ApprovalsDashboard },
    { path: "/approvals/workflows", component: WorkflowSettingsPage },
    {
      path: "/approvals/settings",
      component: ApprovalsSettingsPage,
      readPermission: ["admin:access"],
    },
  ],
  slots: [
    {
      slot: "approval_status_badge",
      component: slotComponent(ApprovalStatusSlot),
      priority: 50,
    },
    {
      slot: "approval_request_badge",
      component: slotComponent(ApprovalRequestBadgeSlot),
      priority: 50,
    },
    {
      slot: "approval_decision_panel",
      component: slotComponent(ApprovalDecisionPanelSlot),
      priority: 50,
    },
    {
      slot: "approval_parked_requests",
      component: slotComponent(ApprovalParkedRequestsSlot),
      priority: 50,
    },
    {
      slot: "document_approval_setup_notice",
      component: slotComponent(DocumentApprovalSetupNoticeSlot),
      priority: 50,
    },
  ],
  useActionItems: useApprovalActionItems,
  // Permissions are declared only in the backend manifest.json.
});
