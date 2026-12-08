// The install page: the visitor's platform picks the leading card, and Copy command copies the Flatpak command.
import './site.css';
import { lead } from './platform';

const visitor = {
  userAgent: navigator.userAgent,
  platform: (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform,
};
const cards = document.querySelector<HTMLElement>('.install-cards')!;

// The leading card comes first and holds the page's one primary button. With no platform to go on, the page's own
// order stands: Windows, then Linux.
const leading = lead(visitor);
if (leading) {
  const card = cards.querySelector<HTMLElement>(`[data-card="${leading}"]`)!;
  cards.prepend(card);
  cards.querySelector('.primary')!.classList.remove('primary');
  card.querySelector('[data-main]')!.classList.add('primary');
}

const manual = 'Select the command and copy it using your device shortcut.';
const status = document.querySelector<HTMLElement>('.install-status')!;
document.querySelector('.install-copy')!.addEventListener('click', () => {
  const command = document.querySelector('.install-command code')!.textContent!;
  if (!navigator.clipboard) {
    status.textContent = manual;
    return;
  }
  navigator.clipboard.writeText(command).then(
    () => { status.textContent = 'Command copied.'; },
    () => { status.textContent = 'Clipboard access was declined. ' + manual; });
});
