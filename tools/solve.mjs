// Reference solver: node tools/solve.mjs [BASE_URL] [register|post]
export async function solve(challenge, difficulty) {
  const enc = new TextEncoder();
  for (let n = 0; ; n++) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${challenge}:${n}`)));
    let bits = 0;
    for (const b of d) {
      if (b === 0) { bits += 8; continue; }
      bits += Math.clz32(b) - 24;
      break;
    }
    if (bits >= difficulty) return String(n);
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('solve.mjs')) {
  const base = process.argv[2] ?? 'http://localhost:8787';
  const purpose = process.argv[3] ?? 'register';
  const c = await (await fetch(`${base}/door/challenge?purpose=${purpose}`)).json();
  console.log(JSON.stringify({ challenge: c.challenge, solution: await solve(c.challenge, c.difficulty) }));
}
