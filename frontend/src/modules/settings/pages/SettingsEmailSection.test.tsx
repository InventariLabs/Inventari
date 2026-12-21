import { describe, expect, it, vi } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { renderRouted } from "@/test/utils";
import SettingsEmailSection from "./SettingsEmailSection";

vi.mock("@/modules/settings/components/SettingsEmailTab", () => ({
  default: () => null,
}));

describe("the email settings page", () => {
  it("says what the server is for under its title", () => {
    const setHeader = vi.fn<(data: PageHeaderData) => void>();
    renderRouted(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <SettingsEmailSection />
      </PageHeaderContext.Provider>,
    );

    expect(setHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        subtitle:
          "The server that invitations and notifications are sent through.",
      }),
    );
  });
});
