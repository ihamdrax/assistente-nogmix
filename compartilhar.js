// Compartilhamento ONLINE das suas marcações (enguiçado, socorro, confirmações, trocas de placa, remoções...).
// O computador principal (com o token do GitHub) grava dados/compartilhado.enc no repositório; os outros computadores
// (só com a senha) leem a cada minuto e ficam em modo visualização. O repositório é público, então o arquivo vai
// CRIPTOGRAFADO (AES-GCM, chave derivada da senha de compartilhamento): sem a senha ninguém lê.
export const CHAVES_COMP = ["dispensados", "motivos", "aprendidos", "config", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos", "rastReg", "pontosAtencao", "atencaoNomes"];
const DONO = "ihamdrax/assistente-nogmix", CAMINHO = "dados/compartilhado.enc";
const RAW = `https://raw.githubusercontent.com/${DONO}/main/${CAMINHO}`;
const API = `https://api.github.com/repos/${DONO}/contents/${CAMINHO}`;

const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const deb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
async function chave(senha, salt) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function cifrar(obj, senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const dados = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chave(senha, salt), new TextEncoder().encode(JSON.stringify(obj))));
  return JSON.stringify({ v: 1, em: obj.em, salt: b64(salt), iv: b64(iv), dados: b64(dados) });
}
export async function decifrar(texto, senha) {
  const j = JSON.parse(texto);
  if (j?.v !== 1) return null;
  try {
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deb64(j.iv) }, await chave(senha, deb64(j.salt)), deb64(j.dados));
    return JSON.parse(new TextDecoder().decode(claro));
  } catch { throw new Error("senha de compartilhamento diferente da do computador principal"); }
}

// ---------- Sincronização entre VÁRIOS computadores que podem alterar (Yago 18/12) ----------
// Cada marcação vira uma entrada com horário ("statusCli|<dia>|<c15>" -> {v, t}). Apagar vira {v: null, t}.
// Ao sincronizar, junta o que está no GitHub com o daqui ficando, em cada entrada, a alteração mais recente.
const OBJ = ["motivos", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos", "rastReg", "pontosAtencao", "atencaoNomes"];
const chaveApr = (a) => `${(+a.lat).toFixed(4)},${(+a.lon).toFixed(4)},${a.tipo}`;
export function achatar(d) {
  const f = {};
  for (const id of d.dispensados || []) f["dispensados|" + id] = true;
  for (const a of d.aprendidos || []) f["aprendidos|" + chaveApr(a)] = a;
  if (d.config) f.config = d.config;
  for (const k of OBJ) for (const [kk, v] of Object.entries(d[k] || {})) f[k + "|" + kk] = v;
  return f;
}
export function desachatar(flat) {
  const d = { dispensados: [], aprendidos: [] };
  for (const k of OBJ) d[k] = {};
  for (const [k, e] of Object.entries(flat)) {
    if (e?.v == null) continue;
    if (k === "config") { d.config = e.v; continue; }
    const i = k.indexOf("|"), g = k.slice(0, i), kk = k.slice(i + 1);
    if (g === "dispensados") d.dispensados.push(kk);
    else if (g === "aprendidos") d.aprendidos.push(e.v);
    else if (OBJ.includes(g)) d[g][kk] = e.v;
  }
  return d;
}
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// o que mudou aqui desde a última sincronização ganha o horário de agora
export function marcarLocais(local, meta, agora = Date.now(), por = "") {
  const cur = achatar(local);
  if (!meta) return Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, { v, t: 0, por }])); // 1ª vez: o que já está online ganha
  const out = { ...meta };
  for (const [k, v] of Object.entries(cur)) if (!meta[k] || !igual(meta[k].v, v)) out[k] = { v, t: agora, por };
  for (const [k, e] of Object.entries(meta)) if (e.v != null && !(k in cur)) out[k] = { v: null, t: agora, por };
  return out;
}
export function juntar(a, b, agora = Date.now()) {
  const out = { ...a };
  for (const [k, e] of Object.entries(b || {})) if (!out[k] || e.t >= out[k].t) out[k] = e;
  for (const [k, e] of Object.entries(out)) if (e.v == null && agora - e.t > 7 * 864e5) delete out[k]; // apagados antigos
  return out;
}
const cabecalho = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" });
// lê o arquivo online: com token pela API (sem atraso, traz o sha para gravar); sem token pelo endereço público
export async function lerRemoto(token, senha) {
  if (token) {
    const r = await fetch(API + "?ref=main&t=" + Date.now(), { headers: cabecalho(token), cache: "no-store" });
    if (r.status === 404) return { sha: undefined, dados: null };
    if (r.status === 401 || r.status === 403) throw new Error("token do GitHub recusado (precisa de Contents: Read and write no repositório assistente-nogmix)");
    if (!r.ok) throw new Error("GitHub respondeu " + r.status);
    const j = await r.json();
    const texto = new TextDecoder().decode(deb64(j.content.replace(/\n/g, "")));
    return { sha: j.sha, dados: await decifrar(texto, senha) };
  }
  return { sha: undefined, dados: await lerOnline(senha) };
}
export async function gravarRemoto(token, senha, dados, sha) {
  const conteudo = await cifrar(dados, senha);
  const r = await fetch(API, { method: "PUT", headers: { ...cabecalho(token), "Content-Type": "application/json" },
    body: JSON.stringify({ message: "marcações do assistente", content: btoa(conteudo), branch: "main", ...(sha ? { sha } : {}) }) });
  if (r.status === 409 || r.status === 422) return false; // outro computador gravou junto: tenta de novo
  if (!r.ok) throw new Error("GitHub respondeu " + r.status + " ao gravar");
  return true;
}

// leitura pública (sem token)
export async function lerOnline(senha) {
  const r = await fetch(RAW + "?t=" + Date.now(), { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("não consegui ler do GitHub (" + r.status + ")");
  return decifrar(await r.text(), senha);
}

// ---------- Notícias compartilhadas (Yago 21/12) ----------
// Só o computador logado no X (e com token) lê o X e grava as postagens CRIPTOGRAFADAS em dados/noticias.enc.
// Os outros computadores não precisam entrar no X: leem daqui com a senha.
const CAM_NOT = "dados/noticias.enc";
const API_NOT = `https://api.github.com/repos/${DONO}/contents/${CAM_NOT}`;
const RAW_NOT = `https://raw.githubusercontent.com/${DONO}/main/${CAM_NOT}`;
export async function publicarNoticias(token, senha, posts, por = "") {
  const r0 = await fetch(API_NOT + "?ref=main&t=" + Date.now(), { headers: cabecalho(token), cache: "no-store" });
  if (r0.status === 401 || r0.status === 403) throw new Error("token do GitHub recusado");
  const sha = r0.ok ? (await r0.json()).sha : undefined;
  const conteudo = await cifrar({ em: Date.now(), por, posts }, senha);
  const r = await fetch(API_NOT, { method: "PUT", headers: { ...cabecalho(token), "Content-Type": "application/json" },
    body: JSON.stringify({ message: "notícias do assistente", content: btoa(conteudo), branch: "main", ...(sha ? { sha } : {}) }) });
  if (!r.ok && r.status !== 409 && r.status !== 422) throw new Error("GitHub respondeu " + r.status + " ao gravar notícias");
  return r.ok;
}
export async function lerNoticiasOnline(senha) {
  const r = await fetch(RAW_NOT + "?t=" + Date.now(), { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("não consegui ler as notícias do GitHub (" + r.status + ")");
  return decifrar(await r.text(), senha);
}
