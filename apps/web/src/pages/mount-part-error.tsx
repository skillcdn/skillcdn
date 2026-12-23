import { createContext, useContext, useEffect } from "react";
import type { ApiError } from "../api/client.js";
import { ErrorCallout } from "../components/error-callout.js";

/** Told by a part of the page of an address that nothing is at the address any more. */
export const MountGoneContext = createContext<(error: ApiError) => void>(() => undefined);

/**
 * What a part of the page of an address, a folder, a search, a file or a skill, says when it was
 * not answered. Where the server says that nothing is at the address, that is said of the whole
 * page: the pack's name and what else it shows are no longer this person's to see.
 */
export function PartError(props: { readonly error: ApiError; readonly onRetry: () => void }) {
  const gone = useContext(MountGoneContext);
  const { error } = props;
  useEffect(() => {
    if (error.code === "mount.repo_not_found") {
      gone(error);
    }
  }, [error, gone]);
  return <ErrorCallout {...props} />;
}
