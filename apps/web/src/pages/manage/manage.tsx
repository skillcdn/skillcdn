import { formatAddress, type RestUser } from "@skillcdn/core";
import { type ComponentType, useCallback, useEffect, useMemo, useState } from "react";
import type { ApiError } from "../../api/client.js";
import { useSession } from "../../auth/session.js";
import { Container } from "../../components/ui.js";
import { useI18n } from "../../i18n/index.js";
import { Link, navigate, useLocation } from "../../navigation.js";
import {
  MANAGE_SECTIONS,
  type ManageSection,
  type ManageView,
  manageHref,
  PATHS,
} from "../../router.js";
import { applyHead, buildHead } from "../../seo/head.js";
import account from "../account.module.css";
import { NotFoundPage } from "../simple.js";
import styles from "./manage.module.css";
import { PackPage, Packs } from "./packs.js";
import { People } from "./people.js";
import { AuditRecord } from "./record.js";
import { isNotYours, ManageContext, SECTION_HEADING, useManageWords } from "./shared.js";
import { Tokens } from "./tokens.js";

// The pages of an installation's administrators (ADR-0175), in the frame of the account pages:
// a menu of four sections down the side and one section beside it. They ask `/api/v1/manage`
// and nothing else; the server decides what each request may do, and an answer that says the
// area is not this person's turns it into the page of a path that is nothing.

export interface ManagePageProps {
  readonly origin: string;
  readonly view: ManageView;
  /** The administrator signed in, as the gate in front found them. */
  readonly user: RestUser;
}

const SECTIONS: Record<ManageSection, ComponentType> = {
  people: People,
  tokens: Tokens,
  packs: Packs,
  record: AuditRecord,
};

export function ManagePage(props: ManagePageProps) {
  const { language } = useI18n();
  const w = useManageWords();
  const { refresh } = useSession();
  const location = useLocation();
  const { view, origin, user } = props;
  const [refused, setRefused] = useState(false);

  const refuse = useCallback((error: ApiError) => {
    if (!isNotYours(error)) {
      return false;
    }
    setRefused(true);
    return true;
  }, []);
  // Whoever was signed in no longer is, or no longer administers: the header is told as well.
  useEffect(() => {
    if (refused) {
      refresh();
    }
  }, [refused, refresh]);

  // `/manage` alone leads to the first section, without a step in the history.
  useEffect(() => {
    if (location.pathname === PATHS.manage) {
      navigate(`${manageHref("people")}${location.search}`, { replace: true });
    }
  }, [location.pathname, location.search]);

  useEffect(() => {
    const nothing = buildHead({ name: "not-found" }, language, origin);
    applyHead(refused ? nothing : { ...nothing, title: w.metaTitle, description: "" });
  }, [refused, language, origin, w]);

  const context = useMemo(() => ({ user, origin, refuse }), [user, origin, refuse]);

  if (refused) {
    return <NotFoundPage />;
  }
  const pack = "pack" in view ? view.pack : undefined;
  const Section = SECTIONS[view.section];
  return (
    <Container className={account.page}>
      <h1 className={account.title}>{w.title}</h1>
      <div className={account.layout}>
        <nav className={account.nav} aria-label={w.navigation}>
          <ul>
            {MANAGE_SECTIONS.map((name) => (
              <li key={name}>
                <Link
                  href={manageHref(name)}
                  aria-current={name === view.section ? "page" : undefined}
                >
                  {w.sections[name]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <section className={account.panel} aria-labelledby={SECTION_HEADING}>
          {pack !== undefined && (
            <Link className={styles.back} href={manageHref("packs")}>
              {w.packs.pack.back}
            </Link>
          )}
          <h2 id={SECTION_HEADING} className={account.heading} tabIndex={-1}>
            {pack === undefined ? w.sections[view.section] : formatAddress(pack).slice(1)}
          </h2>
          <ManageContext.Provider value={context}>
            {pack === undefined ? (
              <Section key={view.section} />
            ) : (
              <PackPage key={formatAddress(pack)} pack={pack} />
            )}
          </ManageContext.Provider>
        </section>
      </div>
    </Container>
  );
}
