// Coletor em segundo plano. NÃO abre abas nem janelas: lê o Unitrac por dentro da aba do Unitrac que
// você já tem aberta na janela principal (quadros invisíveis) e o X por um documento oculto da extensão. Somente leitura: nunca desconsidera alertas,
// nunca altera cercas nem configurações.
import { PADRAO, montarEstado, atualizarRastros, registrarVelocidades, placaBase } from "./analise.js";
import { CERCAS, CERCAS_INFO } from "./cercas.js";
import { contextoMapa, trechosDoVeiculo } from "./trechos.js";
import { KML_FACCOES, lerKmlComunidades } from "./comunidades.js";
import { CHAVES_COMP, marcarLocais, juntar, desachatar, lerRemoto, gravarRemoto, publicarNoticias, lerNoticiasOnline } from "./compartilhar.js";
import { lerHistorico, campoInfo, dataGps, montarEntregas, aplicarTrocas } from "./entregas.js";
import { detectarAtencao, juntarEventos, VIA_EXPRESSA } from "./atencao.js";


// Yago 22/12: páginas de notícias que o @yagotrab segue no X, somadas à lista já salva (uma vez só)
const CONTAS_NOVAS_22_12 = ["jornalextra", "jornaldestaqueb", "transitorj", "sbtrio", "DebateRJ", "FogoCruzadoRJ", "PCERJ", "PProcurados", "riodenojeiraofc", "Caosnorio1"];
async function cfg() {
  let { config } = await chrome.storage.local.get("config");
  if (config?.contas != null && !config.contas2212) {
    const ja = new Set(config.contas.split(/[,\s]+/).map((x) => x.replace(/^@/, "").toLowerCase()).filter(Boolean));
    const add = CONTAS_NOVAS_22_12.filter((c) => !ja.has(c.toLowerCase()));
    config = { ...config, contas: [config.contas.trim().replace(/,\s*$/, ""), ...add].filter(Boolean).join(", "), contas2212: true };
    await chrome.storage.local.set({ config });
  }
  return { ...PADRAO, ...(config || {}) };
}

// ---------------- Painel e alarmes ----------------
chrome.action.onClicked.addListener(() => abrirPainel());
async function abrirPainel() {
  const url = chrome.runtime.getURL("painel.html");
  const [aba] = await chrome.tabs.query({ url });
  if (aba) { await chrome.tabs.update(aba.id, { active: true }); await chrome.windows.update(aba.windowId, { focused: true }); }
  else await chrome.tabs.create({ url });
}

async function agendar() {
  const c = await cfg();
  await chrome.alarms.clearAll();
  chrome.alarms.create("veiculos", { periodInMinutes: Math.max(1, c.minVeiculos), delayInMinutes: 0.1 });
  chrome.alarms.create("historico", { periodInMinutes: Math.max(1, c.minHistorico), delayInMinutes: 0.3 });
  chrome.alarms.create("noticias", { periodInMinutes: Math.max(2, c.minNoticias), delayInMinutes: 0.5 });
  chrome.alarms.create("mapa", { periodInMinutes: 10, delayInMinutes: 0.7 });
  chrome.alarms.create("versao", { periodInMinutes: 1 });
}

// Atualização automática: quando os arquivos da pasta da extensão são trocados (versão nova no manifest),
// a extensão se recarrega sozinha e reabre o painel se ele estava aberto.
async function verificarVersao() {
  try {
    const r = await fetch(chrome.runtime.getURL("manifest.json") + "?t=" + Date.now(), { cache: "no-store" });
    const nova = (await r.json()).version;
    if (nova && nova !== chrome.runtime.getManifest().version) {
      const painel = await chrome.tabs.query({ url: chrome.runtime.getURL("painel.html") });
      await chrome.storage.local.set({ reabrirPainel: painel.length > 0 });
      chrome.runtime.reload();
    }
  } catch {}
}

chrome.runtime.onInstalled.addListener(async () => {
  await agendar();
  const { reabrirPainel } = await chrome.storage.local.get("reabrirPainel");
  if (reabrirPainel) { await chrome.storage.local.remove("reabrirPainel"); abrirPainel(); }
});
chrome.runtime.onStartup.addListener(agendar);
chrome.runtime.onMessage.addListener((m, _s, responder) => {
  if (m?.tipo === "checarConflito") { checarConflito(m.chaves || []).then((c) => responder({ ok: true, conflitos: c })).catch((e) => responder({ ok: false, erro: String(e.message || e) })); return true; }
  if (m?.tipo === "syncAgora") { syncar().then(() => responder(true)); return true; }
  if (m?.tipo === "reagendar") { agendar().then(() => responder(true)); return true; }
  if (m?.tipo === "atualizarChamados") { coletar("chamados").then(() => responder(true)); return true; }
  if (m?.tipo === "atualizarNotas") { lerNotasPrioritarias().then(() => responder(true), () => responder(false)); return true; }
  if (m?.tipo === "atualizarNoticias") { coletar("noticias").then(() => responder(true)); return true; }
  if (m?.tipo === "atualizarMapa") { Promise.allSettled([coletar("veiculos"), coletar("mapa")]).then(() => responder(true)); return true; }
  if (m?.tipo === "coletarAgora") { Promise.allSettled([coletar("veiculos"), coletar("historico"), coletar("noticias"), coletar("mapa")]).then(() => responder(true)); return true; }
});

const ocupado = {};
chrome.alarms.onAlarm.addListener((a) => (a.name === "versao" ? verificarVersao().then(lerCompartilhado).then(syncarSeHora) : coletar(a.name)));

// ---------------- Compartilhamento online (GitHub, criptografado) ----------------
async function statusOnline(x) { const { onlineStatus = {} } = await chrome.storage.local.get("onlineStatus"); await chrome.storage.local.set({ onlineStatus: { ...onlineStatus, ...x } }); }
// Todo computador com token (e senha) pode alterar; sem token só visualiza. Roda a cada minuto e logo depois de cada alteração.
let syncRodando = false, syncDeNovo = false, aplicadoEm = 0;
async function syncar() {
  if (syncRodando) { syncDeNovo = true; return; }
  syncRodando = true;
  try {
    for (let tent = 0; tent < 3; tent++) {
      const { online, syncMeta } = await chrome.storage.local.get(["online", "syncMeta"]);
      if (!online?.senha) return;
      const local = await chrome.storage.local.get(CHAVES_COMP);
      const remoto = await lerRemoto(online.token, online.senha);
      const flatRemoto = remoto.dados?.flat || {};
      const agora = Date.now();
      // sem token: só recebe (o que foi mexido aqui não vale)
      const meu = online.token ? marcarLocais(local, syncMeta?.flat || null, agora, online.nome || "") : {};
      const junto = juntar(flatRemoto, meu, agora);
      if (online.token && JSON.stringify(junto) !== JSON.stringify(flatRemoto)) {
        const ok = await gravarRemoto(online.token, online.senha, { v: 2, em: new Date(agora).toISOString(), flat: junto }, remoto.sha);
        if (!ok) continue; // outro computador gravou ao mesmo tempo: lê de novo e junta
        await statusOnline({ enviado: agora });
      }
      // você mexeu em algo enquanto sincronizava? não sobrescreve: sincroniza de novo
      if (JSON.stringify(await chrome.storage.local.get(CHAVES_COMP)) !== JSON.stringify(local)) { syncDeNovo = true; return; }
      const d = desachatar(junto), novo = {};
      for (const k of CHAVES_COMP) if (k === "config" ? d.config && JSON.stringify(d.config) !== JSON.stringify(local.config) : JSON.stringify(d[k]) !== JSON.stringify(local[k] ?? (k === "dispensados" || k === "aprendidos" ? [] : {}))) novo[k] = d[k];
      aplicadoEm = Date.now();
      await chrome.storage.local.set({ ...novo, syncMeta: { flat: junto, em: agora }, somenteLeitura: !online.token, compartilhadoEm: remoto.dados?.em || null });
      if (novo.config) await agendar();
      await statusOnline({ erro: "", lido: agora, versaoDe: remoto.dados?.em || null });
      return;
    }
    await statusOnline({ erro: "muitos computadores gravando ao mesmo tempo, tento de novo em 1 min" });
  } catch (e) { await statusOnline({ erro: String(e.message || e), lido: Date.now() }); }
  finally { syncRodando = false; if (syncDeNovo) { syncDeNovo = false; setTimeout(() => syncar(), 500); } }
}
let envioT = null;
// Yago 18/12: sincroniza a cada 5 minutos (e logo depois de uma alteração sua, para os outros verem e o aviso de conflito funcionar)
async function syncarSeHora() {
  const { syncMeta } = await chrome.storage.local.get("syncMeta");
  if (!syncMeta?.em || Date.now() - syncMeta.em >= 5 * 60000 - 5000) await syncar();
}
// antes de você alterar: alguém mexeu nesses itens depois da última sincronização daqui?
async function checarConflito(chaves) {
  const { online, syncMeta } = await chrome.storage.local.get(["online", "syncMeta"]);
  if (!online?.token || !online?.senha) return [];
  const remoto = await lerRemoto(online.token, online.senha);
  const rf = remoto.dados?.flat || {}, mf = syncMeta?.flat || {};
  return chaves.map((k) => ({ k, r: rf[k], m: mf[k] })).filter(({ r, m }) => r && r.t > (m?.t ?? -1) && r.t > 0)
    .map(({ k, r }) => ({ k, t: r.t, por: r.por || "", apagado: r.v == null }));
}
chrome.storage.onChanged.addListener((m) => {
  if ("online" in m || (CHAVES_COMP.some((k) => k in m) && Date.now() - aplicadoEm > 1500)) { clearTimeout(envioT); envioT = setTimeout(() => syncar(), 2000); }
});

// ---------------- Registros compartilhados ----------------
// O computador principal grava compartilhado.json dentro da pasta da extensão (que fica no Google Drive).
// Nos outros computadores (sem a marca "mestre"), a extensão lê esse arquivo a cada minuto e fica só para visualizar.
async function lerCompartilhado() {
  try {
    const { mestre, compartilhadoEm } = await chrome.storage.local.get(["mestre", "compartilhadoEm"]);
    if (mestre) return;
    const r = await fetch(chrome.runtime.getURL("compartilhado.json") + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    if (!j?.em || j.em === compartilhadoEm) return;
    const { config: atual } = await chrome.storage.local.get("config");
    await chrome.storage.local.set({ somenteLeitura: true, compartilhadoEm: j.em, dispensados: j.dispensados || [], motivos: j.motivos || {}, aprendidos: j.aprendidos || [], config: j.config || atual, trocasPlaca: j.trocasPlaca || {}, statusCli: j.statusCli || {}, enguicos: j.enguicos || {}, cliAprendidos: j.cliAprendidos || {} });
    if (JSON.stringify(j.config || atual) !== JSON.stringify(atual)) await agendar();
  } catch {}
}

async function coletar(nome) {
  if (ocupado[nome]) return;
  ocupado[nome] = true;
  try {
    if (nome === "veiculos") {
      const [v, p] = await Promise.all([lerGrade("veiculos"), lerGrade("pendentes")]);
      const { rastros } = await chrome.storage.local.get("rastros");
      const { velocidades } = await chrome.storage.local.get("velocidades");
      await chrome.storage.local.set({ rastros: atualizarRastros(rastros, v, new Date(), (await cfg()).empresa), velocidades: registrarVelocidades(velocidades, v, (await cfg()).empresa) });
      await salvar({ veiculos: v, pendentes: p }, ["veiculos", "pendentes"]);
    } else if (nome === "historico") {
      await salvar({ historico: await lerGrade("historico") }, ["historico"]);
    } else if (nome === "mapa") {
      const mapa = await lerMapa();
      try { await infoClientes(mapa); } catch (e) { await registrarErro("entregas", String(e.message || e)); }
      await salvar({ mapa }, ["mapa"]);
      try { await atualizarEntregas(mapa); } catch (e) { await registrarErro("entregas", String(e.message || e)); }
      lerNotasPrioritarias(true).catch(() => {}); // a cada leitura do mapa (10 min), se houver aba do IntegraNog
      chrome.storage.local.get("chamados").then(({ chamados }) => { if (!chamados?.lidoEm || Date.now() - chamados.lidoEm > 3 * 3600000) coletar("chamados"); });
    } else if (nome === "chamados") {
      try { await lerChamados(); } catch (e) { const { chamados = {} } = await chrome.storage.local.get("chamados"); await chrome.storage.local.set({ chamados: { ...chamados, erro: String(e.message || e), tentouEm: Date.now() } }); throw e; }
    } else if (nome === "notas") {
      await lerNotasPrioritarias();
    } else if (nome === "noticias") {
      await salvar({ posts: await noticiasComCompartilhamento() }, ["noticias"]);
    }
  } catch (e) {
    await registrarErro(nome, String(e.message || e));
  } finally {
    ocupado[nome] = false;
  }
}

async function salvar(novo, nomes) {
  const { brutos = {}, erros = {}, coletas = {} } = await chrome.storage.local.get(["brutos", "erros", "coletas"]);
  const agora = new Date().toLocaleTimeString("pt-BR");
  for (const n of nomes) { delete erros[n]; coletas[n] = agora; }
  Object.assign(brutos, novo);
  await chrome.storage.local.set({ brutos, erros, coletas });
  await avisar(brutos);
}

async function registrarErro(nome, msg) {
  const { erros = {} } = await chrome.storage.local.get("erros");
  erros[nome] = `${new Date().toLocaleTimeString("pt-BR")} ${msg}`;
  await chrome.storage.local.set({ erros });
  chrome.action.setBadgeText({ text: "!" });
  chrome.action.setBadgeBackgroundColor({ color: "#f5a524" });
}

// Ícone com o número de perigos abertos + aviso do Windows quando aparece um perigo novo.
async function avisar(brutos) {
  const { dispensados = [], avisados = [], rastros, aprendidos = [], trocasPlaca, entregas } = await chrome.storage.local.get(["dispensados", "avisados", "rastros", "aprendidos", "trocasPlaca", "entregas"]);
  brutos = { ...brutos, rastros, aprendidos, trocas: trocasPlaca, entregas };
  const c = await cfg();
  const est = montarEstado(brutos, new Set(dispensados), c, new Date(), CERCAS);
  const abertos = est.perigo.filter((a) => !a.dispensado);
  chrome.action.setBadgeText({ text: abertos.length ? String(abertos.length) : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#e5484d" });
  const ja = new Set(avisados);
  for (const a of abertos) {
    if (ja.has(a.id)) continue;
    ja.add(a.id);
    chrome.notifications.create(a.id, { type: "basic", iconUrl: "icone.png", title: `⚠️ ${a.veiculo} — perigo`, message: `${a.hora} ${a.evento}`, priority: 2 });
  }
  await chrome.storage.local.set({ avisados: [...ja].slice(-500) });
}
chrome.notifications.onClicked.addListener(() => abrirPainel());

// ---------------- Unitrac (pela aba que você já usa) ----------------
const LOGIN = "Faça login no Unitrac numa aba da janela principal do Chrome (sessão expirada)";
const SEM_ABA = "Deixe uma aba do Unitrac aberta e logada na janela principal do Chrome";

// Escolhe uma aba do Unitrac numa janela normal (não anônima), sem mudar nada nela.
async function abaUnitrac() {
  const abas = await chrome.tabs.query({ url: "https://www2.portalunitrac.com/*" });
  const ok = [];
  for (const t of abas) {
    if (t.incognito || t.discarded) continue;
    try { const w = await chrome.windows.get(t.windowId); if (w.type !== "normal") continue; } catch { continue; }
    ok.push(t);
  }
  if (!ok.length) throw new Error(SEM_ABA);
  const logadas = ok.filter((t) => !/unitrac_login|sessaofinalizada/.test(t.url));
  if (!logadas.length) throw new Error(LOGIN);
  // Prefere a aba do mapa/menu, mas testa cada uma: uma aba com página de erro do Chrome (queda de internet) é pulada.
  logadas.sort((a, b) => /mapa_acompanhamento|menu_principal/.test(b.url) - /mapa_acompanhamento|menu_principal/.test(a.url) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  for (const t of logadas) {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", func: () => !!document.body && document.readyState !== "loading" });
      if (r?.result) return t.id;
    } catch {}
  }
  throw new Error(ABA_ERRO);
}
const ABA_ERRO = "A aba do Unitrac está mostrando página de erro (internet caiu ou o site não respondeu). Atualize a aba do Unitrac (F5)";

// Roda DENTRO da aba do Unitrac. Usa um quadro invisível (iframe) por grade, então a sua tela não muda.
async function UNITRAC(nome, empresa) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const BASE = location.origin + "/unitrac";
  const G = (window.__nogmix = window.__nogmix || {});
  const ehLogin = (u) => /unitrac_login|sessaofinalizada/.test(u || "");

  function quadro() {
    let f = G[nome];
    if (f && f.isConnected) return f;
    f = document.createElement("iframe");
    f.setAttribute("aria-hidden", "true");
    f.tabIndex = -1;
    f.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden;pointer-events:none";
    (document.body || document.documentElement).appendChild(f);
    G[nome] = f;
    return f;
  }
  const carregou = (f, ms = 45000) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("o Unitrac demorou demais")), ms);
    f.addEventListener("load", () => { clearTimeout(t); res(); }, { once: true });
  });
  const urlDe = (f) => { try { return f.contentWindow.location.href; } catch { return ""; } };
  async function ir(f, url) {
    const p = carregou(f); f.src = url; await p;
    try { f.contentWindow.HTMLMediaElement.prototype.play = () => Promise.resolve(); } catch {} // sem sons do quadro
    const u = urlDe(f);
    if (!u || u === "about:blank") throw new Error("o Unitrac não deixou abrir a página por dentro (bloqueio de quadro)");
    if (ehLogin(u)) throw new Error("login");
  }
  async function esperarUrl(f, trecho, ms) {
    const fim = Date.now() + ms;
    while (Date.now() < fim) {
      const u = urlDe(f);
      if (ehLogin(u)) throw new Error("login");
      if (u.includes(trecho) && f.contentDocument?.readyState === "complete") return true;
      await sleep(400);
    }
    return false;
  }
  const ok = (f) => setTimeout(() => f.contentWindow.scBtnFn_sys_format_ok && f.contentWindow.scBtnFn_sys_format_ok(), 10);

  async function abrir(f) {
    if (nome === "veiculos") {
      await ir(f, BASE + "/unitrac_monitorar_filtro/");
      ok(f);
      if (!(await esperarUrl(f, "monitorarveiculo_consulta", 30000))) throw new Error("não abriu Monitorar Veículos");
    } else if (nome === "pendentes") {
      await ir(f, BASE + "/unitrac_alerta_consulta/");
    } else {
      await ir(f, BASE + "/unitrac_alertasregistrados_filtro/");
      f.contentDocument.querySelector('input[name=tipoperiodo][value="1"]')?.click(); // "Hoje"
      await sleep(800);
      let pronto = false;
      for (let i = 0; i < 3 && !pronto; i++) { ok(f); pronto = await esperarUrl(f, "alertasregistrados_consulta", 12000); }
      if (!pronto) throw new Error("não abriu Alertas Registrados");
    }
  }

  async function ler(f) {
    const doc = f.contentDocument;
    const form = doc && [...doc.forms].find((x) => x.elements.nmgp_quant_linhas && x.elements.script_case_init);
    if (!form) return { erro: "sem_formulario" };
    const init = form.elements.script_case_init.value, url = form.action;
    const post = async (p) => {
      const r = await fetch(url, { method: "POST", body: new URLSearchParams({ ...p, script_case_init: init }), credentials: "include" });
      const t = await r.text();
      if (!/scGrid/.test(t) && (/type="password"/.test(t) || /sessaofinalizada|sess[aã]o de navega[cç][aã]o expirou/i.test(t))) return null;
      return new DOMParser().parseFromString(t, "text/html");
    };
    let campo = "EMPRESA";
    const sel = doc.querySelector("select[name=nmgp_fast_search]");
    if (sel) { const o = [...sel.options].find((o) => o.text.trim().toUpperCase() === "EMPRESA"); if (o) campo = o.value; }
    if (!(await post({ nmgp_opcao: "fast_search", nmgp_fast_search: campo, nmgp_cond_fast_search: "qp", nmgp_arg_fast_search: empresa }))) return { erro: "login" };
    const d = await post({ nmgp_opcao: "muda_qt_linhas", nmgp_quant_linhas: "1000" });
    if (!d) return { erro: "login" };
    const hr = d.querySelector("tr.scGridLabel");
    if (!hr) return { cabecalho: [], linhas: [] };
    const limpa = (c) => (c.textContent || "").trim().replace(/\s+/g, " ");
    const cab = [...hr.children].map(limpa);
    const linhas = [...d.querySelectorAll("tr[class*=scGridField]")].map((r) => [...r.children].map(limpa)).filter((r) => r.length === cab.length);
    return { cabecalho: cab, linhas };
  }

  try {
    const f = quadro();
    const hoje = new Date().toDateString();
    const reaproveita = /consulta/.test(urlDe(f)) && !(nome === "historico" && G.dia !== hoje);
    if (!reaproveita) { await abrir(f); if (nome === "historico") G.dia = hoje; }
    let r = await ler(f);
    if (r.erro && reaproveita) { await abrir(f); r = await ler(f); }
    return r;
  } catch (e) {
    return { erro: e.message === "login" ? "login" : String(e.message || e) };
  }
}

async function lerGrade(nome) {
  const c = await cfg();
  const tabId = await abaUnitrac();
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: UNITRAC, args: [nome, c.empresa] });
  const r = res?.result;
  if (!r) throw new Error("sem resposta da aba do Unitrac");
  if (r.erro === "login") throw new Error(LOGIN);
  if (r.erro) throw new Error(`${nome}: ${r.erro}`);
  return r;
}

// ---------------- X / Notícias (documento oculto da extensão, sem aba) ----------------
async function documentoOculto() {
  const url = chrome.runtime.getURL("oculto.html");
  const existe = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
  if (existe.length) return;
  try {
    await chrome.offscreen.createDocument({ url: "oculto.html", reasons: ["DOM_PARSER"], justification: "Ler as últimas postagens dos perfis do X" });
  } catch (e) { if (!/single offscreen|already/i.test(String(e))) throw e; }
}

// Yago 21/12: os outros computadores não entram no X. Quem está logado no X (e tem token) publica as notícias
// criptografadas no GitHub; quem não consegue ler o X recebe de lá (só com a senha do compartilhamento).
async function noticiasComCompartilhamento() {
  const { online = {}, noticiasPub = {} } = await chrome.storage.local.get(["online", "noticiasPub"]);
  let posts = null, erroX = null;
  // aba do X aberta (anônima ou não): tenta sempre. Sem aba e sem login: o modo oculto só tenta a cada 30 min.
  const abasX = await chrome.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] });
  noticiasPub.abasX = abasX.length; noticiasPub.abasAnon = abasX.filter((t) => t.incognito).length;
  noticiasPub.abasDescartadas = abasX.filter((t) => t.discarded).length;
  noticiasPub.anonPermitido = await chrome.extension.isAllowedIncognitoAccess();
  if (abasX.length || !(noticiasPub.falhouX && Date.now() - noticiasPub.falhouX < 30 * 60000)) {
    noticiasPub.tentouX = Date.now();
    try { posts = await lerNoticias(); noticiasPub.falhouX = 0; noticiasPub.erroX = ""; } catch (e) { erroX = e; noticiasPub.falhouX = Date.now(); noticiasPub.erroX = String(e.message || e); }
  }
  if (posts?.length) {
    const ids = posts.map((p) => p.id).sort().join(",");
    if (online.token && online.senha && ids !== noticiasPub.ids && Date.now() - (noticiasPub.em || 0) > 4 * 60000) {
      try { if (await publicarNoticias(online.token, online.senha, posts, online.nome || "")) Object.assign(noticiasPub, { ids, em: Date.now() }); }
      catch (e) { noticiasPub.erroPub = String(e.message || e); }
    }
    noticiasPub.fonte = "X";
    await chrome.storage.local.set({ noticiasPub });
    return posts;
  }
  if (online.senha) {
    const d = await lerNoticiasOnline(online.senha).catch((e) => { throw new Error("notícias: " + (e.message || e)); });
    if (d?.posts) {
      Object.assign(noticiasPub, { fonte: "compartilhado", recebidoDe: d.por || "", recebidoEm: d.em });
      await chrome.storage.local.set({ noticiasPub });
      return d.posts;
    }
  }
  noticiasPub.fonte = "";
  await chrome.storage.local.set({ noticiasPub });
  throw erroX || new Error("Sem notícias: entre no X neste Chrome, ou coloque a senha do Compartilhamento online para receber do computador logado no X");
}

// Lê o X DENTRO de uma aba do x.com já aberta (inclusive janela anônima, Yago 21/12): usa o login daquela aba.
// Função autocontida (vai para a aba pelo chrome.scripting).
async function LER_X_ABA(contas) {
  function midiasDaPagina(t) {
    const h = t.replace(/\\+"/g, '"').replace(/\\+\//g, "/").replace(/\x5cu0026|&amp;/g, "&");
    const mapa = {}, vistos = new Set();
    const rx = /"media_url_https":"(https:\/\/pbs\.twimg\.com\/[^"]+)"/g;
    let m;
    while ((m = rx.exec(h))) {
      const img = m[1];
      const antes = h.slice(Math.max(0, m.index - 800), m.index);
      const ids = [...antes.matchAll(/"expanded_url":"https:\/\/(?:x|twitter)\.com\/[^/]+\/status\/(\d+)\/(?:photo|video)/g)];
      if (!ids.length) continue;
      const id = ids[ids.length - 1][1];
      if (vistos.has(id + img)) continue;
      vistos.add(id + img);
      const resto = h.slice(m.index, m.index + 4000);
      const prox = resto.indexOf('"media_url_https"', 20);
      const bloco = prox > 0 ? resto.slice(0, prox) : resto;
      const tipo = (bloco.match(/"type":"(photo|video|animated_gif)"/) || [])[1] || "photo";
      const lista = (mapa[id] = mapa[id] || []);
      if (lista.length >= 4) continue;
      if (tipo === "photo") { lista.push({ tipo: "foto", src: img + "?name=medium", grande: img + "?name=large" }); continue; }
      const mp4 = [...bloco.matchAll(/"bitrate":(\d+),"content_type":"video\/mp4","url":"([^"]+)"/g)].map((x) => [+x[1], x[2]]).sort((p, q) => p[0] - q[0]);
      const esc = mp4.filter((x) => x[0] <= 1200000).pop() || mp4[0];
      lista.push({ tipo: "video", poster: img, src: esc ? esc[1] : "" });
    }
    return mapa;
  }
  async function lerX(contas) {
    const out = [], erros = [];
    for (const conta of contas) {
      try {
        const resp = await fetch("https://x.com/" + conta, { credentials: "include" });
        if (!resp.ok) { erros.push(conta + " (HTTP " + resp.status + ")"); continue; }
        const t = await resp.text();
        const d = new DOMParser().parseFromString(t, "text/html");
        const midias = midiasDaPagina(t);
        for (const a of d.querySelectorAll("article")) {
          const links = [...a.querySelectorAll('a[href*="/status/"]')].map((x) => x.getAttribute("href"));
          const st = links.map((h) => h.match(/^(?:https:\/\/x\.com)?\/([^/]+)\/status\/(\d+)/)).find((m) => m && m[1].toLowerCase() === conta.toLowerCase());
          if (!st) continue;
          const html = a.innerHTML, ts = +((html.match(/"timestamp":(\d{12,})/) || [])[1] || 0);
          a.querySelectorAll("script").forEach((s) => { if (!/formatRelativePastTimestamp/.test(s.textContent)) s.remove(); });
          let txt = a.textContent || "";
          const i = txt.indexOf("formatRelativePastTimestamp");
          if (i >= 0) txt = txt.slice(txt.indexOf("});", i) + 3);
          txt = txt.replace(/Mostrar mais[\d.,\s]*(mil)?\s*$/i, "").trim();
          out.push({ id: st[2], conta, ts: ts || Number((BigInt(st[2]) >> 22n) + 1288834974657n), texto: txt,
            url: `https://x.com/${conta}/status/${st[2]}`, video: links.some((h) => /\/video\//.test(h)) || !!a.querySelector("video"),
            foto: links.some((h) => /\/photo\//.test(h)), midias: midias[st[2]] || [] });
        }
        if (!d.querySelector("article")) erros.push(conta);
      } catch (e) { erros.push(conta + " (" + (e.message || e) + ")"); }
      await new Promise((r) => setTimeout(r, 800));
    }
    return { posts: out, erros };
  }
  return lerX(contas);
}

async function lerNoticias() {
  const c = await cfg();
  const contas = c.contas.split(/[,\s]+/).map((x) => x.replace(/^@/, "")).filter(Boolean);
  // 1º: uma aba do x.com aberta (de preferência a anônima, onde você entrou no X)
  // A "Economia de memória" do Chrome descarta abas paradas (a aba anônima do X some para a extensão, Yago 21/12 13:50):
  // aba descartada é recarregada no lugar (não abre aba nova) e esperamos ela carregar.
  const abas = (await chrome.tabs.query({ url: ["https://x.com/*", "https://twitter.com/*"] })).sort((a, b) => b.incognito - a.incognito || a.discarded - b.discarded);
  let falhaAba = "";
  const comPrazo = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  for (let t of abas.slice(0, 2)) {
    try {
      if (t.discarded || t.status !== "complete") {
        if (t.discarded) await chrome.tabs.reload(t.id);
        const fim = Date.now() + 25000;
        while (Date.now() < fim) { await new Promise((r) => setTimeout(r, 1000)); t = await chrome.tabs.get(t.id); if (t.status === "complete" && !t.discarded) break; }
      }
      const [res] = await comPrazo(chrome.scripting.executeScript({ target: { tabId: t.id }, func: LER_X_ABA, args: [contas] }), 90000, "a aba do X não respondeu");
      const r = res?.result;
      if (r && r.erros.length < contas.length && r.posts.length) return r.posts;
      falhaAba = `a aba do X${t.incognito ? " anônima" : ""} não mostrou postagens (está logada?)${r?.erros?.length ? " · falhas: " + r.erros.slice(0, 3).join(", ") : ""}`;
    } catch (e) { falhaAba = "não consegui ler a aba do X: " + (e.message || e); }
  }
  await documentoOculto();
  const r = await chrome.runtime.sendMessage({ tipo: "lerX", contas });
  if (!r) throw new Error("não consegui ler o X");
  if (r.erros.length === contas.length) throw new Error(falhaAba || "X sem postagens: deixe uma aba do X aberta e logada (pode ser na janela anônima, com a extensão permitida no modo anônimo)");
  return r.posts;
}

// ---------------- Mapa do Acompanhamento de Serviço: clientes (bolinhas), STOPs e cercas ----------------
// Mesmos dados que o mapa do Acompanhamento de Serviço usa (datalayer do Unitrac). Somente leitura.
const DL = "https://datalayer.portalunitrac.com";
const tags = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
const campo = (bloco, t) => { const m = bloco.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/&amp;/g, "&").trim() : ""; };
const dataBR = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} 00:00:00`;

// Lista de veículos (código interno) da tela Acompanhamento de Serviço, lida num quadro invisível da sua aba do Unitrac.
async function IDS_VEICULOS() {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:600px;border:0;visibility:hidden";
  document.body.appendChild(f);
  try {
    f.src = location.origin + "/unitrac/unitrac_menu_principal2/unitrac_menu_principal2_form_php.php?sc_item_menu=item_198&sc_apl_menu=acompanhamento_alvo_servico_filtro&sc_apl_link=%2Funitrac%2F&sc_usa_grupo=";
    const fim = Date.now() + 40000;
    while (Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 500));
      let d; try { d = f.contentDocument; } catch { d = null; }
      if (!d) continue;
      if (/unitrac_login|sessaofinalizada/.test(d.location.href)) return { erro: "login" };
      const sel = d.querySelector("[name^=veiculos_orig]");
      if (sel && sel.options.length) return { lista: [...sel.options].map((o) => [o.value, o.text]) };
    }
    return { erro: "não abriu o Acompanhamento de Serviço" };
  } finally { f.remove(); }
}

async function idsVeiculos(c) {
  const { idsCache2 } = await chrome.storage.local.get("idsCache2");
  if (idsCache2 && Date.now() - idsCache2.em < 3600000 && idsCache2.lista.length) return idsCache2.lista;
  const tabId = await abaUnitrac();
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: IDS_VEICULOS });
  const r = res?.result;
  if (!r || r.erro) throw new Error(r?.erro === "login" ? LOGIN : "veículos do Acompanhamento: " + (r?.erro || "sem resposta"));
  // "NOGMIX - PADRÃO - NOGMIX - TUO-4G05 - TUO-4G05 (15/12/2026 13:13:01)"
  const lista = r.lista.map(([id, txt]) => {
    const partes = txt.replace(/\s*\([^)]*\)\s*$/, "").split(" - ");
    return { id, empresa: partes[0] || "", grupo: partes.slice(1, 3).join(" - "), placa: partes[partes.length - 1] || "", ident: partes[partes.length - 2] || "" };
  }).filter((v) => semAcentoBg(v.empresa).includes(semAcentoBg(c.empresa)) || /LP ALIMENTOS/.test(semAcentoBg(v.empresa)));
  await chrome.storage.local.set({ idsCache2: { em: Date.now(), lista } });
  return lista;
}
const semAcentoBg = (t) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

// Roda DENTRO da aba do Unitrac (mesma origem do mapa): baixa clientes, STOPs, rastros e cercas do datalayer.
async function MAPA_DADOS(veics, codUsuario, p4, p5, codigosCercas, pontosConhecidos = []) {
  const DL = "https://datalayer.portalunitrac.com";
  const tags = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
  const campo = (b, t) => { const m = b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/&amp;/g, "&").trim() : ""; };
  const decodificar = (s) => { // polyline do Google -> [[lat, lon]], guardando um ponto a cada ~130 m
    const pts = []; let i = 0, lat = 0, lon = 0, ult = null;
    while (i < s.length) {
      for (const k of [0, 1]) { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32 && i < s.length); const d = r & 1 ? ~(r >> 1) : r >> 1; if (k) lon += d; else lat += d; }
      const p = [lat / 1e5, lon / 1e5];
      if (!ult || Math.abs(p[0] - ult[0]) + Math.abs(p[1] - ult[1]) > 0.0012) { pts.push(p); ult = p; }
    }
    return pts;
  };
  const out = { clientes: [], stops: {}, rastros: {}, poligonos: [], erros: 0 };
  const agoraP = new Date(), horasHoje = Math.max(1, Math.ceil((agoraP - new Date(agoraP.toDateString())) / 3600000)); // rastro só de hoje
  const xml = await (await fetch(`${DL}/servicos?p1=${veics.map((v) => v.id).join(",")}&p2=${encodeURIComponent(codUsuario)}&p3=0&p4=${encodeURIComponent(p4)}&p5=${encodeURIComponent(p5)}`)).text();
  out.clientes = tags(xml, "marker").map((m) => ({ veicId: campo(m, "c0"), veiculo: campo(m, "c1"), codigo: campo(m, "c10"), nome: campo(m, "c11"),
    lat: +campo(m, "c12"), lon: +campo(m, "c13"), raio: +campo(m, "c14") || 100, situacao: campo(m, "c16"), c15: campo(m, "c15"), c18: campo(m, "c18") })).filter((x) => x.codigo && x.lat);
  const comCliente = new Set(out.clientes.map((c) => c.veicId));
  const alvo = veics.filter((v) => !/SECUND/i.test(v.grupo) && (/NOGMIX/i.test(v.empresa) || comCliente.has(v.id)));
  for (let i = 0; i < alvo.length; i += 6) {
    await Promise.all(alvo.slice(i, i + 6).map(async (v) => {
      try {
        const x = await (await fetch(`${DL}/stops/${v.id}/24`)).text();
        out.stops[v.id] = tags(x, "item").map((it) => ({ data: campo(it, "data"), min: +campo(it, "tempoparada") || 0, lat: +campo(it, "latitude"), lon: +campo(it, "longitude") })).filter((s) => s.data && s.lat);
        if (comCliente.has(v.id)) {
          const r = await (await fetch(`${DL}/rastro/${v.id}/${horasHoje}`)).text();
          const pl = tags(r, "polyline").join("");
          if (pl) out.rastros[v.id] = decodificar(pl.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"));
        }
      } catch { out.erros++; }
    }));
  }
  // endereço dos clientes (cadastro do ponto no Unitrac: rua, número, bairro, cidade, CEP). Só os que ainda não temos.
  out.enderecos = {};
  try {
    const ja = new Set(pontosConhecidos), faltam = [...new Set(out.clientes.map((c) => c.c18).filter((x) => x && !ja.has(x)))];
    for (let i = 0; i < faltam.length; i += 80) {
      const b = await (await fetch(`/unitrac/unitrac_pontointeresse_xml/unitrac_pontointeresse_xml.php?p1=${faltam.slice(i, i + 80).join(",")}&p2=${encodeURIComponent(codUsuario)}&p3=0`, { credentials: "include" })).arrayBuffer();
      const x = new TextDecoder("iso-8859-1").decode(b);
      for (const m of tags(x, "marker")) {
        const num = campo(m, "numero").replace(/^0+(?=\d)/, "").trim();
        const cep = campo(m, "cep").replace(/\D/g, "");
        const partes = [campo(m, "endereco"), num && num !== "0" ? num : "S/N", campo(m, "bairro"), campo(m, "municipio")].filter(Boolean);
        out.enderecos[campo(m, "codigo")] = partes.join(", ") + (cep ? ". CEP " + cep : "");
      }
    }
  } catch {}
  if (codigosCercas) {
    try {
      const px = await (await fetch(DL + "/areas", { method: "POST", body: new URLSearchParams({ a: codigosCercas }) })).text();
      out.poligonos = tags(px, "poly").map((p) => ({ codigo: campo(p, "c").replace("AI_", ""), grupo: campo(p, "g"), nome: campo(p, "n"),
        pontos: campo(p, "p").split(";").filter(Boolean).map((s) => s.split(",").map(Number)) })).filter((p) => p.pontos.length >= 3);
    } catch {}
  }
  return out;
}

async function lerMapa() {
  const c = await cfg();
  const veics = await idsVeiculos(c);
  if (!veics.length) throw new Error("nenhum veículo no Acompanhamento de Serviço");
  const hoje = new Date(), amanha = new Date(Date.now() + 86400000);
  const { poligonos } = await chrome.storage.local.get("poligonos");
  const precisaCercas = !(poligonos && Date.now() - poligonos.em < 86400000 && poligonos.lista.length);
  const tabId = await abaUnitrac();
  let { enderecos = {} } = await chrome.storage.local.get("enderecos");
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: MAPA_DADOS,
    args: [veics, c.codUsuario, dataBR(hoje), dataBR(amanha), precisaCercas ? CERCAS_INFO.map((x) => x[0]).join(",") : "", Object.keys(enderecos)] });
  const r = res?.result;
  if (!r) throw new Error("sem resposta da aba do Unitrac (mapa)");
  if (r.enderecos && Object.keys(r.enderecos).length) {
    enderecos = { ...enderecos, ...r.enderecos };
    const ks = Object.keys(enderecos); if (ks.length > 6000) for (const k of ks.slice(0, ks.length - 6000)) delete enderecos[k];
    await chrome.storage.local.set({ enderecos });
  }
  for (const cl of r.clientes) if (enderecos[cl.c18]) cl.endereco = enderecos[cl.c18];
  let lista = poligonos?.lista || [];
  if (precisaCercas && r.poligonos.length) { lista = r.poligonos; await chrome.storage.local.set({ poligonos: { em: Date.now(), lista } }); }
  const mapa = { em: Date.now(), veiculos: veics, clientes: r.clientes, stops: r.stops, rastros: r.rastros, poligonos: lista };
  mapa.rotasTrecho = await rotasDosTrechos(mapa);
  return mapa;
}

// Caminho pelas ruas de cada trecho suspeito (cliente -> próximo cliente ou -> base), com alternativas (OSRM, serviço
// público e gratuito). Só vão as coordenadas de início e fim do trecho (sem nomes). Guardado durante o dia.
function decodificarPolyline(s, passo = 0) {
  const pts = []; let i = 0, lat = 0, lon = 0, ult = null;
  while (i < s.length) {
    for (const k of [0, 1]) { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32 && i < s.length); const d = r & 1 ? ~(r >> 1) : r >> 1; if (k) lon += d; else lat += d; }
    const p = [lat / 1e5, lon / 1e5];
    if (!ult || Math.abs(p[0] - ult[0]) + Math.abs(p[1] - ult[1]) > passo) { pts.push(p); ult = p; }
  }
  return pts;
}
// mapa das facções (público), baixado 1x por semana
async function comunidades() {
  const { comunidades: c } = await chrome.storage.local.get("comunidades");
  if (c?.lista?.length && Date.now() - c.em < 7 * 86400000) return c.lista;
  try {
    const lista = lerKmlComunidades(await (await fetch(KML_FACCOES)).text());
    if (lista.length > 100) { const em = Date.now(); await chrome.storage.local.set({ comunidades: { em, lista }, comunidadesEm: em }); return lista; }
  } catch (e) { await registrarErro("comunidades", String(e.message || e)); }
  return c?.lista || [];
}
async function rotasDosTrechos(mapa) {
  const dia = new Date().toDateString();
  let { rotasTrecho } = await chrome.storage.local.get("rotasTrecho");
  if (rotasTrecho?.dia !== dia) rotasTrecho = { dia, rotas: {} };
  const ctx = { ...contextoMapa(mapa, new Date()), comunidades: await comunidades() };
  const pedidos = new Map();
  for (const v of mapa.veiculos) {
    if (/SECUND/i.test(v.grupo) || !mapa.rastros?.[v.id]) continue;
    const clis = mapa.clientes.filter((c) => c.veicId === v.id);
    if (!clis.length) continue;
    for (const t of trechosDoVeiculo(clis, mapa.stops?.[v.id] || [], mapa.rastros[v.id], ctx)) if (t.chave && !rotasTrecho.rotas[t.chave]) pedidos.set(t.chave, t);
  }
  let n = 0;
  for (const [chave, t] of pedidos) {
    if (n++ >= 30) break; // o resto fica para a próxima rodada
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${t.A[1]},${t.A[0]};${t.B[1]},${t.B[0]}?alternatives=3&steps=true&overview=false&geometries=polyline`;
      const j = await (await fetch(url)).json();
      if (j.code !== "Ok") continue;
      const alts = [], nomes = [];
      for (const r of j.routes) {
        const pts = [], nm = [];
        for (const lg of r.legs) for (const st of lg.steps) {
          const nome = st.ref ? (st.name ? `${st.name} (${st.ref})` : st.ref) : st.name || "";
          for (const q of decodificarPolyline(st.geometry, 0.0008)) { pts.push([+q[0].toFixed(5), +q[1].toFixed(5)]); nm.push(nome); }
        }
        alts.push(pts); nomes.push(nm);
      }
      rotasTrecho.rotas[chave] = { alts, nomes, dur: j.routes[0]?.duration };
    } catch { /* sem rota: o trecho fica para a próxima rodada */ }
    await new Promise((r) => setTimeout(r, 350));
  }
  await chrome.storage.local.set({ rotasTrecho });
  await chrome.storage.local.remove("rotasOsrm");
  return rotasTrecho.rotas;
}

// ENTREGAS: Histórico de Posições (datalayer /history, o mesmo do botão MAPA do Histórico) + Data Realização dos clientes.
// Busca só o que falta desde a última leitura. Somente leitura.
const doisD = (n) => String(n).padStart(2, "0");
const isoLocal = (d) => `${d.getFullYear()}-${doisD(d.getMonth() + 1)}-${doisD(d.getDate())} ${doisD(d.getHours())}:${doisD(d.getMinutes())}:${doisD(d.getSeconds())}`;
async function atualizarEntregas(mapa) {
  const agora = new Date(), dia0 = +new Date(agora.toDateString());
  let { posicoes, trocasPlaca } = await chrome.storage.local.get(["posicoes", "trocasPlaca"]);
  if (posicoes?.dia !== dia0) posicoes = { dia: dia0, carros: {} };
  const comTroca = aplicarTrocas(mapa, trocasPlaca, dia0);
  const prims = [...new Set([...mapa.clientes, ...comTroca.clientes].map((c) => c.veicId))].filter((id) => !String(id).startsWith("sem:"));
  // secundários (SEC / Guardian) do mesmo carro: usados quando o primário fica sem sinal
  const pb = (v) => placaBase(v.ident || v.placa, v.placa);
  posicoes.fontes = {};
  for (const id of prims) {
    const v = mapa.veiculos.find((x) => x.id === id);
    if (v) posicoes.fontes[id] = mapa.veiculos.filter((x) => x.id !== id && /SECUND|GUARDIAN/i.test(x.grupo + " " + x.ident) && pb(x) === pb(v)).map((x) => x.id);
  }
  const veics = [...new Set([...prims, ...Object.values(posicoes.fontes).flat()])];
  for (let i = 0; i < veics.length; i += 6) {
    await Promise.all(veics.slice(i, i + 6).map(async (id) => {
      const atual = posicoes.carros[id] || { pts: [] };
      const ult = atual.pts.length ? atual.pts[atual.pts.length - 1][0] : -1;
      const de = new Date(dia0 + (ult + 1) * 1000);
      const r = await fetch(`${DL}/history/${id}?p2=${encodeURIComponent(isoLocal(de))}&p3=${encodeURIComponent(isoLocal(agora))}`);
      if (!r.ok) return;
      const novos = lerHistorico(await r.text(), dia0).filter((p) => p[0] > ult);
      atual.pts = atual.pts.concat(novos);
      posicoes.carros[id] = atual;
    }));
  }
  await chrome.storage.local.set({ posicoes });
  await recalcularEntregas();
  const { erros = {} } = await chrome.storage.local.get("erros");
  if (erros.entregas) { delete erros.entregas; await chrome.storage.local.set({ erros }); }
}

// Rota, nota e Data Realização de cada cliente (card do cliente no mapa). Rota: 1x por cliente; realização: até sair.
async function infoClientes(mapa) {
  const dia0 = +new Date(new Date().toDateString());
  let { infoCli } = await chrome.storage.local.get("infoCli");
  if (infoCli?.dia !== dia0) infoCli = { dia: dia0, por: {} };
  const falta = (mapa.clientes || []).filter((c) => c.c15 && (!infoCli.por[c.c15] || (!/PENDENTE/i.test(c.situacao) && !infoCli.por[c.c15].real)));
  for (let i = 0; i < falta.length; i += 8) {
    await Promise.all(falta.slice(i, i + 8).map(async (c) => {
      try {
        const h = await (await fetch(`${DL}/infowindow/${c.c15}/2`)).text();
        const real = campoInfo(h, "Data Realiza");
        infoCli.por[c.c15] = { rota: campoInfo(h, "Rota"), doc: campoInfo(h, "Documento"), real: dataGps(real) ? real : "" };
      } catch {}
    }));
  }
  for (const c of mapa.clientes || []) { const x = infoCli.por[c.c15]; if (x) { c.rota = x.rota; c.doc = x.doc; c.realTxt = x.real; } }
  await chrome.storage.local.set({ infoCli });
}

// recalcula a aba Entregas (também quando você troca uma placa ou escreve uma obs)
async function recalcularEntregas() {
  const { brutos, posicoes, trocasPlaca, statusCli, cliAprendidos, enguicos } = await chrome.storage.local.get(["brutos", "posicoes", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos"]);
  if (!brutos?.mapa) return;
  const entregas = montarEntregas(brutos.mapa, posicoes, { trocas: trocasPlaca, status: statusCli, cliAprendidos, enguicos }, new Date());
  await chrome.storage.local.set({ entregas });
  await atualizarAtencao(brutos, posicoes);
}
// Pontos de atenção: paradas de 3+ min dentro dos círculos (+ aviso na tela para informar os entregadores)
async function atualizarAtencao(brutos, posicoes) {
  const { pontosAtencao = {}, atencaoEventos = {}, atencaoNomes = {}, atencaoAvisados = [] } = await chrome.storage.local.get(["pontosAtencao", "atencaoEventos", "atencaoNomes", "atencaoAvisados"]);
  const novos = detectarAtencao(posicoes, brutos?.mapa?.veiculos || [], pontosAtencao, new Date(), brutos?.mapa?.poligonos || []);
  // via expressa pelo OSRM (só coordenadas; guardado por ponto): parada curta ali = engarrafamento
  const { viaPerto = {} } = await chrome.storage.local.get("viaPerto");
  for (const [k, e] of Object.entries(novos)) {
    if (atencaoNomes[k] || e.lat == null) continue;
    const ck = `${e.lat.toFixed(4)},${e.lon.toFixed(4)}`;
    if (!(ck in viaPerto)) {
      try {
        const j = await (await fetch(`https://router.project-osrm.org/nearest/v1/driving/${e.lon},${e.lat}?number=3`)).json();
        viaPerto[ck] = (j.waypoints || []).filter((w) => w.distance < 60).map((w) => w.name).join(" | ");
      } catch { continue; }
    }
    if (VIA_EXPRESSA.test(viaPerto[ck] || "") && e.min < 30) delete novos[k];
  }
  const ks = Object.keys(viaPerto); if (ks.length > 3000) for (const k of ks.slice(0, ks.length - 3000)) delete viaPerto[k];
  await chrome.storage.local.set({ viaPerto });
  const todos = juntarEventos(atencaoEventos, novos, new Date(), atencaoNomes);
  // ponto apagado: some com os eventos dele que ainda não têm nome
  for (const [k, e] of Object.entries(todos)) if (!pontosAtencao[e.ponto] && !atencaoNomes[k]) delete todos[k];
  await chrome.storage.local.set({ atencaoEventos: todos });
  const ja = new Set(atencaoAvisados);
  for (const [k, e] of Object.entries(novos)) {
    if (ja.has(k) || atencaoNomes[k]) continue;
    ja.add(k);
    const hora = new Date(e.ini).toTimeString().slice(0, 5);
    chrome.notifications.create("atencao:" + k, { type: "basic", iconUrl: "icone.png", title: `👁 ${e.placa} parou no ponto de atenção`, message: `${pontosAtencao[e.ponto]?.nome || "ponto"} · desde ${hora} (${e.min} min). Informe os entregadores na aba Pontos de atenção.`, priority: 2 });
  }
  await chrome.storage.local.set({ atencaoAvisados: [...ja].slice(-500) });
}
let recalcT = null;
chrome.storage.onChanged.addListener((m) => {
  if (["trocasPlaca", "statusCli", "cliAprendidos", "enguicos", "pontosAtencao"].some((k) => k in m)) { clearTimeout(recalcT); recalcT = setTimeout(() => recalcularEntregas().catch(() => {}), 300); }
});

// ---------------- Notas: "Paradas prioritárias" do IntegraNog (Yago 22/12) ----------------
// O IntegraNog não deixa ser aberto em quadro escondido, então a leitura é feita numa aba do IntegraNog já aberta
// (Monitoramento > Hoje, ou Histórico do dia), com o seu login. Só lê a página: não clica e não grava nada lá.
function LER_INTEGRANOG() {
  const main = document.querySelector("main");
  if (!main) return { erro: "a página do IntegraNog ainda não carregou" };
  const t = (main.innerText || "").replace(/[\u00a0\u202f]/g, " ");
  const dataInp = main.querySelector('input[type="date"]')?.value || "";
  if (/ainda não importado/i.test(t)) return { semRomaneio: true, data: dataInp, notas: [] };
  const i0 = t.indexOf("Agrupadas por carro");
  if (i0 < 0) return { erro: "não achei as Paradas prioritárias nesta página (abra Monitoramento > Hoje)", data: dataInp };
  let i1 = t.indexOf("\nCarros do dia", i0); if (i1 < 0) i1 = t.length;
  const L = t.slice(i0, i1).split("\n").map((x) => x.trim()).filter(Boolean);
  const radioTodas = [...main.querySelectorAll('[role="radio"]')].find((b) => /^Todas/.test((b.innerText || "").trim()));
  const filtro = radioTodas && radioTodas.getAttribute("aria-checked") === "false" ? "a página está filtrada (Pendentes/Entregues): clique em Todas no IntegraNog para ver tudo" : "";
  const cheg = [...main.querySelectorAll('input[aria-label="Chegada"]')].map((x) => x.value || "");
  const said = [...main.querySelectorAll('input[aria-label="Saída"]')].map((x) => x.value || "");
  const valor = (v) => Number(v.replace(/\./g, "").replace(",", "."));
  const notas = [];
  let placa = "", carga = "", alertaCarro = "";
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(l)) { placa = l; carga = ""; alertaCarro = ""; continue; }
    const mc = l.match(/^carga (\S+)/); if (mc) { carga = mc[1]; continue; }
    if (/^parada acima/i.test(l)) { alertaCarro = l; continue; }
    const mn = l.match(/^(\S+) · (\d+) notas? · R\$ ([\d.,]+)$/);
    if (!mn) continue;
    const n = { placa, carga, cliente: L[i - 1] || "", codigo: mn[1], qtd: +mn[2], valor: valor(mn[3]), endereco: "", tempo: "", status: "", alerta: alertaCarro };
    let j = i + 1;
    if (L[j] && L[j] !== "Chegada") n.endereco = L[j++];
    while (j < L.length && L[j] !== "Tempo") j++;
    j++;
    const resto = [];
    while (j < L.length && !/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(L[j]) && !/ · \d+ notas? · R\$/.test(L[j + 1] || "")) resto.push(L[j++]);
    n.tempo = resto.find((x) => /^\d+h\d*$|^\d+ ?min$/.test(x)) || "";
    n.status = resto.filter((x) => x !== n.tempo).pop() || "";
    const k = notas.length; n.chegada = cheg[k] || ""; n.saida = said[k] || "";
    notas.push(n);
  }
  return { notas, data: dataInp, filtro };
}

async function lerNotasPrioritarias(silencioso = false) {
  const hoje = new Date(), diaISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  const abas = (await chrome.tabs.query({ url: ["https://www.integranog.com.br/*", "https://integranog.com.br/*"] }))
    .map((t) => ({ t, nota: /\/monitoramento\/hoje/.test(t.url) ? 0 : /\/monitoramento\/historico/.test(t.url) ? 1 : 2 }))
    .filter((x) => x.nota < 2).sort((a, b) => a.nota - b.nota || a.t.discarded - b.t.discarded);
  const { notasPrio = {} } = await chrome.storage.local.get("notasPrio");
  const guardar = async (x) => chrome.storage.local.set({ notasPrio: { ...notasPrio, ...x, tentouEm: Date.now() } });
  if (!abas.length) {
    if (!silencioso) await guardar({ erro: "Abra o IntegraNog numa aba deste Chrome em Monitoramento > Hoje (pode deixar a janela minimizada) e clique em Atualizar." });
    return;
  }
  let ultimoErro = "";
  for (let { t } of abas.slice(0, 2)) {
    try {
      if (t.discarded) await chrome.tabs.reload(t.id);
      const fim = Date.now() + 25000;
      let r = null;
      while (Date.now() < fim) {
        t = await chrome.tabs.get(t.id);
        if (t.status === "complete" && !t.discarded) {
          const [res] = await chrome.scripting.executeScript({ target: { tabId: t.id }, func: LER_INTEGRANOG });
          r = res?.result;
          if (r && !(r.erro && /ainda não carregou|não achei/.test(r.erro) && Date.now() < fim - 2000)) break;
        }
        await new Promise((ok) => setTimeout(ok, 1500));
      }
      if (!r) { ultimoErro = "o IntegraNog não respondeu"; continue; }
      const dia = r.data || (/\/monitoramento\/hoje/.test(t.url) ? diaISO : "");
      if (r.erro) { ultimoErro = r.erro; continue; }
      if (dia && dia !== diaISO) { ultimoErro = `a aba do IntegraNog está no dia ${dia.split("-").reverse().join("/")}: volte para hoje`; continue; }
      await chrome.storage.local.set({ notasPrio: { dia: diaISO, lidoEm: Date.now(), tentouEm: Date.now(), notas: r.notas || [], semRomaneio: !!r.semRomaneio, filtro: r.filtro || "", erro: "" } });
      return;
    } catch (e) { ultimoErro = String(e.message || e); }
  }
  await guardar({ erro: "Não consegui ler o IntegraNog: " + ultimoErro });
}

// ---------------- Agendamentos (Yago 22/12): chamados do Unitrac (Suporte > Chamado Manutenções Técnicas / Demais Solicitações) ----------------
// Roda DENTRO da aba do Unitrac. Só lê: abre o item do menu num quadro invisível (para o Unitrac liberar a tela),
// filtra EMPRESA contém NOGMIX e mostra até 3000 linhas por página.
async function CHAMADOS_UNITRAC(item, app) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:600px;border:0;visibility:hidden";
  document.body.appendChild(f);
  const ler = async (r) => {
    const buf = await r.arrayBuffer(), ct = r.headers.get("content-type") || "";
    let t = new TextDecoder(/8859|latin1|1252/i.test(ct) ? "iso-8859-1" : "utf-8").decode(buf);
    if (!/8859|utf-8/i.test(ct) && t.includes("\uFFFD")) t = new TextDecoder("iso-8859-1").decode(buf);
    return t;
  };
  try {
    f.src = `${location.origin}/unitrac/unitrac_menu_principal2/unitrac_menu_principal2_form_php.php?sc_item_menu=${item}&sc_apl_menu=${app}&sc_apl_link=%2Funitrac%2F&sc_usa_grupo=`;
    const fim = Date.now() + 15000;
    while (Date.now() < fim) {
      await new Promise((r) => setTimeout(r, 500));
      let d; try { d = f.contentDocument; } catch { d = null; }
      if (d && /unitrac_login|sessaofinalizada/.test(d.location.href)) return { erro: "login" };
      if (d && d.readyState === "complete" && Date.now() > fim - 12000) break;
    }
    const base = `${location.origin}/unitrac/${app}/`;
    const html = await ler(await fetch(base, { credentials: "include" }));
    if (/sessaofinalizada|unitrac_login/.test(html)) return { erro: "login" };
    const init = (html.match(/name=["']?script_case_init["']?\s+value=["']?(\d+)/i) || html.match(/script_case_init=(\d+)/) || [])[1];
    if (!init) return { erro: "não abriu " + app };
    const url = `${base}${app}.php`;
    const post = async (o) => ler(await fetch(url, { method: "POST", credentials: "include", body: new URLSearchParams({ script_case_init: init, ...o }) }));
    await post({ nmgp_opcao: "fast_search", nmgp_fast_search: "emprecodigo", nmgp_cond_fast_search: "qp", nmgp_arg_fast_search: "NOGMIX" });
    const t = await post({ nmgp_opcao: "muda_qt_linhas", nmgp_quant_linhas: "3000", rec: "1" });
    const doc = new DOMParser().parseFromString(t, "text/html");
    const lab = doc.querySelector('tr[class*="scGridLabel"]');
    const cab = lab ? [...lab.querySelectorAll("td")].map((td) => (td.innerText || td.textContent || "").replace(/\s+/g, " ").trim()) : [];
    const linhas = [...doc.querySelectorAll('tr[class*="scGridField"]')].map((tr) => {
      const tds = [...tr.querySelectorAll("td")].map((td) => (td.textContent || "").replace(/\s+/g, " ").trim());
      const o = {}; cab.forEach((c, i) => { if (c) o[c] = tds[i] ?? ""; });
      return o;
    });
    return { cab, linhas, total: (t.match(/\[\d+ a \d+ de (\d+)\]/) || [])[1] || "" };
  } finally { f.remove(); }
}

async function lerChamados() {
  const tabId = await abaUnitrac();
  const pegar = async (item, app) => {
    const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: CHAMADOS_UNITRAC, args: [item, app] });
    const r = res?.result;
    if (!r || r.erro) throw new Error(r?.erro === "login" ? LOGIN : "chamados: " + (r?.erro || "sem resposta"));
    return r.linhas.filter((l) => /NOGMIX/i.test(l["EMPRESA"] || ""));
  };
  const tec = await pegar("item_291", "solicitacaotecnica_usuarios_consulta");
  let demais = [];
  try { demais = await pegar("item_349", "solicitacaosuporte_usuarios_consulta"); } catch {}
  await chrome.storage.local.set({ chamados: { lidoEm: Date.now(), tec, demais, erro: "" } });
}
