import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type InitialData, InitialDataContext } from "../src/api/initial-data.js";
import { type Session, SessionContext } from "../src/auth/session.js";
import { SignInDialogProvider } from "../src/components/sign-in-dialog.js";
import { DEFAULT_FEATURES, FeaturesContext, type SiteFeatures } from "../src/features.js";
import { I18nContext, messagesFor } from "../src/i18n/index.js";
import type { Language } from "../src/i18n/languages.js";
import { LegalLinksContext } from "../src/legal-links.js";
import { type AppLocation, LocationProvider } from "../src/navigation.js";
import type { LegalLinks } from "../src/site.js";

/**
 * What a part of a page finds around it. What a test leaves out is what the browser has before
 * it knows more: English, the front page's address, a session nobody asked about, the features
 * of a deployment that set none, no links of the deployment's and no answers of its server's.
 */
export interface Around {
  readonly language?: Language;
  readonly location?: Partial<AppLocation>;
  readonly session?: Session;
  readonly features?: Partial<SiteFeatures>;
  readonly legal?: LegalLinks | undefined;
  readonly data?: InitialData;
}

/** The markup of a part of a page inside what the app puts around every page. */
export function markupOf(node: ReactNode, around: Around = {}): string {
  const { language = "en", session = { status: "unknown" } } = around;
  return renderToStaticMarkup(
    <I18nContext value={{ language, t: messagesFor(language) }}>
      <FeaturesContext value={{ ...DEFAULT_FEATURES, ...around.features }}>
        <LocationProvider initial={{ pathname: "/", search: "", ...around.location }}>
          <SessionContext
            value={{ session, turn: 0, refresh: () => undefined, signOut: async () => undefined }}
          >
            <LegalLinksContext value={around.legal}>
              <InitialDataContext value={around.data ?? {}}>
                <SignInDialogProvider>{node}</SignInDialogProvider>
              </InitialDataContext>
            </LegalLinksContext>
          </SessionContext>
        </LocationProvider>
      </FeaturesContext>
    </I18nContext>,
  );
}
