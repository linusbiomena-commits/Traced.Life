// Minimal PDF content-stream reader: finds every text-showing operator with its line position and fill colour, so the
// original text of a page can be removed without touching charts, shapes or images.
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/** @returns {{start:number,end:number,op:string,x:number,y:number,color:number[]|null}[]} */
export function textOperators(b) {
  const out = [];
  let i = 0;
  let args = [];
  let first = -1;
  let st = { ctm: [1, 0, 0, 1, 0, 0], tl: 0, color: [0, 0, 0] };
  const stack = [];
  let tlm = [1, 0, 0, 1, 0, 0];
  const move = (tx, ty) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); };
  const skipString = () => {
    let depth = 0;
    do {
      const c = b[i++];
      if (c === 92) i++;
      else if (c === 40) depth++;
      else if (c === 41) depth--;
    } while (depth > 0 && i < b.length);
  };
  while (i < b.length) {
    const c = b[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 37) { while (i < b.length && b[i] !== 10 && b[i] !== 13) i++; continue; }
    const start = i;
    if (first < 0) first = start;
    if (c === 40) { skipString(); args.push(null); continue; }
    if (c === 60 && b[i + 1] !== 60) { while (i < b.length && b[i] !== 62) i++; i++; args.push(null); continue; }
    if (c === 60 || c === 62) { i += 2; args.push(null); continue; }
    if (c === 91 || c === 93 || c === 123 || c === 125 || c === 41) { i++; args.push(null); continue; }
    if (c === 47) { i++; while (i < b.length && !WS.has(b[i]) && !DELIM.has(b[i])) i++; args.push(null); continue; }
    while (i < b.length && !WS.has(b[i]) && !DELIM.has(b[i])) i++;
    const tok = b.toString('latin1', start, i);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) { args.push(Number(tok)); continue; }
    if (tok === 'true' || tok === 'false' || tok === 'null') { args.push(null); continue; }
    const n = args.filter((x) => typeof x === 'number');
    switch (tok) {
      case 'q': stack.push({ ...st }); break;
      case 'Q': st = stack.pop() ?? st; break;
      case 'cm': if (n.length === 6) st = { ...st, ctm: mul(n, st.ctm) }; break;
      case 'BT': tlm = [1, 0, 0, 1, 0, 0]; break;
      case 'Tm': if (n.length === 6) tlm = n; break;
      case 'Td': move(n[0] ?? 0, n[1] ?? 0); break;
      case 'TD': st = { ...st, tl: -(n[1] ?? 0) }; move(n[0] ?? 0, n[1] ?? 0); break;
      case 'TL': st = { ...st, tl: n[0] ?? 0 }; break;
      case 'T*': move(0, -st.tl); break;
      case 'g': st = { ...st, color: [n[0], n[0], n[0]] }; break;
      case 'rg': st = { ...st, color: n.slice(0, 3) }; break;
      case 'sc': case 'scn': st = { ...st, color: n.length === 3 ? n : n.length === 1 ? [n[0], n[0], n[0]] : null }; break;
      case 'k': case 'cs': st = { ...st, color: null }; break;
      case 'BI': throw new Error('inline image'); // binary data cannot be skipped safely: the page keeps its English text
      case "'": case '"': move(0, -st.tl); // falls through
      case 'Tj': case 'TJ': {
        const p = mul(tlm, st.ctm);
        out.push({ start: first, end: i, op: tok, x: p[4], y: p[5], color: st.color });
        break;
      }
      default:
    }
    args = [];
    first = -1;
  }
  return out;
}

/** Copy of the stream without the given text operators (line moves implied by ' and " are kept). */
export function withoutText(b, ops) {
  const parts = [];
  let at = 0;
  for (const o of [...ops].sort((x, y) => x.start - y.start)) {
    parts.push(b.subarray(at, o.start), Buffer.from(o.op === "'" || o.op === '"' ? 'T*' : ' '));
    at = o.end;
  }
  parts.push(b.subarray(at));
  return Buffer.concat(parts);
}
