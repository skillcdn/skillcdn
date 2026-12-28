import type { RestShowcaseOrganization } from "@skillcdn/core";
import { useI18n } from "../i18n/index.js";
import styles from "./organizations-strip.module.css";
import { ExternalIcon } from "./ui.js";
import { WaitlistLink } from "./waitlist-link.js";

/**
 * The organizations working with the deployment (ADR-0028), their marks in a strip under the
 * first screen, with the way to the builders' waitlist beside the label; both leave the site,
 * in a tab of their own. On a phone the strip rolls, the marks
 * twice over so that the roll never shows its end; the second set is for the eye alone.
 */
export function OrganizationsStrip(props: {
  readonly organizations: readonly RestShowcaseOrganization[];
  /** Whether the deployment shows the builders: only then is there a waitlist to lead to. */
  readonly join: boolean;
}) {
  const { t } = useI18n();
  const copy = t.landing.organizations;
  // The second set is for the roll alone: pictures, not links, and nothing to read.
  const marks = (hidden: boolean) => (
    <>
      {props.organizations.map((organization) =>
        hidden ? (
          <span key={`${organization.id} again`} className={styles.mark} aria-hidden="true">
            <img src={organization.logo.url} alt="" />
          </span>
        ) : (
          <a
            key={organization.id}
            className={styles.mark}
            href={organization.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <img src={organization.logo.url} alt={organization.name} />
          </a>
        ),
      )}
      <span className={styles.more} aria-hidden={hidden ? "true" : undefined}>
        {copy.more}
      </span>
    </>
  );
  return (
    <section className={styles.strip} aria-label={copy.title}>
      <div className={styles.head}>
        <span className={styles.label}>{copy.title}</span>
        {props.join && (
          <WaitlistLink from="organizations_join" className={styles.join}>
            {copy.join}
            <ExternalIcon />
          </WaitlistLink>
        )}
      </div>
      <div className={styles.rail}>
        <div className={styles.track}>
          {marks(false)}
          {marks(true)}
        </div>
      </div>
    </section>
  );
}
