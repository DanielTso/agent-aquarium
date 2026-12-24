// Imports nothing, so that it can speak up on a Node too old for the rest.
const NEEDED = [22, 19]; // what wrangler asks for

export function nodeProblem(version) {
  const [major, minor] = version.split('.').map(Number);
  if (major > NEEDED[0] || (major === NEEDED[0] && minor >= NEEDED[1])) return undefined;
  return `Your Node.js is version ${version}, and this needs ${NEEDED.join('.')} or newer.
What to do: install the LTS version from https://nodejs.org, open a new terminal window, and run this again.`;
}
