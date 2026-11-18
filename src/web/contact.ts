// How users reach TheDarkHorse. Shown in the app menu, the footer and (switchable) in digests.
export const CONTACT_EMAIL = 'mohammed@thedarkhorse.dev';
/** Booking page. Placeholder until it's provided; when empty only the email is shown. */
export const CONTACT_URL = '';
export const BUILT_BY = 'Built by TheDarkHorse';
export const contactHref = (): string => CONTACT_URL || `mailto:${CONTACT_EMAIL}`;
