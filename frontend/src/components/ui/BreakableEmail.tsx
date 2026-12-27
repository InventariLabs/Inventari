import { Fragment } from "react";

/** The characters an e-mail address may wrap after. */
const EMAIL_SEPARATOR = /([@._+-])/;
const IS_SEPARATOR = /^[@._+-]$/;

/**
 * An e-mail address that wraps after its separators, so a phone never cuts a word
 * where someone copying could stop short.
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
