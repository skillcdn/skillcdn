import type { ReactNode } from "react";

// The drawings of the administrators' pages, in the hand of the account pages' device icons: a
// line of 1.6 on a 24 grid, rounded, in the colour of the text around them, and never anything
// a screen reader reads, since the words beside each say what it is.

function Drawing(props: { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {props.children}
    </svg>
  );
}

/** Two people: the people of the installation. */
export function PeopleIcon() {
  return (
    <Drawing>
      <circle cx="9" cy="8" r="3.25" />
      <path d="M3 19.5c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
      <path d="M15.5 4.9a3.25 3.25 0 0 1 0 6.2M17.5 14.7c1.9.6 3.1 2.2 3.5 4.8" />
    </Drawing>
  );
}

/** A key: a token. */
export function KeyIcon() {
  return (
    <Drawing>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.9 12.1 8.6-8.6M16.5 6.5l2.5 2.5M14 9l2 2" />
    </Drawing>
  );
}

/** A box: a pack. */
export function PackIcon() {
  return (
    <Drawing>
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </Drawing>
  );
}

/** A clock: the record of what was done when. */
export function RecordIcon() {
  return (
    <Drawing>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </Drawing>
  );
}

/** Two arrows round each other: reading again, an index. */
export function IndexIcon() {
  return (
    <Drawing>
      <path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1" />
      <path d="M17.5 3.5v3.4h-3.4M6.5 20.5v-3.4h3.4" />
    </Drawing>
  );
}

/** An arrow through a door: a sign-in. */
export function SignInIcon() {
  return (
    <Drawing>
      <path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M4 12h10M10.5 8.5 14 12l-3.5 3.5" />
    </Drawing>
  );
}

/** A shield: a door of the server that refused someone. */
export function ShieldIcon() {
  return (
    <Drawing>
      <path d="M12 3 19 6v5.5c0 4.3-2.9 7.9-7 9.5-4.1-1.6-7-5.2-7-9.5V6z" />
      <path d="m9.5 9.5 5 5m0-5-5 5" />
    </Drawing>
  );
}

/** An open lock: packs given to read. */
export function GrantIcon() {
  return (
    <Drawing>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7a4 4 0 0 1 7.6-1.7" />
      <path d="M12 14.5v2" />
    </Drawing>
  );
}

/** A tick in a circle: nothing left to look at. */
export function CheckIcon() {
  return (
    <Drawing>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8.5 12.3 2.4 2.4 4.6-5" />
    </Drawing>
  );
}

/** A triangle with a mark: something to look at. */
export function AlertIcon() {
  return (
    <Drawing>
      <path d="M12 3.8 2.8 19.5h18.4z" />
      <path d="M12 10v4.2M12 17h.01" />
    </Drawing>
  );
}

/** Sheets laid on each other: the versions of a pack. */
export function VersionsIcon() {
  return (
    <Drawing>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />
    </Drawing>
  );
}

/** A cross: what closes a dialog. */
export function CloseIcon() {
  return (
    <Drawing>
      <path d="m6.5 6.5 11 11m0-11-11 11" />
    </Drawing>
  );
}

/** A closed lock: who reads a pack, which may be only those given it. */
export function LockIcon() {
  return (
    <Drawing>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </Drawing>
  );
}

/** An open lock: packs everyone reads. */
export function OpenLockIcon() {
  return (
    <Drawing>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 7.7-1.5" />
    </Drawing>
  );
}

/** A chevron to the right: what leads on to a page of its own. */
export function ChevronIcon() {
  return (
    <Drawing>
      <path d="m9.5 6 6 6-6 6" />
    </Drawing>
  );
}
