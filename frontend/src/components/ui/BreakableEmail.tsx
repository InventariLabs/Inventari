import { Fragment } from "react";

/** The characters an e-mail address may wrap after. */
const EMAIL_SEPARATOR = /([@._+-])/;
const IS_SEPARATOR = /^[@._+-]$/;

/**
 * An e-mail address with a line-break opportunity after each separator.
 *
 * On a phone the address has to fit the column, but breaking it anywhere cuts
 * a word in half where a reader copying it could stop at the wrong character.
 * The separators are the address's natural break points, so the words stay
 * whole while the line wraps.
 */
export function BreakableEmail({ email }: { email: string }) {
  const parts = email.split(EMAIL_SEPARATOR);
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {part}
          {IS_SEPARATOR.test(part) && <wbr />}
        </Fragment>
      ))}
    </>
  );
}
