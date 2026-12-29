/** A text without keys and accounts: both are long rows of hex digits. What a run on GitHub keeps can be read by anybody. */
export const blackened = text => text.replace(/[0-9a-f]{32,}/gi, '[blackened]');
