import { withoutComments } from "./lib.mjs";

/**
 * A detail route can be opened with an id that no longer resolves. The screen
 * needs three branches, in order: loading, failed request (`QueryError`,
 * retryable), record not found (`RecordNotFound`, one way back to the list).
 * Without `isNotFoundError` the error branch swallows the 404 and the third is
 * unreachable.
 */
export default {
  name: "detail-not-found",
  says:
    "A detail page that reads a record must tell a failed request from a " +
    "record that is not there: `isNotFoundError` to split them, " +
    "`RecordNotFound` to render the second.",
  advice:
    "  if (isLoading) return <LoadingSpinner />;\n" +
    "  if (isError && !isNotFoundError(error)) return <QueryError onRetry={…} />;\n" +
    '  if (!record) return <RecordNotFound title={…} backTo="/…" backLabel={…} />;\n\n' +
    "Retrying is not offered on the third branch: `shouldRetryQuery` already\n" +
    "stops repeating a 4xx, and a button that repeats a doomed request sends\n" +
    "the reader back to the same wall.",

  run(files) {
    // The question: does the page take an id off the route and read one record
    // with it? The file name alone misses pages.
    const pages = files.filter(
      (file) =>
        /^modules\/[^/]+\/pages\/[^/]*\.tsx$/.test(file.path) &&
        !file.path.includes(".test."),
    );

    const considered = pages.filter((file) => {
      const text = withoutComments(file.text);

      // No error guard: rendering "not found" without reading the error is the
      // defect.
      const readsRecordById =
        /useParams</.test(text) && /\(\s*id\s*(\?\?\s*""|[,)])/.test(text);
      if (readsRecordById) return true;

      // Union with the file name, so nothing already checked drops out; the
      // name is a guess, so it keeps the guard against pages that read no
      // record.
      const namedDetail = /\/pages\/[^/]*Detail[^/]*\.tsx$/.test(file.path);
      return namedDetail && /\bisError\b|\berror\b/.test(text);
    });

    const findings = [];
    for (const file of considered) {
      const text = withoutComments(file.text);
      // `isNotFound` counts as well as `isNotFoundError`: a hook may split the
      // cases and return a flag.
      const splitsTheCases = /\bisNotFound(Error)?\b/.test(text);
      if (splitsTheCases && text.includes("RecordNotFound")) {
        continue;
      }
      findings.push(file.path);
    }

    return { considered: considered.length, findings };
  },
};
