// @vitest-environment node
import { describe, expect, it } from "vitest";
import writeActionUngated from "./write-action-ungated.mjs";

const page = (text, path = "modules/things/pages/ThingsPage.tsx") => ({
  path,
  text,
});

const WRITES = `const remove = useDeleteThing();
  remove.mutate(thing.id);`;

describe("write-action-ungated", () => {
  it("reports a page that mutates and names no permission", () => {
    const { findings } = writeActionUngated.run([page(WRITES)]);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("leaves a page that asks through its module's own hook", () => {
    // approvals spells the question `useCanConfigureWorkflows()`, because the
    // key it guards is `approvals:configure` rather than a `:write`.
    const { findings } = writeActionUngated.run([
      page(`const canConfigure = useCanConfigureWorkflows();\n  ${WRITES}`),
    ]);

    expect(findings).toEqual([]);
  });

  it("leaves a page handed the answer as a prop", () => {
    const { findings } = writeActionUngated.run([
      page(`export function Page({ canWrite }) {\n  ${WRITES}\n}`),
    ]);

    expect(findings).toEqual([]);
  });

  it("leaves a page a module declares as public, where there is no account", () => {
    const files = [
      page(WRITES, "modules/equipment/pages/AttestationPublicPage.tsx"),
      {
        path: "modules/equipment/public.ts",
        text: `export default {
          page: () => import("./pages/AttestationPublicPage"),
        };`,
      },
    ];

    const { considered, findings } = writeActionUngated.run(files);

    expect(findings).toEqual([]);
    // Not merely unreported — never a candidate, so the class it belongs to
    // is not counted against the drain either.
    expect(considered).toBe(0);
  });

  it("still reports the other pages when a declaration is present", () => {
    const files = [
      page(WRITES),
      {
        path: "modules/other/public.ts",
        text: `page: () => import("./pages/Bare"),`,
      },
    ];

    const { findings } = writeActionUngated.run(files);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  const ROUTE = `{ path: "/things", component: ThingsPage }`;
  const keyed = (keys) =>
    `{ path: "/things", component: ThingsPage, readPermission: ${keys} }`;
  const moduleFile = (declarations, routes = ROUTE) => ({
    path: "modules/things/module.ts",
    text: `const ThingsPage = lazy(() => import("./pages/ThingsPage"));
      const OtherPage = lazy(() => import("./pages/OtherPage"));
      moduleRegistry.register({
        name: "things",
        launcher: { icon: Box },
        ${declarations}
        routes: [${routes}, { path: "/other", component: OtherPage }],
      });`,
  });

  it.each([
    ["its module's write key", `readPermission: ["things:manage"],`, ROUTE],
    [
      "a write key of its own in a module every role may read",
      `readPermission: ["things:read"],`,
      keyed(`["things:write"]`),
    ],
  ])(
    "leaves a page the route tree opens only with %s",
    (_, declarations, route) => {
      const { considered, findings } = writeActionUngated.run([
        page(WRITES),
        moduleFile(declarations, route),
      ]);

      expect(findings).toEqual([]);
      expect(considered).toBe(1);
    },
  );

  const MANAGE = `readPermission: ["things:manage"],`;
  it.each([
    ["the module's read key", `readPermission: ["things:read"],`, ROUTE],
    [
      "either of the module's keys",
      `readPermission: ["things:manage", "things:read"],`,
      ROUTE,
    ],
    ["no key", `readPermission: [],`, ROUTE],
    ["no declaration", "", ROUTE],
    [
      "no declaration, beside a route that names the write key",
      "",
      `{ path: "/x", component: XPage, readPermission: ["things:manage"] }, ${ROUTE}`,
    ],
    ["a key only a comment names", `// ${MANAGE}\n`, ROUTE],
    ["an empty list of its own", MANAGE, keyed("[]")],
    ["a read key of its own", MANAGE, keyed(`["things:read"]`)],
    ["a list this rule cannot read", MANAGE, keyed("KEYS")],
    ["a constant among the keys", MANAGE, keyed(`["things:manage", READ]`)],
    [
      "a second route open to everybody",
      MANAGE,
      `${ROUTE}, { path: "/all", component: ThingsPage, readPermission: [] }`,
    ],
    [
      "a slot as well",
      `${MANAGE} slots: [{ name: "tab", component: slotComponent(ThingsPage) }],`,
      ROUTE,
    ],
    [
      "a settings section as well",
      `${MANAGE} settingsSections: [{ path: "things", component: ThingsPage }],`,
      ROUTE,
    ],
  ])("still reports a page opened by %s", (_, declarations, routes) => {
    const { findings } = writeActionUngated.run([
      page(WRITES),
      moduleFile(declarations, routes),
    ]);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("follows a write the page makes through its module's hook", () => {
    const files = [
      page(`import { useQuickAdd } from "@/modules/things/hooks/useQuickAdd";
        const { submit } = useQuickAdd({});`),
      {
        path: "modules/things/hooks/useQuickAdd.ts",
        text: `import { useAppMutation } from "@/lib/api/mutationFactory";
          export function useQuickAdd(opts) {
            const save = useAppMutation(createThing);
            return { submit: () => save.mutateAsync(opts) };
          }`,
      },
    ];

    const { considered, findings } = writeActionUngated.run(files);

    expect(considered).toBe(1);
    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("does not call a page a writer for merely listing through a read hook", () => {
    // Reads and writes live side by side in one hooks file; taking the file
    // whole would make every list page that reads it a writer.
    const files = [
      page(`import { useThings } from "@/modules/things/hooks/useThings";
        const { data } = useThings();`),
      {
        path: "modules/things/hooks/useThings.ts",
        text: `export function useThings() {
            return useQuery(thingsQuery);
          }

          export function useCreateThing() {
            return useAppMutation(createThing);
          }`,
      },
    ];

    const { considered, findings } = writeActionUngated.run(files);

    expect(considered).toBe(0);
    expect(findings).toEqual([]);
  });

  it("ignores a mutation that only appears in a comment", () => {
    const { findings } = writeActionUngated.run([
      page(`// the old version called remove.mutate(thing.id) here`),
    ]);

    expect(findings).toEqual([]);
  });

  it("reports a page whose imported component mutates and asks nothing", () => {
    const files = [
      page(`import { ThingEditor } from "@/modules/things/components/ThingEditor";
        return <ThingEditor thing={thing} />;`),
      {
        path: "modules/things/components/ThingEditor.tsx",
        text: `export function ThingEditor({ thing }) {
          const save = useSaveThing();
          return <button onClick={() => save.mutate(thing)}>Save</button>;
        }`,
      },
    ];

    const { considered, findings } = writeActionUngated.run(files);

    expect(considered).toBe(1);
    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("sees through a component that opens the mutating modal", () => {
    // The product-card shape: the page calls no mutation — it renders a component
    // that opens a modal, and the modal writes.
    const files = [
      page(`import { ThingPanel } from "@/modules/things/components/ThingPanel";
        return <ThingPanel item={item} />;`),
      {
        path: "modules/things/components/ThingPanel.tsx",
        text: `import { ThingModal } from "@/modules/things/components/ThingModal";
          export function ThingPanel({ item }) {
            return item.open ? <ThingModal item={item} /> : null;
          }`,
      },
      {
        path: "modules/things/components/ThingModal.tsx",
        text: `export function ThingModal({ item }) {
          const save = useSaveThing();
          return <button onClick={() => save.mutate(item)}>Save</button>;
        }`,
      },
    ];

    const { findings } = writeActionUngated.run(files);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("leaves a page whose component asks for itself", () => {
    const files = [
      page(`import { ThingEditor } from "@/modules/things/components/ThingEditor";
        return <ThingEditor thing={thing} />;`),
      {
        path: "modules/things/components/ThingEditor.tsx",
        text: `import { useCanWrite } from "@/hooks/useCanWrite";
          export function ThingEditor({ thing }) {
            const canWrite = useCanWrite("things");
            const save = useSaveThing();
            return canWrite ? (
              <button onClick={() => save.mutate(thing)}>Save</button>
            ) : null;
          }`,
      },
    ];

    const { findings } = writeActionUngated.run(files);

    expect(findings).toEqual([]);
  });

  it("reports a page that opens a floor flow through its fragment", () => {
    // The To do screen's shape: the only write is the hash the detail page
    // turns into a picking or receiving sheet, and the first request there
    // is a POST.
    const { findings } = writeActionUngated.run([
      page(`const navigate = useNavigate();
        navigate(\`/warehouse\${doc.id}#pick\`);`),
    ]);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("reads a fragment built from a template, as the To do screen builds it", () => {
    const { findings } = writeActionUngated.run([
      page(`function target(doc) {
          return \`/warehouse\${doc.id}#\${doc.type === "IN" ? "receive" : "pick"}\`;
        }
        const navigate = useNavigate();
        navigate(target(doc));`),
    ]);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("leaves a fragment navigation gated by the write hook", () => {
    const { findings } = writeActionUngated.run([
      page(`const canWrite = useCanWrite("warehouse");
        const navigate = useNavigate();
        canWrite && navigate(\`/warehouse\${doc.id}#pick\`);`),
    ]);

    expect(findings).toEqual([]);
  });

  it("does not accept a read-only notice as the gate for a fragment navigation", () => {
    // The notice says the screen is read-only while the control it explains
    // is still offered — the defect that made this shape worth reading.
    const { findings } = writeActionUngated.run([
      page(`<ReadOnlyNotice module="warehouse" />
        <Button onClick={() => navigate(\`/warehouse\${doc.id}#pick\`)}>
          Pick
        </Button>`),
    ]);

    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("does not accept a read-only notice as the gate in a child that opens a fragment", () => {
    // The same shape one hop down: the page renders a component whose
    // control navigates to the fragment, and the notice beside it is a caption.
    const { considered, findings } = writeActionUngated.run([
      page(`import { PickButton } from "@/modules/things/components/PickButton";
        export default function ThingsPage() { return <PickButton doc={doc} />; }`),
      {
        path: "modules/things/components/PickButton.tsx",
        text: `export function PickButton({ doc }) {
          return (
            <>
              <ReadOnlyNotice module="warehouse" />
              <Button onClick={() => navigate(\`/warehouse\${doc.id}#pick\`)}>
                Pick
              </Button>
            </>
          );
        }`,
      },
    ]);

    expect(considered).toBe(1);
    expect(findings).toEqual(["modules/things/pages/ThingsPage.tsx"]);
  });

  it("leaves a child that opens a fragment behind the write hook", () => {
    const { findings } = writeActionUngated.run([
      page(`import { PickButton } from "@/modules/things/components/PickButton";
        export default function ThingsPage() { return <PickButton doc={doc} />; }`),
      {
        path: "modules/things/components/PickButton.tsx",
        text: `export function PickButton({ doc }) {
          const canWrite = useCanWrite("warehouse");
          return canWrite ? (
            <Button onClick={() => navigate(\`/warehouse\${doc.id}#pick\`)}>
              Pick
            </Button>
          ) : null;
        }`,
      },
    ]);

    expect(findings).toEqual([]);
  });

  it("does not call an anchor to a settings section a write", () => {
    const { considered, findings } = writeActionUngated.run([
      page(
        `<Button onClick={() => navigate("/settings#module-data")}>Open</Button>`,
      ),
    ]);

    expect(considered).toBe(0);
    expect(findings).toEqual([]);
  });

  it("ignores an imported writer that never becomes a tag", () => {
    const files = [
      page(
        `import { createThing } from "@/modules/things/components/createThing";`,
      ),
      {
        path: "modules/things/components/createThing.tsx",
        text: `export function createThing(api) { return api.mutate({}); }`,
      },
    ];

    const { considered, findings } = writeActionUngated.run(files);

    expect(considered).toBe(0);
    expect(findings).toEqual([]);
  });

  describe("a page's own helper under pages/", () => {
    const helper = (text, path = "modules/things/pages/tabs/ThingTab.tsx") => ({
      path,
      text,
    });
    const WRITER = {
      path: "modules/things/components/ThingEditor.tsx",
      text: `import { useSaveThing } from "@/modules/things/hooks/useThings";
        export function ThingEditor() {
          const save = useSaveThing();
          return <Button onClick={() => save.mutate({})}>Save</Button>;
        }`,
    };
    const HOOK = {
      path: "modules/things/hooks/useThings.ts",
      text: `export function useSaveThing() {
          return useAppMutation(save);
        }`,
    };

    it("reports a writer mounted below a question about another right", () => {
      // The cost tab's shape: the helper asks maker:write for the reference
      // price and mounts the fixed-cost editor, which asks nothing and whose
      // endpoints want maker:manage.
      const { findings } = writeActionUngated.run([
        helper(`import { useCanWrite } from "@/hooks/useCanWrite";
          import { ThingEditor } from "@/modules/things/components/ThingEditor";
          export function ThingTab() {
            const canWrite = useCanWrite("things");
            return <ThingEditor />;
          }`),
        WRITER,
        HOOK,
      ]);

      expect(findings).toEqual(["modules/things/pages/tabs/ThingTab.tsx"]);
    });

    it("leaves the mount alone when the helper hands the answer down", () => {
      const { findings } = writeActionUngated.run([
        helper(`import { useCanWrite } from "@/hooks/useCanWrite";
          import { ThingEditor } from "@/modules/things/components/ThingEditor";
          export function ThingTab() {
            const canWrite = useCanWrite("things");
            return <ThingEditor canWrite={canWrite} />;
          }`),
        WRITER,
        HOOK,
      ]);

      expect(findings).toEqual([]);
    });

    it("leaves a writer that asks for itself", () => {
      const { findings } = writeActionUngated.run([
        helper(`import { ThingEditor } from "@/modules/things/components/ThingEditor";
          export function ThingTab() {
            return <ThingEditor />;
          }`),
        {
          path: "modules/things/components/ThingEditor.tsx",
          text: `import { useCanManage } from "@/hooks/useCanWrite";
            import { useSaveThing } from "@/modules/things/hooks/useThings";
            export function ThingEditor() {
              const canManage = useCanManage("things");
              const save = useSaveThing();
              return canManage ? (
                <Button onClick={() => save.mutate({})}>Save</Button>
              ) : null;
            }`,
        },
        HOOK,
      ]);

      expect(findings).toEqual([]);
    });

    it("leaves a writer whose open state the helper owns", () => {
      const { findings } = writeActionUngated.run([
        helper(`import { ThingEditor } from "@/modules/things/components/ThingEditor";
          export function ThingTab() {
            return <ThingEditor open={open} onClose={close} />;
          }`),
        WRITER,
        HOOK,
      ]);

      expect(findings).toEqual([]);
    });

    it("reports the helper itself when it writes and asks nothing", () => {
      const { findings } = writeActionUngated.run([
        helper(`import { useSaveThing } from "@/modules/things/hooks/useThings";
          export function ThingTab() {
            const save = useSaveThing();
            return <Button onClick={() => save.mutate({})}>Save</Button>;
          }`),
        HOOK,
      ]);

      expect(findings).toEqual(["modules/things/pages/tabs/ThingTab.tsx"]);
    });
  });

  describe("a component that threads the gate and guards nothing", () => {
    const component = (text, path = "modules/things/components/Row.tsx") => ({
      path,
      text,
    });
    const ROW = `export function Row({ canWrite, onEdit }) {
      return (
        <div>
          CONTROLS
        </div>
      );
    }`;
    const row = (controls) => component(ROW.replace("CONTROLS", controls));

    it("reports a click handed down by the page when the gate is only passed on", () => {
      const { findings } = writeActionUngated.run([
        row(
          `<Child canWrite={canWrite} /><Button onClick={onEdit}>Edit</Button>`,
        ),
      ]);

      expect(findings).toEqual(["modules/things/components/Row.tsx"]);
    });

    it("reports one ungated button among gated ones", () => {
      const { findings } = writeActionUngated.run([
        row(`{canWrite && (
            <Button onClick={onEdit}>Edit</Button>
          )}
          <Button onClick={onDuplicate}>Duplicate</Button>`),
      ]);

      expect(findings).toEqual(["modules/things/components/Row.tsx"]);
    });

    it("leaves a button the gate encloses, or one that disables itself on it", () => {
      const { findings } = writeActionUngated.run([
        row(`{canWrite && <Button onClick={onEdit}>Edit</Button>}
          <Button disabled={!canWrite} onClick={onDuplicate}>Copy</Button>`),
      ]);

      expect(findings).toEqual([]);
    });

    it("leaves a file that returns early for an account that may not write", () => {
      const { findings } = writeActionUngated.run([
        component(`export function Row({ canWrite, onEdit }) {
          if (!canWrite) return null;
          return <Button onClick={onEdit}>Edit</Button>;
        }`),
      ]);

      expect(findings).toEqual([]);
    });

    it("ignores a click that dismisses rather than writes", () => {
      const { findings } = writeActionUngated.run([
        row(`<Button onClick={onClose}>Close</Button>`),
      ]);

      expect(findings).toEqual([]);
    });

    it("reports a run header that threads canWrite and gates only the cancel", () => {
      // The production run's shape on the frozen QA pass: canWrite is in the
      // props and wraps Cancel, while Edit, Start, Complete and Duplicate sit
      // in the draft branch ungated — a viewer saw all four and met the
      // refusal after doing the work.
      const { findings } = writeActionUngated.run([
        component(
          `export function RunActions({ canWrite, isDraft, onEdit, onComplete, onDuplicate }) {
          return (
            <div>
              {isDraft && <Button onClick={onEdit}>Edit</Button>}
              {isDraft && <Button onClick={onComplete}>Complete</Button>}
              {canWrite && <Button onClick={onDuplicate}>Duplicate</Button>}
            </div>
          );
        }`,
          "modules/things/components/RunActions.tsx",
        ),
      ]);

      expect(findings).toEqual(["modules/things/components/RunActions.tsx"]);
    });

    it("reports an …Action component that writes and does not ask for itself", () => {
      const files = [
        component(`import { StartThingAction } from "@/modules/things/components/StartThingAction";
            export function Row({ canWrite }) {
              return <div><StartThingAction /></div>;
            }`),
        component(
          `export function StartThingAction() { const go = useAppMutation(x); return null; }`,
          "modules/things/components/StartThingAction.tsx",
        ),
      ];

      const { findings } = writeActionUngated.run(files);

      expect(findings).toContain("modules/things/components/Row.tsx");
    });
  });
});
