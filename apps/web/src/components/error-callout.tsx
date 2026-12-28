import type { ApiError } from "../api/client.js";
import { useI18n } from "../i18n/index.js";
import type { Messages } from "../i18n/messages/en.js";
import { Button, Callout } from "./ui.js";

type KnownErrorCode = keyof Messages["errors"]["codes"];

/**
 * What to tell a person about a failed request, in their language. A name that is nothing is
 * said to be a pack where the address is one of the deployment's own directory (`about`).
 */
export function describeError(
  t: Messages,
  error: ApiError,
  about?: "pack",
): { readonly title: string; readonly body: string } {
  if (about === "pack" && error.code === "mount.repo_not_found") {
    return t.errors.packNotFound;
  }
  if (error.code in t.errors.codes) {
    return t.errors.codes[error.code as KnownErrorCode];
  }
  return {
    title: t.errors.title,
    body:
      error.code === "network"
        ? t.errors.network
        : isForeignAnswer(error)
          ? t.errors.unexpected
          : t.errors.generic,
  };
}

/**
 * Whether what answered was not the API: something in front of the server answered in its
 * place, a page that asks a browser to prove itself say, or the page is older than the server
 * and reads its answers no more. Asking again is answered the same way; loading the page anew
 * is what gets past either.
 */
export function isForeignAnswer(error: ApiError): boolean {
  return error.code === "invalid_response";
}

export function ErrorCallout(props: {
  readonly error: ApiError;
  readonly onRetry?: () => void;
  /** What the request was about, where a name that is nothing is said in other words. */
  readonly about?: "pack";
}) {
  const { t } = useI18n();
  const { title, body } = describeError(t, props.error, props.about);
  // A server that is not there, or is struggling, may be back in a moment, and one that was
  // asked too much in a short time takes the request again in a while. A missing thing is not.
  const retryable =
    props.error.status === 0 || props.error.status >= 500 || props.error.status === 429;
  // A thing that is not there is, most often, a slip in the address: said plainly, not in red.
  const tone = props.error.status === 404 ? "info" : "danger";
  return (
    <Callout
      tone={tone}
      title={title}
      action={
        isForeignAnswer(props.error) ? (
          <Button size="sm" onClick={() => window.location.reload()}>
            {t.common.refresh}
          </Button>
        ) : retryable && props.onRetry !== undefined ? (
          <Button size="sm" onClick={props.onRetry}>
            {t.common.retry}
          </Button>
        ) : undefined
      }
    >
      {body}
    </Callout>
  );
}
