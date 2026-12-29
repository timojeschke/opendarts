// Reads the rule that keeps the space below the status bar free in standalone mode. Shared by the tests of the style sheets.
export function statusBarRuleFaults(css) {
  const rules = css.split('\n').filter((line) => line.includes('@media (display-mode:standalone)'));
  if (rules.length !== 1) return [`${rules.length} standalone rules instead of 1`];
  const faults = [];
  if (!rules[0].startsWith('@supports (-webkit-touch-callout:none){')) faults.push('also applies outside iOS and iPadOS');
  if (!rules[0].includes('(min-width:768px) and (min-height:600px)')) faults.push('also applies on a phone');
  return faults;
}
