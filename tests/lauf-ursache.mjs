// Names the cause when a child process of a browser test gives no result line: cut off by the timeout, killed, or ended with an error.
// The partial output and the error output come with it, so a red test shows how far the run got and why it stopped.
const ENDE = 800;

export function ohneErgebnis(r) {
  const ursachen = [];
  if (r.error) ursachen.push(`Fehler ${r.error.code || r.error.message}`);
  if (r.signal) ursachen.push(`Signal ${r.signal}`);
  if (r.status !== null && r.status !== undefined) ursachen.push(`Exit ${r.status}`);
  const ende = (text) => String(text || '').trim().slice(-ENDE) || '(leer)';
  return `keine Ergebniszeile (${ursachen.join(', ') || 'Ursache unbekannt'}). stdout: ${ende(r.stdout)} | stderr: ${ende(r.stderr)}`;
}
