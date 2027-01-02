import { screen, within } from "@testing-library/react";

/** Says yes to the question a receiving card asks when goods are missing. */
export async function confirmMissing(user: {
  click: (element: Element) => Promise<void>;
}): Promise<void> {
  const question = await screen.findByRole("alertdialog");
  await user.click(
    within(question).getByRole("button", {
      name: /^(Confirm|Finish receiving)$/,
    }),
  );
}
