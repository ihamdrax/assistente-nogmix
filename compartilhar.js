// Compartilhamento ONLINE das suas marcações (enguiçado, socorro, confirmações, trocas de placa, remoções...).
// O computador principal (com o token do GitHub) grava dados/compartilhado.enc no repositório; os outros computadores
// (só com a senha) leem a cada minuto e ficam em modo visualização. O repositório é público, então o arquivo vai
// CRIPTOGRAFADO (AES-GCM, chave derivada da senha de compartilhamento): sem a senha ninguém lê.
export const CHAVES_COMP = ["dispensados", "motivos", "aprendidos", "config", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos"];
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

// computador principal: envia (cria ou atualiza o arquivo no GitHub)
export async function enviarOnline(token, senha, dados) {
  const cab = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const atual = await fetch(API + "?ref=main&t=" + Date.now(), { headers: cab, cache: "no-store" });
  if (atual.status === 401 || atual.status === 403) throw new Error("token do GitHub recusado (confira se tem permissão Contents: Read and write no repositório)");
  const sha = atual.ok ? (await atual.json()).sha : undefined;
  const conteudo = await cifrar({ ...dados, em: new Date().toISOString() }, senha);
  const r = await fetch(API, { method: "PUT", headers: { ...cab, "Content-Type": "application/json" },
    body: JSON.stringify({ message: "marcações do computador principal", content: btoa(conteudo), branch: "main", ...(sha ? { sha } : {}) }) });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}${r.status === 409 ? " (conflito, tenta de novo no próximo envio)" : ""}`);
}

// outros computadores: lê (sem token, pelo endereço público, sem cache)
export async function lerOnline(senha) {
  const r = await fetch(RAW + "?t=" + Date.now(), { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("não consegui ler do GitHub (" + r.status + ")");
  return decifrar(await r.text(), senha);
}
