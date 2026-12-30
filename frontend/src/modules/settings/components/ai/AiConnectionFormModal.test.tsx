import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { QueryWrapper } from "@/test/queryWrapper";
import type { AiConnection } from "@/types/ai";
import { AiConnectionFormModal } from "./AiConnectionFormModal";

const connection: AiConnection = {
  id: "conn-1",
  name: "Vision pool",
  provider: "openrouter",
  api_key: "**********",
  api_base_url: "",
  model_name: "first-model",
  temperature: null,
  max_tokens: null,
  top_p: null,
  capabilities: ["vision"],
  capability_checks: {},
  created_at: "",
  updated_at: "",
};

const modal = (editing: AiConnection | null, open = true) => (
  <QueryWrapper>
    <AiConnectionFormModal
      open={open}
      editing={editing}
      connections={[connection]}
      onClose={vi.fn()}
    />
  </QueryWrapper>
);

describe("AiConnectionFormModal — the connection refetched under the form", () => {
  it("keeps the typed name and takes the new model", async () => {
    const { rerender } = render(modal(connection));
    await userEvent.type(screen.getByDisplayValue("Vision pool"), " 2");

    rerender(modal({ ...connection, model_name: "second-model" }));

    expect(screen.getByDisplayValue("Vision pool 2")).toBeInTheDocument();
    expect(screen.getByDisplayValue("second-model")).toBeInTheDocument();
  });

  it("starts from another connection, and empty for a new one", async () => {
    const { rerender } = render(modal(connection));
    const name = screen.getByDisplayValue("Vision pool");
    await userEvent.type(name, " 2");

    rerender(modal({ ...connection, id: "conn-2", name: "Text pool" }));
    expect(name).toHaveValue("Text pool");

    rerender(modal(null));
    expect(name).toHaveValue("");
  });
});
