// Which card leads on the install page. Kept apart from the page, so tests can feed it real browsers' user agents.
/** @typedef {'windows' | 'linux'} Lead */
/** What a browser says about itself: its user agent and Chromium's platform hint.
 * @typedef {{ userAgent: string, platform?: string }} Visitor */

/** Windows and x86_64 Linux lead with their own card. Undefined elsewhere, and when the platform can't be told, so the
 * page keeps its own order.
 * @param {Visitor} visitor
 * @returns {Lead | undefined} */
export function lead({ userAgent, platform }) {
  if (platform ? platform === 'Windows' : /Windows/.test(userAgent)) return 'windows';
  // Android and ChromeOS also report Linux, and the Flatpak is built for x86_64 only.
  if ((platform && platform !== 'Linux') || /Android|CrOS|Macintosh|iPhone|iPad|iPod|aarch64|arm/i.test(userAgent))
    return undefined;
  return /Linux/.test(userAgent) ? 'linux' : undefined;
}
