import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  documentTitle,
  documentTypeWord,
  isTemporaryNumber,
} from "@/modules/warehouse/lib/documentTitle";
import type { RefusalDocument } from "@/modules/warehouse/lib/refusalDocuments";

interface Props {
  documents: RefusalDocument[];
  onOpen: (path: string) => void;
}

/**
 * Links to the documents a refusal names as standing in the way.
 *
 * Plain anchors, as a toast is drawn outside the router; `onOpen` moves within
 * the app.
 */
export default function RefusalDocuments({ documents, onOpen }: Props) {
  const { t } = useTranslation("warehouse");
  const open = (event: MouseEvent, path: string) => {
    // A modified click opens a new tab, which the browser does itself.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpen(path);
  };

  return (
    <ul className="space-y-1">
      {documents.map((document) => {
        const path = `/warehouse/documents/${document.id}`;
        return (
          <li key={document.id}>
            <a
              href={path}
              onClick={(event) => open(event, path)}
              className="inline-flex min-h-touch items-center font-semibold text-on-primary underline underline-offset-4 [overflow-wrap:anywhere] md:min-h-6"
            >
              {/* A draft's title already says what it is. */}
              {isTemporaryNumber(document.number)
                ? documentTitle(t, document)
                : `${documentTypeWord(t, document)} ${document.number}`}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
