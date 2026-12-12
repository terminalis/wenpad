// The install page: the visitor's platform picks the leading card, and Copy command copies the Flatpak command.
import { lead } from './platform.js';

const visitor = { userAgent: navigator.userAgent, platform: navigator.userAgentData?.platform };
const cards = document.querySelector('.install-cards');

// The leading card comes first and holds the page's one primary button. With no platform to go on, the page's own
// order stands: Windows, then Linux.
const leading = lead(visitor);
if (leading) {
  const card = cards.querySelector(`[data-card="${leading}"]`);
  cards.prepend(card);
  cards.querySelector('.primary').classList.remove('primary');
  card.querySelector('[data-main]').classList.add('primary');
}

const status = document.querySelector('.install-status');
document.querySelector('.install-copy').addEventListener('click', () => {
  const command = document.querySelector('.install-command code').textContent;
  navigator.clipboard.writeText(command).then(
    () => { status.textContent = 'Command copied.'; },
    () => { status.textContent = 'Clipboard access was declined. Select the command and copy it using your device shortcut.'; });
});
