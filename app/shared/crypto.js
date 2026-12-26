// Kriptografi pemilu. Modul yang sama dipakai Voter App, Verifier App, dan server.
//  - Exponential ElGamal (homomorfik)
//  - Bukti Chaum-Pedersen disjungtif (tiap nilai 0/1) + bukti jumlah = 1
//  - Shamir 3-dari-5 dan dekripsi threshold dengan bukti
import { P, Q, G } from "./group.js";
export { P, Q, G };

const enc = new TextEncoder();

export const mod = (a, m) => ((a % m) + m) % m;
export const hex = (n) => "0x" + n.toString(16);

export function powmod(base, exp, m = P) {
  // Eksponensiasi jendela 4-bit
  const table = [1n, mod(base, m)];
  for (let i = 2; i < 16; i++) table[i] = (table[i - 1] * table[1]) % m;
  let r = 1n;
  for (const ch of exp.toString(16)) {
    r = (r * r) % m; r = (r * r) % m; r = (r * r) % m; r = (r * r) % m;
    const d = parseInt(ch, 16);
    if (d) r = (r * table[d]) % m;
  }
  return r;
}

export function inverse(a, m) {
  let [r0, r1, s0, s1] = [mod(a, m), m, 1n, 0n];
  while (r1) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  if (r0 !== 1n) throw new Error("tidak punya invers");
  return mod(s0, m);
}

const mul = (a, b) => (a * b) % P;
const div = (a, b) => mul(a, inverse(b, P));

export function randomScalar() {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(256));
    const n = BigInt("0x" + toHex(bytes));
    const x = n >> 1n; // 2047 bit
    if (x > 0n && x < Q) return x;
  }
}

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** JSON dengan urutan kunci tetap, supaya hash selalu sama di semua pihak. */
export function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v);
}

export async function sha256(text) {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

const challenge = async (...parts) =>
  BigInt("0x" + (await sha256(canonical(parts.map((p) => (typeof p === "bigint" ? hex(p) : p))))));

/** Anggota subgrup berorde q? */
const inGroup = (x) => x > 0n && x < P && powmod(x, Q) === 1n;

function parse(v, max) {
  if (typeof v !== "string" || !/^0x(0|[1-9a-f][0-9a-f]{0,511})$/.test(v)) throw new Error("angka tidak valid");
  const n = BigInt(v);
  if (n >= max) throw new Error("angka di luar rentang");
  return n;
}
export const parseElement = (v) => parse(v, P);
export const parseScalar = (v) => parse(v, Q);

// ---------- Bukti kesetaraan logaritma diskret (Chaum-Pedersen) ----------
// Membuktikan tahu x sehingga y1 = g1^x dan y2 = g2^x

export async function proveEqual(g1, y1, g2, y2, x, ctx) {
  const w = randomScalar();
  const e = await challenge("eq", ctx, g1, y1, g2, y2, powmod(g1, w), powmod(g2, w));
  return { e: hex(e), z: hex(mod(w + e * x, Q)) };
}

export async function verifyEqual(g1, y1, g2, y2, proof, ctx) {
  const e = parseScalar(proof.e), z = parseScalar(proof.z);
  const a = div(powmod(g1, z), powmod(y1, e));
  const b = div(powmod(g2, z), powmod(y2, e));
  return e === (await challenge("eq", ctx, g1, y1, g2, y2, a, b));
}

// ---------- Surat suara ----------

async function proveBit(h, c1, c2, r, m, ctx) {
  const other = 1 - m;
  const e = [0n, 0n], z = [0n, 0n], a = [0n, 0n], b = [0n, 0n];
  // Cabang palsu disimulasikan
  e[other] = randomScalar();
  z[other] = randomScalar();
  const target = other ? div(c2, G) : c2;
  a[other] = div(powmod(G, z[other]), powmod(c1, e[other]));
  b[other] = div(powmod(h, z[other]), powmod(target, e[other]));
  // Cabang asli
  const w = randomScalar();
  a[m] = powmod(G, w);
  b[m] = powmod(h, w);
  const c = await challenge("bit", ctx, h, c1, c2, a[0], b[0], a[1], b[1]);
  e[m] = mod(c - e[other], Q);
  z[m] = mod(w + e[m] * r, Q);
  return { e0: hex(e[0]), e1: hex(e[1]), z0: hex(z[0]), z1: hex(z[1]) };
}

async function verifyBit(h, c1, c2, proof, ctx) {
  const e = [parseScalar(proof.e0), parseScalar(proof.e1)];
  const z = [parseScalar(proof.z0), parseScalar(proof.z1)];
  const a = [], b = [];
  for (const m of [0, 1]) {
    a[m] = div(powmod(G, z[m]), powmod(c1, e[m]));
    b[m] = div(powmod(h, z[m]), powmod(m ? div(c2, G) : c2, e[m]));
  }
  return mod(e[0] + e[1], Q) === (await challenge("bit", ctx, h, c1, c2, a[0], b[0], a[1], b[1]));
}

const context = (electionId, dapilId, cand) => `${electionId}|${dapilId}|${cand}`;

/** Membuat "amplop dalam". `choice` hanya hidup di perangkat pemilih. */
export async function encryptBallot({ electionId, dapilId, candidateIds, choice, publicKey, onStep = () => {} }) {
  if (!candidateIds.includes(choice)) throw new Error("pilihan tidak valid");
  const h = parseElement(publicKey);
  const ids = [...candidateIds].sort();
  onStep("encrypt");
  const rows = ids.map((id) => {
    const m = id === choice ? 1 : 0;
    const r = randomScalar();
    const c1 = powmod(G, r);
    const c2 = mul(m ? G : 1n, powmod(h, r));
    return { id, m, r, c1, c2 };
  });
  onStep("proof");
  const encrypted_ballot = {}, selections = {};
  let R = 0n, C1 = 1n, C2 = 1n;
  for (const { id, m, r, c1, c2 } of rows) {
    encrypted_ballot[id] = { ciphertext_c1: hex(c1), ciphertext_c2: hex(c2) };
    selections[id] = await proveBit(h, c1, c2, r, m, context(electionId, dapilId, id));
    R = mod(R + r, Q);
    C1 = mul(C1, c1);
    C2 = mul(C2, c2);
  }
  const sum = await proveEqual(G, C1, h, div(C2, G), R, context(electionId, dapilId, "jumlah"));
  const inner = {
    election_id: electionId,
    dapil_id: dapilId,
    encrypted_ballot,
    zero_knowledge_proof: { algorithm: "Chaum-Pedersen", selections, valid_selection_proof: sum },
  };
  onStep("hash");
  return { ...inner, tracking_hash: await ballotHash(inner) };
}

/** Sidik jari SHA-256 atas amplop dalam (tanpa field tracking_hash). */
export function ballotHash({ election_id, dapil_id, encrypted_ballot, zero_knowledge_proof }) {
  return sha256(canonical({ election_id, dapil_id, encrypted_ballot, zero_knowledge_proof }));
}

/** Kode pendek untuk manusia: A8F2-91C4-E7B0 */
export const trackingCode = (hash) => hash.slice(0, 12).toUpperCase().match(/.{4}/g).join("-");

const sameKeys = (obj, keys) =>
  obj && typeof obj === "object" && canonical(Object.keys(obj).sort()) === canonical([...keys].sort());

export async function verifyBallot(inner, { electionId, dapilId, candidateIds, publicKey }) {
  try {
    if (inner.election_id !== electionId || inner.dapil_id !== dapilId) return false;
    const { encrypted_ballot: ballot, zero_knowledge_proof: zkp } = inner;
    if (!sameKeys(ballot, candidateIds) || !sameKeys(zkp.selections, candidateIds)) return false;
    if (inner.tracking_hash !== (await ballotHash(inner))) return false;
    const h = parseElement(publicKey);
    let C1 = 1n, C2 = 1n;
    for (const id of candidateIds) {
      const c1 = parseElement(ballot[id].ciphertext_c1), c2 = parseElement(ballot[id].ciphertext_c2);
      if (!inGroup(c1) || !inGroup(c2)) return false;
      if (!(await verifyBit(h, c1, c2, zkp.selections[id], context(electionId, dapilId, id)))) return false;
      C1 = mul(C1, c1);
      C2 = mul(C2, c2);
    }
    return await verifyEqual(G, C1, h, div(C2, G), zkp.valid_selection_proof, context(electionId, dapilId, "jumlah"));
  } catch {
    return false;
  }
}

// ---------- Kunci threshold ----------

/** Key ceremony: kunci privat hanya ada sesaat di fungsi ini, lalu dipecah (Shamir). */
export function generateThresholdKey(threshold, total) {
  const coeff = Array.from({ length: threshold }, randomScalar);
  const shares = [];
  for (let i = 1; i <= total; i++) {
    let s = 0n;
    for (let k = threshold - 1; k >= 0; k--) s = mod(s * BigInt(i) + coeff[k], Q);
    shares.push({ id: i, share: hex(s), verification_key: hex(powmod(G, s)) });
  }
  return { publicKey: hex(powmod(G, coeff[0])), shares };
}

// ---------- Penghitungan ----------

/** Jumlahkan ciphertext per kandidat tanpa membukanya. */
export function aggregate(ballots, candidateIds) {
  const out = {};
  for (const id of candidateIds) {
    let c1 = 1n, c2 = 1n;
    for (const b of ballots) {
      c1 = mul(c1, parseElement(b.encrypted_ballot[id].ciphertext_c1));
      c2 = mul(c2, parseElement(b.encrypted_ballot[id].ciphertext_c2));
    }
    out[id] = { ciphertext_c1: hex(c1), ciphertext_c2: hex(c2) };
  }
  return out;
}

export async function partialDecrypt(ct, share, ctx) {
  const c1 = parseElement(ct.ciphertext_c1), s = parseScalar(share.share);
  const d = powmod(c1, s);
  const vk = powmod(G, s);
  return { trustee: share.id, value: hex(d), proof: await proveEqual(G, vk, c1, d, s, `${ctx}|${share.id}`) };
}

export async function verifyPartial(ct, partial, verificationKey, ctx) {
  try {
    const d = parseElement(partial.value);
    if (!inGroup(d)) return false;
    return await verifyEqual(
      G, parseElement(verificationKey), parseElement(ct.ciphertext_c1), d,
      partial.proof, `${ctx}|${partial.trustee}`);
  } catch {
    return false;
  }
}

/** Gabungkan pecahan (Lagrange) lalu cari total kecil: g^total = c2 / c1^x */
export function combine(ct, partials, maxTotal) {
  const ids = partials.map((p) => BigInt(p.trustee));
  let s = 1n;
  partials.forEach((p, i) => {
    let num = 1n, den = 1n;
    ids.forEach((j, k) => {
      if (k === i) return;
      num = mod(num * j, Q);
      den = mod(den * (j - ids[i]), Q);
    });
    s = mul(s, powmod(parseElement(p.value), mod(num * inverse(den, Q), Q)));
  });
  const target = div(parseElement(ct.ciphertext_c2), s);
  let acc = 1n;
  for (let t = 0; t <= maxTotal; t++) {
    if (acc === target) return t;
    acc = mul(acc, G);
  }
  throw new Error("total tidak ditemukan");
}

// ---------- Papan pengumuman & audit ----------

export const boardEntryHash = ({ seq, type, data, prev_hash }) => sha256(canonical({ seq, type, data, prev_hash }));

export async function verifyBoard(entries) {
  let prev = "0".repeat(64);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.seq !== i + 1 || e.prev_hash !== prev || e.entry_hash !== (await boardEntryHash(e))) return false;
    prev = e.entry_hash;
  }
  return entries.length > 0;
}

/** Hitung ulang seluruh hasil dari data publik. onCheck(label, ok) dipanggil per pemeriksaan. */
export async function auditElection(board, bundle, onCheck = () => {}) {
  let allOk = true;
  const check = async (label, fn) => {
    let ok = false;
    try { ok = !!(await fn()); } catch { ok = false; }
    allOk &&= ok;
    await onCheck(label, ok);
  };
  const { election, ballots, contests } = bundle;
  const genesis = board[0]?.data;

  await check("Rantai hash papan pengumuman utuh", () => verifyBoard(board));
  await check("Parameter pemilu & kunci publik cocok dengan entri pertama papan", () =>
    canonical(genesis) === canonical(election));
  await check("Berkas audit cocok dengan sidik jari di papan", async () => {
    const e = board.find((x) => x.type === "hasil");
    return e?.data.audit_hash === (await sha256(canonical(bundle)));
  });
  await check("Semua surat suara yang dihitung tercatat di papan, tanpa duplikat", () => {
    const listed = new Set(board.filter((e) => e.type === "surat_suara").map((e) => e.data.tracking_hash));
    const used = new Set(ballots.map((b) => b.tracking_hash));
    return used.size === ballots.length && [...used].every((h) => listed.has(h));
  });
  await check(`Bukti ZKP ${ballots.length} surat suara sah`, async () => {
    for (const b of ballots) {
      const c = election.contests.find((x) => x.dapil_id === b.dapil_id);
      if (!c || !(await verifyBallot(b, {
        electionId: election.election_id, dapilId: b.dapil_id,
        candidateIds: c.candidates.map((k) => k.id), publicKey: election.public_key,
      }))) return false;
    }
    return true;
  });
  for (const c of election.contests) {
    const r = contests.find((x) => x.dapil_id === c.dapil_id);
    const ids = c.candidates.map((k) => k.id);
    const mine = ballots.filter((b) => b.dapil_id === c.dapil_id);
    await check(`${c.name}: penjumlahan terenkripsi benar`, () =>
      canonical(aggregate(mine, ids)) === canonical(r.aggregate));
    await check(`${c.name}: dekripsi kolektif jujur & total cocok`, async () => {
      let sum = 0;
      for (const id of ids) {
        const parts = r.partials[id];
        if (new Set(parts.map((p) => p.trustee)).size !== parts.length || parts.length < election.threshold) return false;
        for (const p of parts) {
          const vk = election.trustees.find((t) => t.id === p.trustee)?.verification_key;
          if (!vk || !(await verifyPartial(r.aggregate[id], p, vk, `${election.election_id}|${c.dapil_id}|${id}`))) return false;
        }
        const total = combine(r.aggregate[id], parts, mine.length);
        if (total !== r.totals[id]) return false;
        sum += total;
      }
      return sum === mine.length;
    });
  }
  return allOk;
}
