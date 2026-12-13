import type { RestUser } from "@skillcdn/core";
import { lazy, Suspense, useEffect } from "react";
import { useSession } from "../auth/session.js";
import { Container, Skeleton } from "../components/ui.js";
import { useI18n } from "../i18n/index.js";
import type { ManageView } from "../router.js";
import { applyHead, buildHead } from "../seo/head.js";
import { NotFoundPage } from "./simple.js";
import styles from "./simple.module.css";

// The way into the pages of an installation's administrators (ADR-0175). To anyone else they
// are the page of a path that is nothing: the same frame, the same words, the same head, and
// nothing of the area loaded. What the area is, its code and its words, is a part of the bundle
// of its own, which the browser asks for only once the session is an administrator's.

const ManagePage = lazy(() =>
  import("./manage/manage.js").then((module) => ({ default: module.ManagePage })),
);

/** Whether whoever is signed in administers the installation: an account of it, an administrator. */
export const administers = (user: RestUser): boolean =>
  user.host === "local" && user.role === "admin";

export interface ManageGateProps {
  readonly origin: string;
  readonly view: ManageView;
}

export function ManageGate(props: ManageGateProps) {
  const { t, language } = useI18n();
  const { session } = useSession();
  const allowed = session.status === "user" && administers(session.user);

  // The head of a page that is nothing, for as long as the area is not shown: the area writes
  // its own once it is.
  useEffect(() => {
    if (!allowed) {
      applyHead(buildHead({ name: "not-found" }, language, props.origin));
    }
  }, [allowed, language, props.origin]);

  // The server renders this, and the browser until it has asked who is signed in: a page that
  // says nothing yet, which becomes the area or the page of nothing.
  const waiting = (
    <Container className={styles.page}>
      <Skeleton lines={4} label={t.common.loading} />
    </Container>
  );
  if (session.status === "unknown") {
    return waiting;
  }
  if (session.status !== "user" || !administers(session.user)) {
    return <NotFoundPage />;
  }
  return (
    <Suspense fallback={waiting}>
      <ManagePage
        key={session.user.login}
        origin={props.origin}
        view={props.view}
        user={session.user}
      />
    </Suspense>
  );
}
