import { PADRAO, montarEstado, placaBase } from "./analise.js";
import { CERCAS } from "./cercas.js";
import { aprender } from "./aprender.js";
import { chaveTroca, chaveCli, fmtPlaca } from "./entregas.js";
import { localDe } from "./geo.js";

// Yago 22/12: abas em caixas com ícone, numa linha só; Configurações fica isolada (⚙️ no topo, ao lado de "Atualizado")
const ABAS = [["resumo", "Resumo", "📊"], ["perigo", "Áreas de perigo", "⛔"], ["alertas", "Alertas do dia", "🔔"], ["veiculos", "Veículos", "🚚"], ["paradas", "Paradas", "⏸️"], ["desvios", "Desvios de rota", "🔀"], ["entregas", "Entregas", "📦"], ["notas", "Notas realizadas", "🧾"], ["rastreadores", "Rastreadores", "📡"], ["agendamentos", "Agendamentos", "🔧"], ["atencao", "Mapa", "🗺️"], ["noticias", "Notícias", "📰"]];
let aba = localStorage.aba || "resumo";
let LEITURA = false; // computador só de visualização (registros vêm do computador principal)
let E = null, S = {}, COM = null; // COM = comunidades (grande: lido só quando muda)
const filtros = { verDisp: false, verDispN: false, soAlta: false, cat: "todas", pag: 1 };
const TIPOS = [["todas", "Todas"], ["transito", "Acidente / Trânsito", ["Acidente", "Trânsito"]], ["tiroteio", "Tiroteio", ["Tiroteio"]], ["operacao", "Operação policial", ["Operação policial"]]];
const POR_PAGINA = 10;
let chaveNoticias = "";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const $ = (id) => document.getElementById(id);

async function carregar() {
  S = await chrome.storage.local.get(["brutos", "erros", "coletas", "dispensados", "config", "rastros", "motivos", "aprendidos", "velocidades", "somenteLeitura", "mestre", "compartilhadoEm", "entregas", "trocasPlaca", "enguicos", "online", "onlineStatus", "rastReg", "pontosAtencao", "atencaoEventos", "atencaoNomes", "noticiasPub", "notasPrio", "notasManual", "chamados"]);
  LEITURA = !!S.somenteLeitura && !S.mestre;
  const cfg = { ...PADRAO, ...(S.config || {}) };
  if (!COM || COM.em !== (await chrome.storage.local.get("comunidadesEm")).comunidadesEm) {
    const { comunidades } = await chrome.storage.local.get("comunidades");
    COM = { em: comunidades?.em, lista: comunidades?.lista || [] };
  }
  E = montarEstado({ ...(S.brutos || {}), entregas: S.entregas, trocas: S.trocasPlaca, rastros: S.rastros, aprendidos: S.aprendidos || [], comunidades: COM.lista }, new Set(S.dispensados || []), cfg, new Date(), CERCAS);
  render(cfg);
}

function nav() {
  const r = E?.resumo || {};
  const n = { perigo: r.perigoAbertos, noticias: E ? E.noticias.filter((x) => !x.dispensado && !vistas.has(x.id)).length : 0, veiculos: r.offlinePrimarios, paradas: E ? E.paradas.filter((x) => x.ativa && !x.dispensado).length : 0, desvios: E ? (E.desvios || []).filter((x) => !x.dispensado).length : 0, rastreadores: E ? (E.rastreadores || []).filter((x) => !x.dispensado).length + Object.keys(S.rastReg || {}).length : 0, atencao: S ? atSemNome() : 0 };
  // Yago 22/12: Resumo, Áreas de perigo e Alertas do dia ao lado do título; Mapa à esquerda da ⚙️; o resto na barra de baixo
  const bt = ([id, t, ic]) => `<button data-aba="${id}" class="${id === aba ? "on" : ""}"><span class="ic">${ic}</span>${t}${n[id] ? `<span class="badge">${n[id]}</span>` : ""}</button>`;
  const TOPO = ["resumo", "perigo", "alertas"], DIREITA = ["atencao"];
  $("navTopo").innerHTML = ABAS.filter((a) => TOPO.includes(a[0])).map(bt).join("");
  $("navDir").innerHTML = ABAS.filter((a) => DIREITA.includes(a[0])).map(bt).join("");
  $("nav").innerHTML = ABAS.filter((a) => !TOPO.includes(a[0]) && !DIREITA.includes(a[0])).map(bt).join("");
  $("btConfig")?.classList.toggle("on", aba === "config");
  document.querySelectorAll(".aba").forEach((s) => s.classList.toggle("on", s.id === aba));
}

let atualizandoMapa = false, atualizandoNot = false;
const botaoAtualizar = () => `<button class="mini" data-acao="atualizarMapa" ${atualizandoMapa ? "disabled" : ""}>${atualizandoMapa ? "Atualizando…" : "Atualizar agora"}</button>
  <span class="mut">${S.erros?.mapa ? "Erro na última leitura: " + esc(S.erros.mapa) : S.coletas?.mapa ? "Última leitura: " + esc(S.coletas.mapa) : "Ainda não lido"}</span>`;
const botaoDisp = (id, disp) => LEITURA ? "" : `<button class="mini" data-acao="${disp ? "restaurar" : "dispensar"}" data-id="${esc(id)}">${disp ? "Restaurar" : "Remover"}</button>`;

function linhaAlerta(a, comBotao) {
  const cls = a.dispensado || a.conhecido ? "dim" : a.nivel;
  return `<tr class="${cls}"><td>${a.hora}</td><td><b>${esc(a.veiculo)}</b><br><span class="mut">${a.rastreadores.join(" + ")}</span></td>
    <td>${esc(a.evento)}${a.conhecido ? ' <span class="tag">falha conhecida</span>' : ""}</td>
    <td>${a.situacao === "PENDENTE" ? '<span class="tag yel">pendente</span>' : `<span class="mut">${esc(a.tratadoPor)}</span>`}</td>
    <td>${a.mapa ? `<a href="${a.mapa}" target="_blank">mapa</a>` : ""}</td>${comBotao ? `<td>${botaoDisp(a.id, a.dispensado)}</td>` : ""}</tr>`;
}

function render(cfg) {
  const r = E.resumo, erros = Object.entries(S.erros || {});
  const semDados = !S.brutos || !Object.keys(S.brutos).length;
  $("atual").textContent = "Atualizado " + r.atualizado;
  const avisoErros = erros.length ? `<div class="aviso">⚠️ ${erros.map(([k, v]) => `<b>${esc(k)}</b>: ${esc(v)}`).join("<br>")}
    <br><a href="https://www2.portalunitrac.com/unitrac/unitrac_login/unitrac_login.php" target="_blank">Abrir login do Unitrac</a> · <a href="https://x.com/login" target="_blank">Abrir login do X</a></div>` : "";

  $("resumo").innerHTML = `${avisoErros}
    ${semDados ? '<div class="aviso">Coletando os primeiros dados… leva cerca de 1 minuto. Deixe uma aba do Unitrac aberta e logada na janela principal, e fique logado no X neste Chrome.</div>' : ""}
    <div class="cards">
      <div class="card ${r.perigoAbertos ? "red" : "grn"}"><b>${r.perigoAbertos}</b><span>entradas em área de PERIGO (abertas)</span></div>
      <div class="card ${r.entradasAtencao ? "yel" : ""}"><b>${r.entradasAtencao}</b><span>entradas em áreas de atenção</span></div>
      <div class="card ${r.offlinePrimarios ? "red" : "grn"}"><b>${r.offlinePrimarios}</b><span>rastreadores PRIMÁRIOS sem sinal (${r.offlineTotal} no total)</span></div>
      <div class="card"><b>${r.sairamBase}</b><span>saíram da base hoje</span></div>
      <div class="card"><b>${r.retornaram.length}</b><span>já retornaram à base</span></div>
      <div class="card ${r.pendentes ? "yel" : ""}"><b>${r.pendentes}</b><span>alertas pendentes</span></div>
      <div class="card ${r.noticiasImportantes ? "red" : ""}"><b>${r.noticiasImportantes}</b><span>notícias importantes</span></div>
    </div>
    <p class="mut">Na rua (saiu e ainda não voltou): ${r.naRua.map(esc).join(", ") || "—"}</p>
    <p class="mut">Retornaram: ${r.retornaram.map(esc).join(", ") || "—"}</p>
    <h2>O que aconteceu hoje, por veículo</h2>
    ${E.linhaTempo.length ? E.linhaTempo.map((v) => `<div class="tl ${v.perigo ? "perigo" : ""}"><b>${esc(v.veiculo)}</b>${v.eventos.map(esc).join(" · ")}</div>`).join("") : '<div class="vazio">Nenhum evento ainda.</div>'}`;

  const per = E.perigo.filter((a) => filtros.verDisp || !a.dispensado);
  $("perigo").innerHTML = `<div class="filtros"><label><input type="checkbox" data-filtro="verDisp" ${filtros.verDisp ? "checked" : ""}> mostrar removidos</label>
    <span class="mut">Cercas vermelhas, botão de pânico e jammer (falhas conhecidas ficam de fora). "Remover" quando a entrada for autorizada.</span></div>
    ${per.length ? `<table><tr><th>Hora</th><th>Veículo</th><th>Evento</th><th>Situação</th><th></th><th></th></tr>${per.map((a) => linhaAlerta(a, true)).join("")}</table>` : '<div class="vazio">Nenhuma entrada em área de perigo hoje. 👍</div>'}
    <h2>Entradas em áreas de atenção</h2>
    ${E.atencao.length ? `<table><tr><th>Hora</th><th>Veículo</th><th>Evento</th><th>Situação</th><th></th></tr>${E.atencao.map((a) => linhaAlerta(a, false)).join("")}</table>` : '<div class="vazio">Nenhuma.</div>'}`;

  $("alertas").innerHTML = E.alertas.length ? `<table><tr><th>Hora</th><th>Veículo</th><th>Evento</th><th>Situação</th><th></th></tr>${E.alertas.map((a) => linhaAlerta(a, false)).join("")}</table>` : '<div class="vazio">Nenhum alerta hoje.</div>';

  renderVeiculos(cfg);
  renderParadas();
  renderDesvios();
  renderEntregas();
  renderRastreadores();
  renderNotas();
  renderAgendamentos();
  try { renderAtencao(); } catch (e) { console.error(e); }
  const diag = $("diag") || Object.assign(document.createElement("div"), { id: "diag", className: "mut" });
  if (!diag.isConnected) { diag.style.marginTop = "24px"; $("config").appendChild(diag); }
  const rv = Object.values(S.rastros?.veic || {});
  diag.innerHTML = `<b>Diagnóstico</b><br>Colunas da grade de veículos: ${esc((S.brutos?.veiculos?.cabecalho || []).join(" | "))}<br>
    Mapa do Acompanhamento: ${S.brutos?.mapa ? `${S.brutos.mapa.veiculos.length} rastreadores, ${S.brutos.mapa.clientes.length} clientes, STOPs de ${Object.keys(S.brutos.mapa.stops || {}).length} carros, ${(S.brutos.mapa.poligonos || []).length} cercas` : "ainda não lido"}<br>
    Rastro: ${rv.length} rastreadores, ${rv.filter((v) => v.ult - v.desde >= 30 * 60000).length} parados há 30+ min, base ${S.rastros?.base ? "conhecida" : "ainda não"}.`;

  if ($("c_onl") && !["on_token", "on_senha", "on_nome"].includes(document.activeElement?.id)) $("c_onl").textContent = textoOnline();
  renderNoticias(cfg);
  marcarVistas();

  const apr = $("aprendidos") || Object.assign(document.createElement("div"), { id: "aprendidos" });
  if (!apr.isConnected) { apr.style.marginTop = "24px"; $("config").appendChild(apr); }
  const la = S.aprendidos || [];
  apr.innerHTML = `<h2>Lugares aprendidos pelos motivos</h2><p class="mut">Quando você remove uma parada ou um desvio e escreve o motivo, a extensão entende o tipo de lugar e guarda o ponto. Se outro carro parar a até 250 m dali, ela já reconhece. Oficina, posto, lava-jato, fornecedor, cliente e base saem sozinhos da lista. Refeição, casa do motorista e outros só ganham a etiqueta 📘.</p>
    ${la.length ? `<table><tr><th>Tipo</th><th>Motivo</th><th>Carro</th><th>Data</th><th></th><th></th></tr>${la.map((a, i) => `<tr><td>${esc(a.nome)}</td><td>${esc(a.motivo)}</td><td>${esc(a.veiculo)}</td><td>${esc(a.quando)}</td>
      <td><a href="https://www.google.com/maps?q=${a.lat},${a.lon}" target="_blank">mapa</a></td><td>${LEITURA ? "" : `<button class="mini" data-acao="esquecer" data-i="${i}">Esquecer</button>`}</td></tr>`).join("")}</table>` : '<div class="vazio">Nenhum ainda.</div>'}`;

  if (!$("config").dataset.pronto) {
    $("config").dataset.pronto = "1";
    $("config").innerHTML = `
      <label class="campo">Minutos sem comunicação para considerar sem sinal</label><input type="number" id="c_offlineMin" min="1" value="${cfg.offlineMin}">
      <label class="campo">Falhas conhecidas (não contam como perigo). Formato: PLACA: EVENTO, EVENTO / PLACA: EVENTO</label><textarea id="c_falhasConhecidas" rows="2">${esc(cfg.falhasConhecidas.replace(/\s*\|\s*/g, " / "))}</textarea>
      <label class="campo">Contas do X (separadas por vírgula)</label><textarea id="c_contas" rows="3">${esc(cfg.contas)}</textarea>
      <label class="campo">Mostrar notícias das últimas (horas)</label><input type="number" id="c_horasNoticias" min="1" value="${cfg.horasNoticias}">
      <label class="campo">Atualizar veículos e alertas pendentes a cada (min)</label><input type="number" id="c_minVeiculos" min="1" value="${cfg.minVeiculos}">
      <label class="campo">Atualizar histórico de alertas a cada (min)</label><input type="number" id="c_minHistorico" min="1" value="${cfg.minHistorico}">
      <label class="campo">Atualizar notícias a cada (min)</label><input type="number" id="c_minNoticias" min="2" value="${cfg.minNoticias}">
      <p><button class="btn" data-acao="salvarConfig">Salvar</button> <button class="btn" data-acao="coletarAgora">Atualizar tudo agora</button> <span id="c_msg" class="mut"></span></p>
      <h2>Última coleta</h2><p class="mut" id="c_coletas"></p>
      <h2>Backup dos dados</h2><p class="mut">Guarda remoções, motivos, lugares aprendidos, configurações e histórico de velocidade num arquivo. Use para levar os dados para outro computador ou para a nova pasta.</p>
      <h2>Atualização online</h2><p class="mut">Nos outros computadores: clique em "Atualizar agora" e, na primeira vez, escolha a pasta "Assistente NOGMIX" (onde a extensão foi extraída) e permita editar. Depois disso a extensão se atualiza sozinha a cada 10 minutos quando houver versão nova (com o painel aberto).</p>
      <p><button class="btn" data-acao="atualizarOnline">Atualizar agora</button> <button class="btn" data-acao="escolherPastaExt">Escolher a pasta de novo</button> <span id="c_online" class="mut"></span></p>
      <h2>Compartilhamento online</h2><p class="mut">Suas marcações (enguiçado, socorro, confirmar, trocas de placa, remoções, motivos) vão online para os outros computadores, criptografadas.
        <b>Computadores que podem alterar:</b> token do GitHub + senha (o mesmo token e a mesma senha em todos). <b>Só visualizar:</b> só a senha, token vazio. Atualiza a cada 5 minutos (e logo depois de cada alteração sua). Se outra pessoa já mexeu no mesmo item, aparece um aviso para atualizar a página ou alterar assim mesmo.</p>
      <label class="campo">Token do GitHub (nos computadores que podem alterar)</label><input type="password" id="on_token" class="entIn" style="width:420px" placeholder="${S.online?.token ? "•••••• (salvo; deixe vazio para manter)" : "github_pat_..."}" autocomplete="off">
      <label class="campo">Nome deste computador (aparece no aviso quando alguém mexe na mesma coisa)</label><input id="on_nome" class="entIn" style="width:260px" value="${esc(S.online?.nome || "")}" placeholder="ex.: Yago, Monitoramento 2" autocomplete="off">
      <label class="campo">Senha do compartilhamento (a mesma em todos os computadores)</label><input type="password" id="on_senha" class="entIn" style="width:260px" placeholder="${S.online?.senha ? "•••••• (salva; deixe vazio para manter)" : ""}" autocomplete="off">
      <p><button class="btn" data-acao="salvarOnline">Salvar</button> ${S.online?.token ? '<button class="btn" data-acao="tirarToken">Tirar o token (só visualizar)</button>' : ""} <span id="c_onl" class="mut">${esc(textoOnline())}</span></p>
      <p><button class="btn" data-acao="exportarDados">Salvar backup</button> <button class="btn" data-acao="importarDados">Restaurar backup</button> <input type="file" id="c_arquivo" accept=".json" style="display:none"> <span id="c_bkp" class="mut"></span></p>`;
    $("c_arquivo").addEventListener("change", importarArquivo);
  }
  $("c_coletas").textContent = Object.entries(S.coletas || {}).map(([k, v]) => `${k} ${v}`).join(" · ") || "ainda nenhuma";
  document.querySelectorAll('#config input:not([type=file]), #config textarea').forEach((x) => { x.disabled = LEITURA; });
  document.querySelectorAll('[data-acao="salvarConfig"],[data-acao="importarDados"]').forEach((x) => { x.style.display = LEITURA ? "none" : ""; });
  renderModo();
  nav();
}

// ---------------- Compartilhamento (computador principal grava, os outros só leem) ----------------
const IDB = () => new Promise((ok, erro) => { const r = indexedDB.open("assistente", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
async function idb(modo, valor, chave = "pasta") {
  const db = await IDB();
  return new Promise((ok, erro) => { const t = db.transaction("kv", modo ? "readwrite" : "readonly").objectStore("kv"); const r = modo ? t.put(valor, chave) : t.get(chave); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });
}

// ---------------- Atualização online (outros computadores) ----------------
// O código fica publicado no GitHub. O painel compara a versão de lá com a daqui e, com a pasta da extensão autorizada
// (uma vez por computador), baixa os arquivos, grava por cima e recarrega a extensão.
const REPO = "https://raw.githubusercontent.com/ihamdrax/assistente-nogmix/main/";
let online = { versao: "", msg: "", rodando: false };
const nv = (v) => String(v || "0").split(".").map(Number);
const maior = (a, b) => { const x = nv(a), y = nv(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function verificarOnline(auto) {
  try {
    const r = await fetch(REPO + "manifest.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    online.versao = (await r.json()).version || "";
  } catch (e) { online.versao = ""; online.msg = "Não consegui ver a versão online (" + e.message + ")"; renderOnline(); return; }
  online.msg = "";
  if (auto && maior(online.versao, chrome.runtime.getManifest().version)) {
    const pasta = await idb(false, null, "extPasta").catch(() => null);
    if (pasta && (await pasta.queryPermission({ mode: "readwrite" })) === "granted") return atualizarOnline(false);
  }
  renderOnline();
}
async function atualizarOnline(escolher) {
  if (online.rodando) return;
  online.rodando = true; online.msg = "Atualizando…"; renderOnline();
  try {
    let pasta = await idb(false, null, "extPasta").catch(() => null);
    if (!pasta || escolher) pasta = await window.showDirectoryPicker({ id: "extensao", mode: "readwrite" });
    if ((await pasta.queryPermission({ mode: "readwrite" })) !== "granted" && (await pasta.requestPermission({ mode: "readwrite" })) !== "granted") throw new Error("sem permissão para gravar na pasta");
    let man; try { man = JSON.parse(await (await (await pasta.getFileHandle("manifest.json")).getFile()).text()); } catch { throw new Error("essa pasta não é a da extensão (escolha a pasta \"Assistente NOGMIX\")"); }
    if (man.name !== chrome.runtime.getManifest().name) throw new Error("essa pasta não é a da extensão");
    await idb(true, pasta, "extPasta");
    const lista = await (await fetch(REPO + "arquivos.json?t=" + Date.now(), { cache: "no-store" })).json();
    const baixados = [];
    for (const nome of lista) { // baixa tudo antes de gravar: se a internet cair no meio, nada é trocado
      if (!/^[\w.\-]+$/.test(nome)) continue;
      const r = await fetch(REPO + nome + "?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error(nome + ": HTTP " + r.status);
      baixados.push([nome, await r.blob()]);
    }
    baixados.sort((a, b) => (a[0] === "manifest.json") - (b[0] === "manifest.json")); // manifest por último
    for (const [nome, blob] of baixados) { const w = await (await pasta.getFileHandle(nome, { create: true })).createWritable(); await w.write(blob); await w.close(); }
    online.msg = "Atualizado. Recarregando…"; renderOnline();
    const painel = await chrome.tabs.query({ url: chrome.runtime.getURL("painel.html") });
    await chrome.storage.local.set({ reabrirPainel: painel.length > 0 });
    setTimeout(() => chrome.runtime.reload(), 800);
  } catch (e) { online.msg = e.name === "AbortError" ? "" : "Erro: " + e.message; online.rodando = false; renderOnline(); }
}
function renderOnline() {
  const atual = chrome.runtime.getManifest().version, nova = online.versao && maior(online.versao, atual);
  let b = $("bannerOnline");
  if (!b) { b = Object.assign(document.createElement("div"), { id: "bannerOnline" }); $("nav").before(b); }
  b.innerHTML = nova ? `<div class="aviso" style="margin:8px 16px">⬆️ Nova versão ${esc(online.versao)} disponível (esta é ${esc(atual)}). <button class="mini" data-acao="atualizarOnline">Atualizar agora</button> <span class="mut">${esc(online.msg)}</span></div>` : "";
  if ($("c_online")) $("c_online").textContent = `Versão instalada ${atual}${online.versao ? ` · online ${online.versao}` : ""}${online.msg ? " · " + online.msg : ""}`;
}
setTimeout(() => verificarOnline(true), 3000);
setInterval(() => verificarOnline(true), 10 * 60000);
let gravacao = { ok: null, erro: "" };
async function gravarCompartilhado(pedir) {
  if (!S.mestre) return;
  try {
    const pasta = await idb(false);
    if (!pasta) throw new Error("pasta não escolhida");
    let p = await pasta.queryPermission({ mode: "readwrite" });
    if (p !== "granted" && pedir) p = await pasta.requestPermission({ mode: "readwrite" });
    if (p !== "granted") { gravacao = { ok: false, erro: "permissão" }; renderModo(); return; }
    const d = await chrome.storage.local.get(["dispensados", "motivos", "aprendidos", "config", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos"]);
    const conteudo = JSON.stringify({ em: new Date().toISOString(), ...d });
    if (conteudo.slice(conteudo.indexOf(",")) === gravarCompartilhado.ultimo) { gravacao = { ok: true, erro: "" }; return; }
    const arq = await pasta.getFileHandle("compartilhado.json", { create: true });
    const w = await arq.createWritable(); await w.write(conteudo); await w.close();
    gravarCompartilhado.ultimo = conteudo.slice(conteudo.indexOf(","));
    gravacao = { ok: true, erro: "", em: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) };
  } catch (e) { gravacao = { ok: false, erro: e.message }; }
  renderModo();
}
async function virarPrincipal() {
  const msg = (t) => { if ($("c_comp")) $("c_comp").textContent = t; };
  try {
    const pasta = await window.showDirectoryPicker({ id: "assistente", mode: "readwrite" });
    try { await pasta.getFileHandle("manifest.json"); } catch { return msg("Essa não é a pasta da extensão (não tem manifest.json). Escolha a pasta \"Assistente NOGMIX\"."); }
    const teste = await pasta.getFileHandle("compartilhado.json", { create: true });
    const w = await teste.createWritable(); await w.write("{}"); await w.close();
    await idb(true, pasta);
    await chrome.storage.local.set({ mestre: true, somenteLeitura: false });
    S.mestre = true; gravarCompartilhado.ultimo = "";
    await gravarCompartilhado(false);
    msg("Pronto: este é o computador principal.");
  } catch (e) { msg(e.name === "AbortError" ? "" : "Não deu para gravar nessa pasta (" + e.message + "). Nos outros computadores isso é esperado: lá a pasta é só leitura."); }
}
function renderModo() {
  let m = $("modo");
  if (!m) { m = Object.assign(document.createElement("div"), { id: "modo" }); $("nav").before(m); }
  const em = S.compartilhadoEm ? new Date(S.compartilhadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  m.innerHTML = LEITURA ? `<div class="aviso" style="margin:8px 16px">👁️ Modo visualização: remoções, motivos e lugares aprendidos vêm do computador principal${em ? ` (última atualização ${em})` : ""}. Aqui não é possível alterar.</div>`
    : S.mestre && gravacao.ok === false ? `<div class="aviso" style="margin:8px 16px">⚠️ Computador principal: ${gravacao.erro === "permissão" ? "o Chrome precisa da sua permissão para gravar na pasta compartilhada." : "não consegui gravar na pasta compartilhada (" + esc(gravacao.erro) + ")."} <button class="mini" data-acao="permitirGravar">Permitir gravação</button></div>` : "";
  if ($("c_comp") && S.mestre && !$("c_comp").textContent) $("c_comp").textContent = gravacao.ok ? `Este é o computador principal. Última gravação ${gravacao.em || "ok"}.` : "Este é o computador principal.";
}
chrome.storage.onChanged.addListener((mud) => { if (S.mestre && ["dispensados", "motivos", "aprendidos", "config", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos"].some((k) => k in mud)) setTimeout(() => gravarCompartilhado(false), 500); });
setTimeout(() => gravarCompartilhado(false), 1500);

const CHAVES_BKP = ["dispensados", "motivos", "aprendidos", "config", "velocidades", "trocasPlaca", "statusCli", "cliAprendidos", "enguicos", "rastReg", "pontosAtencao", "atencaoNomes", "atencaoEventos", "notasManual"];
async function importarArquivo(ev) {
  const f = ev.target.files?.[0]; ev.target.value = "";
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (!j?.assistenteNogmix || !j.dados) throw new Error("arquivo não é um backup do Assistente");
    const n = j.dados, a = await chrome.storage.local.get(CHAVES_BKP);
    const vel = a.velocidades || {}, nv = n.velocidades || {};
    for (const [k, v] of Object.entries(nv)) {
      if (k === "max") { vel.max = vel.max || {}; for (const [dia, pl] of Object.entries(v || {})) vel.max[dia] = { ...pl, ...(vel.max[dia] || {}) }; }
      else if (v && typeof v === "object") { vel[k] = vel[k] || {}; for (const [pl, l] of Object.entries(v)) if (!vel[k][pl] || (Array.isArray(l) && l.length > vel[k][pl].length)) vel[k][pl] = l; }
    }
    const chave = (x) => `${(+x.lat).toFixed(4)},${(+x.lon).toFixed(4)},${x.tipo}`;
    const apr = [...(a.aprendidos || [])]; const tem = new Set(apr.map(chave));
    for (const x of n.aprendidos || []) if (!tem.has(chave(x))) { apr.push(x); tem.add(chave(x)); }
    await chrome.storage.local.set({
      dispensados: [...new Set([...(a.dispensados || []), ...(n.dispensados || [])])],
      motivos: { ...(n.motivos || {}), ...(a.motivos || {}) },
      notasManual: { ...(n.notasManual || {}), ...(a.notasManual || {}) },
      aprendidos: apr,
      config: a.config || n.config,
      velocidades: vel,
      trocasPlaca: { ...(n.trocasPlaca || {}), ...(a.trocasPlaca || {}) },
      statusCli: { ...(n.statusCli || {}), ...(a.statusCli || {}) },
      enguicos: { ...(n.enguicos || {}), ...(a.enguicos || {}) },
      rastReg: { ...(n.rastReg || {}), ...(a.rastReg || {}) },
      pontosAtencao: { ...(n.pontosAtencao || {}), ...(a.pontosAtencao || {}) },
      atencaoNomes: { ...(n.atencaoNomes || {}), ...(a.atencaoNomes || {}) },
      atencaoEventos: { ...(n.atencaoEventos || {}), ...(a.atencaoEventos || {}) },
      cliAprendidos: { ...(n.cliAprendidos || {}), ...(a.cliAprendidos || {}) },
    });
    if (!a.config && n.config) await chrome.runtime.sendMessage({ tipo: "reagendar" });
    $("c_bkp").textContent = `Backup de ${new Date(j.em).toLocaleString("pt-BR")} restaurado.`;
    await carregar();
  } catch (e) { $("c_bkp").textContent = "Erro: " + e.message; }
}

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-aba],[data-acao]");
  if (!b) return;
  if (b.dataset.aba) { aba = localStorage.aba = b.dataset.aba; vistasAoAbrir = null; chaveNoticias = ""; if (E) renderNoticias({ ...PADRAO, ...(S.config || {}) }); marcarVistas(); nav(); return; }
  const acao = b.dataset.acao;
  if (acao === "abrirCarro") { const k = b.dataset.id; entAbertos.has(k) ? entAbertos.delete(k) : entAbertos.add(k); return renderEntregas(); }
  const chavesC = chavesDaAcao(acao, b);
  if (chavesC.length && !LEITURA && !(await semConflito(chavesC))) return;
  if (acao === "salvarOnline" || acao === "tirarToken") {
    const o = { ...(S.online || {}) };
    if (acao === "tirarToken") delete o.token;
    else { const t = $("on_token").value.trim(), sn = $("on_senha").value; if (t) o.token = t; if (sn) o.senha = sn; o.nome = $("on_nome").value.trim(); }
    if (!o.senha) { $("c_onl").textContent = "Escreva a senha do compartilhamento."; return; }
    await chrome.storage.local.set({ online: o, ...(o.token ? { somenteLeitura: false } : {}), onlineStatus: {} });
    $("on_token").value = ""; $("on_senha").value = "";
    $("c_onl").textContent = "Salvo. Sincronizando…";
    return;
  }
  if (acao.startsWith("at") && ["atFiltro", "atIr", "atApagar", "atSalvarNomes", "atEditar", "atChecado", "atDesfazerCheck"].includes(acao)) return acaoAtencao(acao, b);
  if (acao === "registrarRast" || acao === "apagarRast") { if (!LEITURA) await acaoRast(acao, b); return; }
  if (acao === "carroSocorro" || acao === "desfazerSocorro") { if (!LEITURA) await marcarSocorro(acao, b); return; }
  if (acao === "carroEnguicado" || acao === "carroResolvido") { if (!LEITURA) await marcarEnguico(acao, b.dataset.placa); return; }
  if (["trocarPlaca", "renomearPlaca", "cliConfirmar", "cliDesfazer", "cliPendente", "cli2saida", "cliProblema", "cliVoltar"].includes(acao)) { if (!LEITURA) await acaoEntregas(acao, b); return; }
  if (acao === "abrirTodos") { const cs = S.entregas?.carros || []; if (entAbertos.size) entAbertos.clear(); else cs.forEach((c) => entAbertos.add(c.veicId)); return renderEntregas(); }
  if (LEITURA && ["dispensar", "restaurar", "esquecer", "salvarConfig", "importarDados"].includes(acao)) return;
  if (acao === "virarPrincipal") return virarPrincipal();
  if (acao === "atualizarOnline") return online.versao && !maior(online.versao, chrome.runtime.getManifest().version) && (await idb(false, null, "extPasta").catch(() => null)) ? (online.msg = "Já está na versão mais nova.", renderOnline()) : atualizarOnline(false);
  if (acao === "escolherPastaExt") return atualizarOnline(true);
  if (acao === "permitirGravar") { await gravarCompartilhado(true); return carregar(); }
  if (acao === "dispensar" || acao === "restaurar") {
    const { dispensados = [] } = await chrome.storage.local.get("dispensados");
    const s = new Set(dispensados);
    acao === "dispensar" ? s.add(b.dataset.id) : s.delete(b.dataset.id);
    const campo = document.querySelector(`[data-motivo="${CSS.escape(b.dataset.campo || b.dataset.id)}"]`);
    const { motivos = {} } = await chrome.storage.local.get("motivos");
    if (acao === "dispensar" && campo?.value.trim()) {
      motivos[b.dataset.id] = campo.value.trim();
      const item = [...(E?.paradas || []), ...(E?.desvios || [])].find((x) => x.id === b.dataset.id || x.idParada === b.dataset.id);
      const { aprendidos = [] } = await chrome.storage.local.get("aprendidos");
      await chrome.storage.local.set({ aprendidos: aprender(aprendidos, item, campo.value) });
    }
    if (acao === "restaurar") delete motivos[b.dataset.id];
    if (campo) campo.blur();
    await chrome.storage.local.set({ dispensados: [...s], motivos });
  } else if (acao === "exportarDados") {
    const d = await chrome.storage.local.get(CHAVES_BKP);
    const url = URL.createObjectURL(new Blob([JSON.stringify({ assistenteNogmix: 1, em: new Date().toISOString(), dados: d })], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `backup-assistente-nogmix-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    $("c_bkp").textContent = "Backup salvo na pasta Downloads.";
  } else if (acao === "importarDados") {
    $("c_arquivo").click();
  } else if (acao === "esquecer") {
    const { aprendidos = [] } = await chrome.storage.local.get("aprendidos");
    aprendidos.splice(+b.dataset.i, 1);
    await chrome.storage.local.set({ aprendidos });
    await carregar();
  } else if (acao === "salvarConfig") {
    const num = (id) => Math.max(1, parseInt($(id).value, 10) || 1);
    const config = { offlineMin: num("c_offlineMin"), falhasConhecidas: $("c_falhasConhecidas").value, contas: $("c_contas").value,
      horasNoticias: num("c_horasNoticias"), minVeiculos: num("c_minVeiculos"), minHistorico: num("c_minHistorico"), minNoticias: Math.max(2, num("c_minNoticias")) };
    await chrome.storage.local.set({ config });
    await chrome.runtime.sendMessage({ tipo: "reagendar" });
    $("c_msg").textContent = "Salvo.";
  } else if (acao === "levantamento") {
    gerarLevantamento();
  } else if (acao === "atualizarChamados") {
    if (atualizandoCham) return;
    atualizandoCham = true; renderAgendamentos();
    try { await chrome.runtime.sendMessage({ tipo: "atualizarChamados" }); } finally { atualizandoCham = false; await carregar(); }
  } else if (acao === "agPlaca") {
    agPlaca = agPlaca === b.dataset.placa ? "" : b.dataset.placa; renderAgendamentos();
  } else if (acao === "atualizarNotas") {
    if (atualizandoNotas) return;
    atualizandoNotas = true; renderNotas();
    try { await chrome.runtime.sendMessage({ tipo: "atualizarNotas" }); } finally { atualizandoNotas = false; await carregar(); }
  } else if (acao === "atualizarNoticias") {
    if (atualizandoNot) return;
    atualizandoNot = true; renderNoticias({ ...PADRAO, ...(S.config || {}) });
    try { await chrome.runtime.sendMessage({ tipo: "atualizarNoticias" }); } finally { atualizandoNot = false; chaveNoticias = ""; await carregar(); }
  } else if (acao === "atualizarMapa") {
    if (atualizandoMapa) return;
    atualizandoMapa = true; renderParadas(); renderDesvios();
    try { await chrome.runtime.sendMessage({ tipo: "atualizarMapa" }); } finally { atualizandoMapa = false; await carregar(); }
  } else if (acao === "coletarAgora") {
    $("c_msg").textContent = "Atualizando…";
    await chrome.runtime.sendMessage({ tipo: "coletarAgora" });
    $("c_msg").textContent = "Atualizado.";
  }
});
// ---------------- Paradas (30 em 30 min) ----------------
// em ordem de horário: quem parou primeiro (mais tempo parado) no topo
function tabelaParadas(titulo, itens, linha, vazio) {
  itens = [...itens].sort((a, b) => a.inicio.localeCompare(b.inicio) || a.veiculo.localeCompare(b.veiculo));
  return `<h2>${titulo} <span class="mut">${itens.length}</span></h2>` + (itens.length
    ? `<table><tr><th>Veículo</th><th>Parado</th><th>Horário</th><th>Local</th><th></th><th></th></tr>${itens.map(linha).join("")}</table>`
    : `<div class="vazio">${vazio}</div>`);
}
// cada cliente num bloco (nome + endereço menor embaixo), com espaço entre clientes do mesmo lugar
function blocosLocal(txt) {
  const blocos = [];
  for (const l of txt.split("\n")) {
    if (l.startsWith("\t") && blocos.length) blocos[blocos.length - 1] += `<div class="mut" style="font-size:11px;margin-top:1px">${esc(l.slice(1))}</div>`;
    else blocos.push(esc(l));
  }
  return blocos.map((b, i) => `<div style="${i < blocos.length - 1 ? "margin-bottom:9px" : ""}">${b}</div>`).join("");
}
function renderParadas() {
  if (document.activeElement?.classList.contains("motivo")) return; // não apaga o motivo que está sendo digitado
  const motivos = S.motivos || {};
  const lista = E.paradas.filter((p) => filtros.verDispP || !p.dispensado);
  const linha = (p) => `<tr class="${p.dispensado ? "dim" : p.nivel}"><td><b>${esc(p.veiculo)}</b></td>
    <td><span class="tag ${p.nivel === "perigo" ? "red" : "yel"}">${p.degrauTxt}</span>${p.ativa ? ' <span class="tag">parado agora</span>' : ""}</td>
    <td>${p.inicio}${p.fim ? " às " + p.fim + (p.min ? ` <b>(${Math.floor(p.min / 60) ? Math.floor(p.min / 60) + "h" + String(p.min % 60).padStart(2, "0") + "m" : p.min + "m"})</b>` : "") : ""}</td><td>${blocosLocal(p.localDet || p.local || p.areas || "")}${p.aprendido ? ` <span class="tag">📘 ${esc(p.aprendido)}</span>` : ""}</td><td><a href="${p.mapa}" target="_blank">mapa</a></td>
    <td style="white-space:nowrap">${p.dispensado ? `<span class="mut">${p.removida ? "removida" : "checado"} · ${esc(motivos[p.removida ? p.idParada : p.id] || motivos[p.id] || (p.auto ? "aprendido" : "sem motivo"))}</span> ${p.auto ? "" : botaoDisp(p.removida ? p.idParada : p.id, true)}`
      : LEITURA ? "" : `<input class="motivo" data-motivo="${esc(p.id)}" placeholder="motivo (opcional)"> <button class="mini" data-acao="dispensar" data-id="${esc(p.id)}" title="Some agora e avisa de novo daqui a 30 min se continuar parado">Checado</button> <button class="mini" data-acao="dispensar" data-id="${esc(p.idParada || p.id)}" data-campo="${esc(p.id)}" title="Não avisa mais desta parada (só na próxima parada do carro)">Remover</button>`}${p.complexa ? ' <span class="complexa">rota complexa</span>' : ""}</td></tr>`;
  $("paradas").innerHTML = `<div class="filtros">${botaoAtualizar()} <label><input type="checkbox" data-filtro="verDispP" ${filtros.verDispP ? "checked" : ""}> mostrar removidas</label>
    <span class="mut">Paradas de 30 min ou mais fora da base e de oficinas, só enquanto o carro está na rota. Checado: some agora e avisa de novo a cada 30 min se o carro continuar parado. Remover: não avisa mais dessa parada, só na próxima (amarelo = 30 min, vermelho = 1h ou mais).</span></div>
    ${tabelaParadas("Parados agora", lista.filter((p) => p.ativa), linha, "Nenhum carro parado há 30 min ou mais agora.")}
    ${tabelaParadas("Já saíram", lista.filter((p) => !p.ativa), linha, "Nenhuma parada longa encerrada hoje.")}`;
}

// ---------------- Desvios de rota ----------------
function renderDesvios() {
  if (document.activeElement?.classList.contains("motivo")) return;
  const motivos = S.motivos || {};
  const lista = (E.desvios || []).filter((p) => filtros.verDispD || !p.dispensado);
  const complexas = Object.entries(E.rotas || {}).filter(([, r]) => r.complexa).map(([v, r]) => `${v} (${r.regiao})`);
  const linha = (p) => `<tr class="${p.dispensado ? "dim" : p.complexa ? "atencao" : "perigo"}"><td><b>${esc(p.veiculo)}</b></td><td>${p.hora}</td>
    <td>${p.tipo === "comunidade" ? '<span class="tag red">comunidade</span>' : p.tipo === "regiao" ? '<span class="tag red">desvio de trajeto</span>' : '<span class="tag yel">parada longe de cliente</span>'}${p.ativa ? ' <span class="tag">agora</span>' : ""}</td>
    <td>${esc(p.texto)}${p.aprendido ? ` <span class="tag">📘 ${esc(p.aprendido)}</span>` : ""}${p.complexa ? ' <span class="tag">rota complexa: avaliar com cuidado</span>' : ""}</td><td><a href="${p.mapa}" target="_blank">mapa</a></td>
    <td>${p.dispensado ? `<span class="mut">${esc(motivos[p.id] || (p.auto ? "aprendido" : "sem motivo"))}</span> ${p.auto ? "" : botaoDisp(p.id, true)}`
      : LEITURA ? "" : `<input class="motivo" data-motivo="${esc(p.id)}" placeholder="motivo (opcional)"> <button class="mini" data-acao="dispensar" data-id="${esc(p.id)}">Remover</button>`}</td></tr>`;
  $("desvios").innerHTML = `<div class="filtros">${botaoAtualizar()} <label><input type="checkbox" data-filtro="verDispD" ${filtros.verDispD ? "checked" : ""}> mostrar removidos</label>
    <span class="mut">Usa os clientes (bolinhas) e os STOPs do Acompanhamento de Serviço. Paradas de 20 min ou mais a mais de 1 km de qualquer cliente do carro (fora da base e arredores, oficina, posto e lava-jato). Desvios de trajeto: o dia é dividido em trechos (cliente → próximo cliente, último cliente → base). Caminhos alternativos são normais; só marca quando o carro sai do caminho pelas ruas e para 20 min ou mais fora dele, ou segue no sentido contrário ao destino. Comunidade: entrou numa área do mapa das facções (fora do caminho ou parando lá dentro), sem ser para entregar a um cliente que fica lá. Atualiza a cada 10 min.</span></div>
    ${complexas.length ? `<div class="aviso" style="border-color:#555">Rotas complexas (muitas paradas em área urbana pequena, desvio difícil de avaliar): ${complexas.map(esc).join(", ")}</div>` : ""}
    ${lista.length ? `<table><tr><th>Veículo</th><th>Hora</th><th>Tipo</th><th>Detalhe</th><th></th><th></th></tr>${lista.map(linha).join("")}</table>` : '<div class="vazio">Nenhum desvio hoje.</div>'}`;
}

// ---------------- Veículos com filtros no cabeçalho (estilo Excel) ----------------
const RAST_TODOS = ["PRIMÁRIO", "SEC", "GUARDIAN"];
let fv = JSON.parse(localStorage.filtrosVeic2 || "null") || { veic: [], rast: [], area: [], ordem: ["com", "desc"] };
let popCol = null, popBusca = "";
const areaDe = (v) => v.bairro || v.areas || "(sem informação)";
function salvarFv() { localStorage.filtrosVeic2 = JSON.stringify(fv); }

// maior velocidade de hoje (lida a cada minuto da tela de veículos)
// (junta com os registros acima de 100 km/h do dia, que começaram antes da coluna existir)
const velMaxDe = (placa) => {
  const dia = diaISO(new Date());
  let m = S.velocidades?.max?.[dia]?.[placa] || null;
  for (const [h, k] of S.velocidades?.[dia]?.[placa] || []) if (!m || k > m[0]) m = [k, h];
  return m;
};
// uma linha por placa: o primário; se ele estiver sem sinal ou parado, o secundário (SEC/Guardian) que estiver andando.
// Se nenhum estiver andando, fica o primário (parado no cliente, sem sinal etc.). Só carro sem cliente fica de fora.
let foraDaLista = [];
function umPorPlaca(veics) {
  const grupos = new Map();
  for (const v of veics) (grupos.get(v.veiculo) || grupos.set(v.veiculo, []).get(v.veiculo)).push(v);
  const out = []; foraDaLista = [];
  const andando = (v) => !v.offline && v.kmh > 3;
  for (const [placa, vs] of grupos) {
    const prim = vs.find((v) => v.rastreador === "PRIMÁRIO") || vs[0];
    if (andando(prim)) { out.push(prim); continue; }
    const sec = vs.find((v) => v !== prim && andando(v));
    out.push(sec || prim); // todo carro em rota (com cliente) fica na lista
  }
  return out;
}
function renderVeiculos(cfg) {
  if (!$("fv_tab")) $("veiculos").innerHTML = `<div class="mut" style="margin-bottom:8px">Clique em ▾ no nome da coluna para filtrar ou ordenar. Sem sinal = mais de ${cfg.offlineMin} min.</div><div id="fv_tab"></div><div id="fv_pop" class="pop"></div>`;
  const passa = (v, ignorar) => (ignorar === "veic" || !fv.veic.length || fv.veic.includes(v.veiculo))
    && (ignorar === "rast" || !fv.rast.length || fv.rast.includes(v.rastreador))
    && (ignorar === "area" || !fv.area.length || fv.area.includes(areaDe(v)));
  const [col, dir] = fv.ordem, s = dir === "asc" ? 1 : -1;
  const chave = { com: (v) => v.offlineMin ?? 1e9, vel: (v) => v.kmh, vmax: (v) => velMaxDe(v.veiculo)?.[0] ?? -1, parado: (v) => v.paradoMin ?? -1 }[col] || ((v) => v.offlineMin ?? 1e9);
  const lista = umPorPlaca(E.veiculos).filter((v) => passa(v)).sort((a, b) => s * (chave(a) - chave(b)) || (a.veiculo + a.rastreador).localeCompare(b.veiculo + b.rastreador));
  const ativo = { veic: fv.veic.length, rast: fv.rast.length, area: fv.area.length, com: col === "com", vel: col === "vel", vmax: col === "vmax", parado: col === "parado" };
  const th = (id, nome) => `<th><button class="thf ${ativo[id] ? "on" : ""}" data-col="${id}">${nome} ▾</button></th>`;
  const lv = (v) => `<tr class="${v.offline ? (v.rastreador === "PRIMÁRIO" ? "perigo" : "atencao") : ""}"><td><a href="#" class="placa" data-vel="${esc(v.veiculo)}" title="Histórico de velocidade"><b>${esc(v.veiculo)}</b></a></td><td>${v.rastreador}</td>
    <td>${v.offline ? `<b>${v.offlineTxt}</b>` : '<span class="mut">online</span>'}</td><td>${v.dataCom}</td>
    <td>${v.naBase ? '<span class="tag">base</span>' : v.naOficina ? '<span class="tag">oficina</span>' : v.paradoTxt ? `<b>${v.paradoTxt}</b>` : ""}</td>
    <td>${esc(areaDe(v))}</td><td>${v.kmh} km/h</td>
    <td>${(() => { const m = velMaxDe(v.veiculo); return m ? `<a href="#" data-vel="${esc(v.veiculo)}" class="${m[0] > 100 ? "vmax-alta" : ""}">${m[0]} km/h <span class="mut">${m[1]}</span></a>` : '<span class="mut">—</span>'; })()}</td>
    <td>${v.lat ? `<a target="_blank" href="https://www.google.com/maps?q=${esc(v.lat).replace(",", ".")},${esc(v.lon).replace(",", ".")}">mapa</a>` : ""}</td></tr>`;
  $("fv_tab").innerHTML = `<table><tr>${th("veic", "Veículo")}${th("rast", "Rastreador")}<th>Sinal</th>${th("com", "Última comunicação")}${th("parado", "Parado há")}${th("area", "Área atual")}${th("vel", "Vel.")}${th("vmax", "Vel. histórica")}<th></th></tr>
    ${lista.map(lv).join("") || '<tr><td colspan="9" class="vazio">Nenhum veículo com esses filtros.</td></tr>'}</table>
    ${foraDaLista.length ? `<div class="mut" style="margin-top:6px">Fora da lista (primário e secundário sem sinal ou parados): ${foraDaLista.map(esc).join(", ")}</div>` : ""}
    <div class="mut" style="margin-top:6px">${lista.length} carros em rota ${fv.veic.length + fv.rast.length + fv.area.length ? '· <button class="mini" data-limpar-fv="1">Limpar filtros</button>' : ""}</div>`;
  if (popCol && !$("fv_pop").dataset.aberto) desenharPop();
}

function desenharPop() {
  const pop = $("fv_pop"), b = document.querySelector(`.thf[data-col="${popCol}"]`);
  if (!b) { fecharPop(); return; }
  const r = b.getBoundingClientRect();
  pop.style.left = Math.min(r.left + window.scrollX, window.innerWidth - 300) + "px";
  pop.style.top = r.bottom + window.scrollY + 4 + "px";
  const ord = (c, a, d) => `<button class="mini ${fv.ordem[0] === c && fv.ordem[1] === "desc" ? "on" : ""}" data-ordem="${c}:desc">${d}</button>
    <button class="mini ${fv.ordem[0] === c && fv.ordem[1] === "asc" ? "on" : ""}" data-ordem="${c}:asc">${a}</button>`;
  let html = "";
  if (popCol === "com") html = `<b>Última comunicação</b><div class="ops">${ord("com", "Mais recente primeiro", "Mais tempo sem comunicar primeiro")}</div>`;
  else if (popCol === "vel") html = `<b>Velocidade</b><div class="ops">${ord("vel", "Menor → maior", "Maior → menor")}</div>`;
  else if (popCol === "vmax") html = `<b>Vel. histórica (maior de hoje)</b><div class="ops">${ord("vmax", "Menor → maior", "Maior → menor")}</div>`;
  else if (popCol === "parado") html = `<b>Parado há</b><div class="ops">${ord("parado", "Menos tempo primeiro", "Mais tempo primeiro")}</div>`;
  else {
    const campo = popCol, valor = { veic: (v) => v.veiculo, rast: (v) => v.rastreador, area: areaDe }[campo];
    const todos = [...new Set(E.veiculos.map(valor))].sort();
    const marcados = new Set(fv[campo].length ? fv[campo] : todos);
    const vis = todos.filter((x) => !popBusca || x.toUpperCase().includes(popBusca.toUpperCase()));
    html = `<b>${{ veic: "Veículo", rast: "Rastreador", area: "Área atual" }[campo]}</b>
      <input id="pop_busca" placeholder="Pesquisar" value="${esc(popBusca)}">
      <label class="lin"><input type="checkbox" data-pop-todos="1" ${vis.every((x) => marcados.has(x)) ? "checked" : ""}> (Selecionar tudo)</label>
      <div class="lista">${vis.map((x) => `<label class="lin"><input type="checkbox" data-pop-val="${esc(x)}" ${marcados.has(x) ? "checked" : ""}> ${esc(x)}</label>`).join("")}</div>
      <div class="ops"><button class="mini" data-pop-ok="1">OK</button> <button class="mini" data-pop-limpar="1">Limpar filtro</button></div>`;
  }
  pop.innerHTML = html;
  pop.dataset.aberto = "1";
  pop.classList.add("on");
}
function fecharPop() { popCol = null; popBusca = ""; const p = $("fv_pop"); if (p) { p.classList.remove("on"); p.innerHTML = ""; delete p.dataset.aberto; } }
function redesenharVeic() { salvarFv(); renderVeiculos({ ...PADRAO, ...(S.config || {}) }); }

document.addEventListener("click", (ev) => {
  const t = ev.target;
  const th = t.closest(".thf");
  if (th) { const c = th.dataset.col; fecharPop(); if (c !== popColAnterior) { popCol = c; desenharPop(); } popColAnterior = popCol; return; }
  if (t.closest("[data-limpar-fv]")) { fv.veic = []; fv.rast = []; fv.area = []; fecharPop(); redesenharVeic(); return; }
  const pop = t.closest("#fv_pop");
  if (!pop) { if (popCol) { fecharPop(); popColAnterior = null; } return; }
  const o = t.closest("[data-ordem]");
  if (o) { fv.ordem = o.dataset.ordem.split(":"); fecharPop(); popColAnterior = null; redesenharVeic(); return; }
  if (t.closest("[data-pop-todos]")) { pop.querySelectorAll("[data-pop-val]").forEach((c) => (c.checked = t.checked)); return; }
  if (t.closest("[data-pop-limpar]")) { fv[popCol] = []; fecharPop(); popColAnterior = null; redesenharVeic(); return; }
  if (t.closest("[data-pop-ok]")) {
    const campo = popCol, valor = { veic: (v) => v.veiculo, rast: (v) => v.rastreador, area: areaDe }[campo];
    const todos = [...new Set(E.veiculos.map(valor))];
    const marcados = new Set(fv[campo].length ? fv[campo] : todos);
    pop.querySelectorAll("[data-pop-val]").forEach((c) => (c.checked ? marcados.add(c.dataset.popVal) : marcados.delete(c.dataset.popVal)));
    fv[campo] = marcados.size === todos.length ? [] : [...marcados];
    fecharPop(); popColAnterior = null; redesenharVeic();
  }
});
let popColAnterior = null;
document.addEventListener("input", (ev) => {
  if (ev.target.id === "pop_busca") {
    popBusca = ev.target.value; const pos = ev.target.selectionStart;
    delete $("fv_pop").dataset.aberto; desenharPop();
    const i = $("pop_busca"); i.focus(); i.setSelectionRange(pos, pos);
  }
});

function htmlMidias(n) {
  if (!n.midias?.length) return n.midia ? `<div class="midias"><a class="semprevia" href="${esc(n.url)}" target="_blank">${n.midia === "vídeo" ? "▶ vídeo" : "📷 foto"} (abrir no X)</a></div>` : "";
  return `<div class="midias">${n.midias.map((m) => m.tipo === "foto"
    ? `<button class="mid" data-ver="foto" data-src="${esc(m.grande || m.src)}" data-post="${esc(n.url)}"><img loading="lazy" src="${esc(m.src)}"></button>`
    : `<button class="mid video" data-ver="video" data-src="${esc(m.src)}" data-post="${esc(n.url)}"><img loading="lazy" src="${esc(m.poster)}"><span>▶</span></button>`).join("")}</div>`;
}

// Visualizador: clicar na miniatura abre a foto ou o vídeo grande na própria página.
function abrirVisualizador(tipo, src, post) {
  const v = $("visualizador");
  if (tipo === "video" && !src) { window.open(post, "_blank"); return; }
  v.innerHTML = `<div class="fundo" data-fechar="1"></div><div class="caixa">
    ${tipo === "foto" ? `<img src="${esc(src)}">` : `<video src="${esc(src)}" controls autoplay playsinline></video>`}
    <div class="rodape"><a href="${esc(post)}" target="_blank">abrir no X</a> <button class="mini" data-fechar="1">Fechar (Esc)</button></div></div>`;
  v.classList.add("on");
  const vid = v.querySelector("video");
  if (vid) vid.onerror = () => { fecharVisualizador(); window.open(post, "_blank"); };
}
function fecharVisualizador() { const v = $("visualizador"); v.classList.remove("on"); v.innerHTML = ""; }
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { fecharVisualizador(); $("velPop")?.classList.remove("on"); }
  // Enter no motivo = Checado (paradas: volta no próximo degrau de 30 min) / Remover (desvios)
  if (e.key === "Enter" && e.target.classList?.contains("motivo")) {
    e.preventDefault();
    document.querySelector(`[data-acao="dispensar"][data-id="${CSS.escape(e.target.dataset.motivo)}"]`)?.click();
  }
});

// ---------------- Histórico de velocidade (acima de 100 km/h) ----------------
const diaISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let velPlaca = "", velDia = "";
function renderVel() {
  let pop = $("velPop");
  if (!pop) { pop = Object.assign(document.createElement("div"), { id: "velPop" }); document.body.appendChild(pop); }
  const hist = S.velocidades || {};
  const lista = hist[velDia]?.[velPlaca] || [];
  const dias = Object.keys(hist).filter((d) => d !== "max" && hist[d][velPlaca]?.length).sort().reverse();
  const br = (d) => d.split("-").reverse().slice(0, 2).join("/");
  pop.innerHTML = `<div class="fundo" data-velfechar="1"></div><div class="caixa">
    <div class="topo"><b>${esc(velPlaca)}</b> · velocidades acima de 100 km/h <button class="mini" data-velfechar="1" style="margin-left:auto">Fechar</button></div>
    <label>Dia: <input type="date" id="velDia" value="${velDia}" max="${diaISO(new Date())}"></label>
    ${dias.length ? `<div class="mut" style="margin:6px 0">Dias com registro: ${dias.slice(0, 20).map((d) => `<button class="mini" data-veldia="${d}">${br(d)}</button>`).join(" ")}</div>` : ""}
    ${lista.length ? `<table><tr><th>Hora</th><th>Velocidade</th><th>Local</th><th></th></tr>${lista.map(([h, k, la, lo]) => `<tr class="${k >= 120 ? "perigo" : "atencao"}"><td>${h}</td><td><b>${k} km/h</b></td><td>${esc(localDe(la, lo) || "")}</td>
      <td><a target="_blank" href="https://www.google.com/maps?q=${la},${lo}">mapa</a></td></tr>`).join("")}</table>` : '<div class="vazio">Nenhuma velocidade acima de 100 km/h neste dia.</div>'}
    <div class="mut" style="margin-top:6px">Lido da tela de veículos do Unitrac a cada minuto, enquanto o Chrome está aberto.</div></div>`;
  pop.classList.add("on");
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-vel]");
  if (a) { e.preventDefault(); velPlaca = a.dataset.vel; velDia = diaISO(new Date()); renderVel(); return; }
  const d = e.target.closest("[data-veldia]");
  if (d) { velDia = d.dataset.veldia; renderVel(); return; }
  if (e.target.closest("[data-velfechar]")) $("velPop")?.classList.remove("on");
});
document.addEventListener("change", (e) => { if (e.target.id === "velDia") { velDia = e.target.value || diaISO(new Date()); renderVel(); } });

// notícias já vistas: guardadas ao abrir a aba Notícias; em vermelho só as que chegaram depois
let vistas = new Set(JSON.parse(localStorage.noticiasVistas || "[]"));
let vistasAoAbrir = null;
function marcarVistas() {
  if (aba !== "noticias" || !E) return;
  if (!vistasAoAbrir) vistasAoAbrir = new Set(vistas);
  let mudou = false;
  for (const n of E.noticias) if (!vistas.has(n.id)) { vistas.add(n.id); mudou = true; }
  if (mudou) localStorage.noticiasVistas = JSON.stringify([...vistas].slice(-3000));
}
const noticiaNova = (n) => !(vistasAoAbrir || vistas).has(n.id);
// de onde vieram as notícias: do X deste computador ou do computador logado no X (via GitHub)
function fonteNoticias() {
  const f = S.noticiasPub || {};
  if (f.fonte === "X") return "Fonte: X deste computador" + (S.online?.token ? " (repassando aos outros computadores)." : ".");
  if (f.fonte === "compartilhado") {
    const h = f.recebidoEm ? new Date(f.recebidoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "?";
    const velho = f.recebidoEm && Date.now() - f.recebidoEm > 60 * 60000;
    const diag = f.erroX || f.abasX ? ` <b style="color:var(--yel)">· X deste computador: ${esc(f.erroX || "?")}${f.tentouX ? " (tentou às " + new Date(f.tentouX).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) + ")" : ""}. Abas do X: ${f.abasX || 0} (anônimas: ${f.abasAnon || 0}${f.abasDescartadas ? ", congeladas pelo Chrome: " + f.abasDescartadas : ""}). Permitido no anônimo: ${f.anonPermitido ? "sim" : "NÃO"}.</b>` : "";
    return `Recebidas de ${esc(f.recebidoDe || "outro computador")} (atualizadas às ${h})${velho ? ' <b style="color:var(--yel)">· sem atualizar há mais de 1 h: o computador logado no X está desligado ou deslogado?</b>' : "."}${diag}`;
  }
  if (f.erroX || f.abasX != null) return `<b style="color:var(--yel)">Não consegui ler o X: ${esc(f.erroX || "?")}. Abas do X abertas: ${f.abasX || 0} (anônimas: ${f.abasAnon || 0}). Permitido no anônimo: ${f.anonPermitido ? "sim" : "NÃO (chrome://extensions > Detalhes > Permitir no modo anônimo)"}.</b>`;
  return "";
}
function renderNoticias(cfg) {
  const tipo = TIPOS.find((t) => t[0] === filtros.cat) || TIPOS[0];
  const todas = E.noticias.filter((n) => (filtros.verDispN || !n.dispensado) && (!filtros.soAlta || n.alta));
  const contar = (t) => t[2] ? todas.filter((n) => n.categorias.some((c) => t[2].includes(c))).length : todas.length;
  const nts = tipo[2] ? todas.filter((n) => n.categorias.some((c) => tipo[2].includes(c))) : todas;
  const paginas = Math.max(1, Math.ceil(nts.length / POR_PAGINA));
  filtros.pag = Math.min(Math.max(1, filtros.pag), paginas);
  const pag = nts.slice((filtros.pag - 1) * POR_PAGINA, filtros.pag * POR_PAGINA);
  // só redesenha se mudou algo (para não interromper um vídeo que está tocando)
  const chave = JSON.stringify([atualizandoNot, fonteNoticias(), filtros, TIPOS.map(contar), pag.map((n) => [n.id, n.dispensado, n.cercas, n.local, n.midias, noticiaNova(n)])]);
  if (chave === chaveNoticias) return;
  chaveNoticias = chave;
  const paginador = paginas > 1 ? `<div class="paginas">
      <button class="mini" data-pag="${filtros.pag - 1}" ${filtros.pag === 1 ? "disabled" : ""}>‹ Anteriores</button>
      <span>Página ${filtros.pag} de ${paginas}</span>
      <button class="mini" data-pag="${filtros.pag + 1}" ${filtros.pag === paginas ? "disabled" : ""}>Próximas ›</button></div>` : "";
  $("noticias").innerHTML = `<div class="tipos"><button class="mini" data-acao="atualizarNoticias" ${atualizandoNot ? "disabled" : ""} style="margin-right:6px">${atualizandoNot ? "Atualizando…" : "🔄 Atualizar"}</button>${TIPOS.map((t) => `<button data-cat="${t[0]}" class="${t[0] === tipo[0] ? "on" : ""}">${t[1]} <span class="mut">${contar(t)}</span></button>`).join("")}</div>
    <div class="filtros"><label><input type="checkbox" data-filtro="verDispN" ${filtros.verDispN ? "checked" : ""}> mostrar removidas</label>
    <label><input type="checkbox" data-filtro="soAlta" ${filtros.soAlta ? "checked" : ""}> só importantes</label>
    <span class="mut">Últimas ${cfg.horasNoticias} h das contas do X. Atualiza a cada ${cfg.minNoticias} min. ${fonteNoticias()}</span></div>
    ${pag.map((n) => `<div class="noticia ${noticiaNova(n) ? "alta nova" : ""} ${n.dispensado ? "dim" : ""}">
      <div class="cab"><b>@${esc(n.conta)}</b> ${n.data} ${n.categorias.map((c) => `<span class="tag ${/Tiroteio|Roubo/.test(c) ? "red" : /Trânsito|Acidente/.test(c) ? "yel" : "blu"}">${c}</span>`).join("")}
      ${n.cercas.length ? `<span class="tag red">📍 ${n.cercas.map(esc).join(", ")}</span>` : ""}
      <span class="acoes"><a href="${esc(n.url)}" target="_blank">abrir no X</a> ${botaoDisp("noticia:" + n.id, n.dispensado)}</span></div>
      <div class="local">📍 ${n.local?.length ? n.local.map(esc).join(" · ") : '<span class="mut">local não informado</span>'}</div>
      <div>${esc(n.texto)}</div>${htmlMidias(n)}</div>`).join("") || '<div class="vazio">Nada relevante nas últimas horas.</div>'}
    ${paginador}`;
}

document.addEventListener("click", (ev) => {
  const vz = ev.target.closest("[data-ver],[data-fechar]");
  if (vz) { if (vz.dataset.fechar) fecharVisualizador(); else abrirVisualizador(vz.dataset.ver, vz.dataset.src, vz.dataset.post); return; }
  const b = ev.target.closest("[data-cat],[data-pag]");
  if (!b) return;
  if (b.dataset.cat) { filtros.cat = b.dataset.cat; filtros.pag = 1; }
  else { filtros.pag = Number(b.dataset.pag); }
  renderNoticias({ ...PADRAO, ...(S.config || {}) });
  if (b.dataset.pag) $("noticias").scrollIntoView({ block: "start" });
});
document.addEventListener("change", (ev) => {
  const f = ev.target.dataset?.filtro;
  if (f) { filtros[f] = ev.target.checked; filtros.pag = 1; carregar(); }
});
// ENTREGAS (dados do Histórico de Posições + Data Realização, calculados no background a cada leitura do mapa)
const entAbertos = new Set();
const hhmm = (t) => (t ? new Date(t).toTimeString().slice(0, 5) : "—");
const durTxt = (m) => (m == null ? "" : m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m` : `${m}m`);
const ST = { feito: ["grn", "feito"], confirmado: ["grn", "feito (confirmado)"], finalizado: ["grn", "feito (voltou à base)"], perto: ["grn", "feito (parou perto)"], naofeito: ["red", "não feito"], pendente: ["yel", "pendente"] };
function renderEntregas() {
  const el = $("entregas"); if (!el) return;
  if (document.activeElement?.classList.contains("entIn")) return; // não apaga o que está sendo digitado
  const e = S.entregas;
  if (!e?.carros?.length) { el.innerHTML = `<div class="filtros">${botaoAtualizar()}</div><div class="vazio">Ainda sem dados de entregas. Eles chegam junto com a leitura do mapa (a cada 10 min) com a aba do Unitrac aberta.</div>`; return; }
  const linhaCarro = (c) => {
    const ab = entAbertos.has(c.veicId);
    const nV = (c.viagens || []).length, esp = c.itens.some((x) => x.st === "espera");
    const sit = c.retorno ? (esp ? `<span class="tag yel">na base desde ${hhmm(c.retorno)} · falta cliente (2ª saída?)</span>` : `<span class="tag">terminou ${hhmm(c.retorno)}</span>`)
      : c.fimLonge ? `<span class="tag">terminou (saiu da região da rota)</span>`
      : c.saida ? `<span class="tag blu">${nV > 1 ? nV + "ª saída" : "em rota"}</span>` : c.semRastreador ? "" : '<span class="tag yel">não saiu</span>';
    const cls = c.retorno && c.faltam ? "yel" : "";
    // enguiço (Yago 18/12): você marca na coluna Problema; aparece na Situação até clicar em Resolvido
    const eng = (S.enguicos || {})[`${diaHoje()}|${c.placa}`] || [];
    const aberto = eng.find((x) => !x.fim);
    const sitEng = aberto ? `<span class="tag red">enguiçado</span> ` : "";
    const histEng = eng.filter((x) => x.fim).map((x) => `<span class="tag" title="Enguiçou e voltou para a rota">enguiçou (resolvido)</span>`).join(" ");
    const colProb = LEITURA ? (aberto ? "enguiçado" : "") : aberto ? `<button class="mini" data-acao="carroResolvido" data-placa="${esc(c.placa)}">Resolvido</button>`
      : `<button class="mini" data-acao="carroEnguicado" data-placa="${esc(c.placa)}">Enguiçado</button>`;
    // socorro (Yago 18/12): outro carro foi ajudar e ficou com os clientes que faltavam
    const socorridoPor = [...new Set((S.entregas?.carros || []).filter((o) => o.socorro).flatMap((o) => o.itens.filter((x) => x.trocaMotivo === "socorro" && x.trocadaDe === c.placaReal).map(() => o.placaReal)))];
    const colSoc = c.socorro ? `<span class="tag yel">socorrendo ${esc(c.socorroDe)}</span>`
      : socorridoPor.length ? `<span class="tag yel">socorrido por ${esc(socorridoPor.join(", "))}</span>${LEITURA ? "" : ` <button class="mini" data-acao="desfazerSocorro" data-placa="${esc(c.placaReal || c.placa)}">desfazer</button>`}`
      : LEITURA || c.semRastreador && !c.total ? "" : `<button class="mini" data-acao="carroSocorro" data-placa="${esc(c.placaReal || c.placa)}" data-id="${esc(c.veicId)}">Socorro</button>`;
    // Yago 23/12: km da saída até o fim da rota; enquanto está na rua, mostra o parcial
    const colKm = c.km == null ? "—" : c.kmAndamento ? `<span title="Parcial: a rota ainda não terminou">${c.km.toLocaleString("pt-BR")} km <span class="mut">até agora</span></span>`
      : `<b>${c.km.toLocaleString("pt-BR")} km</b>${c.kmFim ? ` <span class="mut">até ${hhmm(c.kmFim)}</span>` : ""}`;
    // Yago 18/12: carro que terminou (voltou para a empresa ou fez todas as notas) = linha verde. Enguiçado não fica verde.
    const terminou = !aberto && c.total > 0 && (c.retorno || c.faltam === 0);
    let h = `<tr class="${terminou ? "fimEnt" : cls}" data-acao="abrirCarro" data-id="${esc(c.veicId)}" style="cursor:pointer"><td>${ab ? "▾" : "▸"} <b>${esc(c.placa)}</b></td>
      <td><b>${c.feitas}</b> de ${c.total}${c.provaveis ? ` <span class="mut">(${c.provaveis} confirmado${c.provaveis > 1 ? "s" : ""})</span>` : ""}</td>
      <td>${c.faltam ? `<b style="color:var(--yel)">${c.faltam}</b>` : "0"}</td>
      <td>${(c.viagens || []).length > 1 ? c.viagens.map((v, i) => `${i + 1}ª ${hhmm(v[0])}${v[1] ? "–" + hhmm(v[1]) : ""}`).join("<br>") : hhmm(c.saida)}</td><td>${hhmm(c.primeira)}</td><td>${hhmm(c.ultima)}</td><td>${c.mediaMin != null ? durTxt(c.mediaMin) : "—"}</td><td>${sitEng}${aberto ? "" : sit}${histEng ? " " + histEng : ""}${c.semRastreador ? ' <span class="tag yel">sem rastreador</span>' : c.semHistorico ? ' <span class="tag yel">sem histórico</span>' : ""}${c.primSemSinal ? ' <span class="tag yel" title="Posições do SEC/Guardian">primário sem sinal · usando secundário</span>' : c.viaSec ? ' <span class="tag" title="Buracos do primário completados com o secundário">+ secundário</span>' : ""}</td><td style="white-space:nowrap">${colKm}</td><td>${colProb}</td><td>${colSoc}</td><td></td></tr>`;
    if (ab) {
      const bt = (acao, x, txt) => `<button class="mini" data-acao="${acao}" data-c15="${esc((x.c15s || [x.c15]).join(","))}">${txt}</button>`;
      const linhaCli = (x) => {
        const [cor, txt] = x.fimLonge ? ["grn", "feito (saiu da região da rota)"] : ST[x.st] || ["", x.st];
        const hora = x.chegada ? `${hhmm(x.chegada)}${x.noLocal ? " → agora" : x.saida ? " às " + hhmm(x.saida) : ""}${x.min != null ? ` (${durTxt(x.min)})` : ""}` : "—";
        const dica = x.stAuto === "feita" && x.real ? `Unitrac registrou ${hhmm(x.real)}`
          : x.st === "perto" && x.dist != null ? `carro parou${x.min != null ? " " + durTxt(x.min) : ""} a ${x.dist} m`
          : x.stAuto === "provavel" ? `carro parou a ${x.dist} m${x.dist > 150 ? " (entrega a pé?)" : ""}`
          : x.stAuto === "passou" ? (x.dist != null ? `passou a ${x.dist} m, sem parar` : "Unitrac marcou passagem") : "";
        const troca = x.trocaMotivo === "2saida" ? `<span class="tag yel">2ª saída · era ${esc(x.trocadaDe)}</span>`
          : x.trocaMotivo === "problema" ? `<span class="tag red">problema · era ${esc(x.trocadaDe)}</span>`
          : x.trocaMotivo === "socorro" ? `<span class="tag yel">socorro · era ${esc(x.trocadaDe)}</span>` : "";
        const botoes = LEITURA ? "" : [
          x.st === "naofeito" || x.st === "pendente" ? bt("cliConfirmar", x, "Confirmar") : "",
          x.st === "confirmado" || x.st === "pendente" ? bt("cliDesfazer", x, "Desfazer") : "",
          ["naofeito", "confirmado", "finalizado", "perto"].includes(x.st) ? bt("cliPendente", x, "Pendente") : "",
          bt("cli2saida", x, "2ª saída"), bt("cliProblema", x, "Problema"),
          ["2saida", "problema", "socorro"].includes(x.trocaMotivo) ? bt("cliVoltar", x, "voltar p/ " + esc(x.trocadaDe)) : "",
        ].filter(Boolean).join(" ");
        return `<tr><td style="width:150px">${hora}</td><td>${esc(x.nome)}${x.codigo ? ` <span class="mut">cód. ${esc(x.codigo)}</span>` : ""}</td>
          <td><span class="tag ${cor}">${txt}</span>${troca}</td><td class="mut">${esc(dica)}</td><td style="white-space:nowrap">${botoes}</td></tr>`;
      };
      const temMovidos = c.itens.some((x) => ["2saida", "problema", "socorro"].includes(x.trocaMotivo));
      const renomear = !LEITURA && temMovidos ? `<div style="margin:6px 0">Placa desta lista: <input class="entIn" id="rn_${esc(c.veicId)}" list="placasEnt" value="${esc(c.placaReal || c.placa)}" style="width:100px"> <button class="mini" data-acao="renomearPlaca" data-placa="${esc(c.placaReal || c.placa)}" data-soc="${c.socorro ? 1 : ""}" data-id="${esc(c.veicId)}">trocar</button> <span class="mut">(muda todos os clientes de 2ª saída / problema que estão nesta placa)</span></div>` : "";
      const grupos = c.rotas.length ? c.rotas : [{ rota: "", n: c.itens.length }];
      h += `<tr><td colspan="12" style="padding:4px 4px 10px 28px">${renomear}${grupos.map((g) => {
        const its = c.itens.filter((x) => (x.rota || "") === g.rota);
        const cab = g.rota ? `<div style="margin:6px 0 4px"><b>Rota ${esc(g.rota)}</b> <span class="mut">(${its.length} clientes${g.trocadaDe && !its.some((x) => ["2saida", "problema", "socorro"].includes(x.trocaMotivo)) ? `, lançada em ${esc(g.trocadaDe)}` : ""})</span>
          ${LEITURA || its.every((x) => ["2saida", "problema", "socorro"].includes(x.trocaMotivo)) ? "" : ` · placa que fez a rota: <input class="entIn" id="tp_${esc(g.rota)}" list="placasEnt" value="${esc(c.placa)}" style="width:100px"> <button class="mini" data-acao="trocarPlaca" data-rota="${esc(g.rota)}">trocar</button>`}</div>` : "";
        return cab + `<table>${its.map(linhaCli).join("")}</table>`;
      }).join("")}</td></tr>`;
    }
    return h;
  };
  el.innerHTML = `<div class="filtros">${botaoAtualizar()} <button class="mini" data-acao="abrirTodos">${entAbertos.size ? "Fechar todos" : "Abrir todos"}</button>
    <span class="mut">Clique na placa para ver cliente por cliente.</span></div>
    <div class="cards">
      <div class="card grn"><b>${e.feitas}</b><span>clientes feitos (de ${e.total})${e.provaveis ? ` · ${e.provaveis} confirmados por você` : ""}</span></div>
      <div class="card ${e.faltam ? "red" : ""}"><b>${e.faltam}</b><span>não feitos / pendentes</span></div>
    </div>
    <p class="mut"><b>Feito</b> = o Unitrac registrou (o carro parou no raio do cliente), o carro parou perto do cliente (até 150 m por 2+ min, até 450 m por 4+ min, ou até 650 m por 25+ min e saiu), o carro já voltou para a base ou você clicou em <b>Confirmar</b>. O resto fica <b>não feito</b>. A dica ao lado (ex.: "carro parou a 300 m") ajuda a decidir. <b>2ª saída</b> e <b>Problema</b> passam o cliente para outra placa (pode ser fictícia, ex.: AAA-1111, e depois você troca pela certa).</p>
    <datalist id="placasEnt">${[...new Set((S.brutos?.mapa?.veiculos || []).filter((v) => !/SECUND/i.test(v.grupo || "")).map((v) => v.placa))].sort().map((p) => `<option value="${esc(p)}">`).join("")}</datalist>
    <table><tr><th>Placa</th><th>Entregas</th><th>Faltam</th><th>Saiu da base</th><th>1ª entrega</th><th>Última</th><th>Tempo médio</th><th>Situação</th><th title="Da saída da base até o fim da rota (volta à base ou parada final em oficina, lava-jato, base LP etc.)">Quilometragem</th><th>Problema</th><th>Socorro</th><th style="text-align:center"><button class="mini" data-acao="levantamento" title="Gerar levantamento (placa - notas que faltam)" style="font-size:15px;padding:2px 8px">📄</button></th></tr>
    ${e.carros.map(linhaCarro).join("")}</table>`;
}

function textoOnline() {
  const o = S.online || {}, st = S.onlineStatus || {}, h = (t) => (t ? new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
  if (!o.senha) return "Desligado.";
  const papel = o.token ? "Pode alterar" : "Só visualização";
  return `${papel}. ${st.erro ? "⚠️ " + st.erro : o.token ? (st.lido ? "Sincronizado " + h(st.lido) + (st.enviado ? ", último envio " + h(st.enviado) : "") + "." : "Sincronizando…") : st.versaoDe ? "Marcações de " + new Date(st.versaoDe).toLocaleString("pt-BR", { hour: "2-digit", minute: "2-digit" }) + " (lido " + h(st.lido) + ")." : "Aguardando…"}`;
}
// Itens compartilhados que cada botão altera (para o aviso de conflito)
function chavesDaAcao(acao, b) {
  const d = diaHoje(), c15 = b.dataset.c15, carros = S.entregas?.carros || [];
  const cliDoCarro = (id) => (carros.find((o) => o.veicId === id)?.itens || []).flatMap((x) => (x.c15s || [x.c15]).map((k) => `trocasPlaca|${d}|c:${k}`));
  switch (acao) {
    case "apagarRast": return [`rastReg|${b.dataset.id}`];
    case "atApagar": return [`pontosAtencao|${b.dataset.id}`];
    case "atSalvarNomes": case "atEditar": case "atChecado": case "atDesfazerCheck": return [`atencaoNomes|${b.dataset.id}`];
    case "dispensar": case "restaurar": return [`dispensados|${b.dataset.id}`, `motivos|${b.dataset.id}`];
    case "trocarPlaca": return [`trocasPlaca|${d}|${b.dataset.rota}`];
    case "renomearPlaca": return cliDoCarro(b.dataset.id);
    case "cliConfirmar": case "cliDesfazer": case "cliPendente": return c15.split(",").map((k) => `statusCli|${d}|${k}`);
    case "cli2saida": case "cliProblema": case "cliVoltar": return c15.split(",").map((k) => `trocasPlaca|${d}|c:${k}`);
    case "carroEnguicado": case "carroResolvido": return [`enguicos|${d}|${b.dataset.placa}`];
    case "carroSocorro": return [`enguicos|${d}|${b.dataset.placa}`, ...cliDoCarro(b.dataset.id)];
    case "desfazerSocorro": return [`enguicos|${d}|${b.dataset.placa}`, ...carros.filter((o) => o.socorro).flatMap((o) => o.itens).filter((x) => x.trocadaDe === b.dataset.placa).flatMap((x) => (x.c15s || [x.c15]).map((k) => `trocasPlaca|${d}|c:${k}`))];
  }
  return [];
}
async function semConflito(chaves) {
  if (!S.online?.token) return true;
  let r;
  try { r = await chrome.runtime.sendMessage({ tipo: "checarConflito", chaves }); } catch { return true; }
  if (!r?.ok || !r.conflitos?.length) return true; // sem internet: segue (sincroniza depois)
  const c = r.conflitos.sort((a, b) => b.t - a.t)[0];
  const quem = c.por ? `"${c.por}"` : "Outro computador";
  const ok = confirm(`⚠️ ${quem} já alterou isso às ${new Date(c.t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} e esta tela ainda não tem essa alteração.\n\nOK = alterar assim mesmo (a sua vale)\nCancelar = atualizar a página com a versão nova`);
  if (ok) return true;
  await chrome.runtime.sendMessage({ tipo: "syncAgora" }).catch(() => {});
  location.reload();
  return false;
}
const diaHoje = () => +new Date(new Date().toDateString());
async function marcarSocorro(acao, b) {
  const de = b.dataset.placa, dia0 = diaHoje();
  const { trocasPlaca = {} } = await chrome.storage.local.get("trocasPlaca");
  if (acao === "desfazerSocorro") {
    if (!confirm(`Desfazer o socorro do ${de}? Os clientes voltam para ele.`)) return;
    const movidos = (S.entregas?.carros || []).filter((o) => o.socorro).flatMap((o) => o.itens).filter((x) => x.trocaMotivo === "socorro" && x.trocadaDe === de);
    for (const x of movidos) for (const c15 of x.c15s || [x.c15]) delete trocasPlaca[chaveCli(dia0, c15)];
  } else {
    const carro = (S.entregas?.carros || []).find((o) => o.veicId === b.dataset.id);
    const faltam = (carro?.itens || []).filter((x) => !["feito", "confirmado", "finalizado", "perto"].includes(x.st));
    if (!faltam.length) return alert(`O ${de} não tem clientes faltando.`);
    const placa = fmtPlaca(prompt(`Socorro do ${de}: qual placa foi socorrer?\nOs ${faltam.length} clientes que faltam vão para "PLACA Socorro".`, "") || "");
    if (!placa) return;
    for (const x of faltam) for (const c15 of x.c15s || [x.c15]) trocasPlaca[chaveCli(dia0, c15)] = { placa, motivo: "socorro" };
    // o carro socorrido fica como enguiçado (se ainda não estava)
    const { enguicos = {} } = await chrome.storage.local.get("enguicos");
    const k = `${dia0}|${de}`, lista = enguicos[k] || [];
    if (!lista.some((x) => !x.fim)) { lista.push({ ini: Date.now(), fim: null }); enguicos[k] = lista; await chrome.storage.local.set({ enguicos }); }
  }
  await chrome.storage.local.set({ trocasPlaca });
}
async function marcarEnguico(acao, placa) {
  const agora = new Date().toTimeString().slice(0, 5);
  if (!confirm(acao === "carroEnguicado" ? `Confirmar que o ${placa} está ENGUIÇADO (desde ${agora})?` : `Confirmar que o problema do ${placa} foi RESOLVIDO e ele voltou para a rota (${agora})?`)) return;
  const { enguicos = {} } = await chrome.storage.local.get("enguicos");
  const k = `${diaHoje()}|${placa}`, lista = enguicos[k] || [];
  if (acao === "carroEnguicado") lista.push({ ini: Date.now(), fim: null });
  else { const a = lista.find((x) => !x.fim); if (a) a.fim = Date.now(); }
  enguicos[k] = lista;
  for (const kk of Object.keys(enguicos)) if (+kk.split("|")[0] < diaHoje() - 30 * 864e5) delete enguicos[kk];
  await chrome.storage.local.set({ enguicos });
}
async function acaoEntregas(acao, b) {
  const dia0 = +new Date(new Date().toDateString());
  if (acao === "trocarPlaca") {
    const rota = b.dataset.rota, val = fmtPlaca($("tp_" + rota)?.value || "");
    const { trocasPlaca = {} } = await chrome.storage.local.get("trocasPlaca");
    const orig = (S.brutos?.mapa?.clientes || []).find((c) => c.rota === rota)?.veiculo || "";
    if (!val || fmtPlaca(orig) === val) delete trocasPlaca[chaveTroca(dia0, rota)]; else trocasPlaca[chaveTroca(dia0, rota)] = val;
    for (const k of Object.keys(trocasPlaca)) if (+k.split("|")[0] < dia0 - 30 * 864e5) delete trocasPlaca[k];
    document.activeElement?.blur();
    await chrome.storage.local.set({ trocasPlaca });
  } else if (acao === "renomearPlaca") {
    const de = fmtPlaca(b.dataset.placa), para = fmtPlaca($("rn_" + b.dataset.id)?.value || "");
    if (!para || para === de) return;
    const { trocasPlaca = {} } = await chrome.storage.local.get("trocasPlaca");
    for (const [k, v] of Object.entries(trocasPlaca)) if (+k.split("|")[0] === dia0 && v && typeof v === "object" && fmtPlaca(v.placa) === de && (v.motivo === "socorro") === !!b.dataset.soc) v.placa = para;
    document.activeElement?.blur();
    await chrome.storage.local.set({ trocasPlaca });
  } else if (["cliConfirmar", "cliDesfazer", "cliPendente"].includes(acao)) {
    const { statusCli = {} } = await chrome.storage.local.get("statusCli");
    for (const c15 of b.dataset.c15.split(",")) {
      const k = `${dia0}|${c15}`;
      if (acao === "cliDesfazer") delete statusCli[k]; else statusCli[k] = acao === "cliConfirmar" ? "confirmado" : "pendente";
    }
    for (const kk of Object.keys(statusCli)) if (+kk.split("|")[0] < dia0 - 30 * 864e5) delete statusCli[kk];
    await chrome.storage.local.set({ statusCli });
  } else if (["cli2saida", "cliProblema", "cliVoltar"].includes(acao)) {
    const { trocasPlaca = {} } = await chrome.storage.local.get("trocasPlaca");
    const ks = b.dataset.c15.split(",");
    if (acao === "cliVoltar") for (const c15 of ks) delete trocasPlaca[chaveCli(dia0, c15)];
    else {
      const item = (S.entregas?.carros || []).flatMap((c) => c.itens).find((x) => (x.c15s || [x.c15]).includes(ks[0]));
      const placa = fmtPlaca(prompt(`${acao === "cli2saida" ? "2ª saída" : "Problema / socorro"}: qual placa vai fazer ${item?.nome || "este cliente"}?\n(pode ser fictícia, ex.: AAA-1111)`, "") || "");
      if (!placa) return;
      for (const c15 of ks) trocasPlaca[chaveCli(dia0, c15)] = { placa, motivo: acao === "cli2saida" ? "2saida" : "problema" };
    }
    for (const kk of Object.keys(trocasPlaca)) if (+kk.split("|")[0] < dia0 - 30 * 864e5) delete trocasPlaca[kk];
    await chrome.storage.local.set({ trocasPlaca });
  }
}
document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" || !ev.target.classList?.contains("entIn")) return;
  ev.target.nextElementSibling?.click();
});

// ---------------- RASTREADORES ----------------
const TIPOS_RAST = { semsinal: ["red", "Sem sinal 30+ min"], semrast: ["red", "Sem rastreador"], tensao: ["yel", "Variação elétrica"], bloqueio: ["red", "Bloqueio Guardian"], semsec: ["", "Sem secundário"], outro: ["", "Outro"] };
// ---------------- Notas (Yago 22/12): Paradas prioritárias do IntegraNog, da nota mais alta para a mais baixa ----------------
let atualizandoNotas = false;
const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// Yago 22/12: feito/não feito vem da aba Entregas (pelo código do cliente); Chegada/Saída editáveis (preenchimento manual = feito)
const chaveNota = (n) => `${n.dia || ""}|${n.codigo}|${n.placa}`;
function enderecoCurto(e) { // "RUA X, 111 - LOJA - BAIRRO - CIDADE/RJ" -> "RUA X, 111 - BAIRRO"
  const p = String(e || "").split(" - ").map((x) => x.trim()).filter(Boolean);
  if (p.length >= 3) return `${p[0]} - ${p[p.length - 2]}`;
  return p[0] || "";
}
function entregaDaNota(n) {
  const pb = placaBase(n.placa);
  const cands = (S.entregas?.carros || []).flatMap((c) => c.itens.filter((x) => String(x.codigo) === String(n.codigo)).map((x) => ({ x, c })));
  return (cands.find(({ c }) => placaBase(c.placaReal || c.placa) === pb) || cands[0]) || null;
}
function renderNotas() {
  const el = $("notas"); if (!el) return;
  if (el.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return; // não apaga o que você está digitando
  const N = S.notasPrio || {}, hoje = new Date();
  const diaISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  const doDia = N.dia === diaISO;
  const man = S.notasManual || {};
  const hhmm = (t) => t ? new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
  const notas = (doDia ? [...(N.notas || [])] : []).sort((a, b) => b.valor - a.valor).map((n) => {
    const k = chaveNota({ ...n, dia: diaISO }), m = man[k] || {};
    const e = entregaDaNota(n), it = e?.x;
    const feitoEnt = it && ["feito", "confirmado", "finalizado", "perto"].includes(it.st);
    const manual = !!(m.chegada || m.saida);
    const chegada = m.chegada || (it?.chegada && feitoEnt ? hhmm(it.chegada) : "") || n.chegada || "";
    const saida = m.saida || (it?.saida && feitoEnt ? hhmm(it.saida) : "") || n.saida || "";
    const [cor, txt] = manual ? ["grn", "feito (manual)"] : feitoEnt ? (it.fimLonge ? ["grn", "feito (saiu da região da rota)"] : ST[it.st]) : it ? ["red", "não feito"] : ["yel", "não achei na aba Entregas"];
    return { ...n, k, chegada, saida, cor, txt, feito: manual || !!feitoEnt, placaEnt: e && placaBase(e.c.placaReal || e.c.placa) !== placaBase(n.placa) ? e.c.placa : "" };
  });
  const botao = `<button class="mini" data-acao="atualizarNotas" ${atualizandoNotas ? "disabled" : ""}>${atualizandoNotas ? "Atualizando…" : "🔄 Atualizar"}</button>`;
  const info = [doDia && N.lidoEm ? `Lido do IntegraNog às ${hhmm(N.lidoEm)}.` : "", "Paradas prioritárias do dia (IntegraNog > Monitoramento > Hoje). Feito / não feito vem da aba Entregas; se faltar, digite a chegada e a saída (Enter ou clique fora para gravar)."].filter(Boolean).join(" ");
  const avisos = [N.erro && (!N.lidoEm || (N.tentouEm || 0) > N.lidoEm) ? `⚠️ ${esc(N.erro)}` : "", doDia && N.filtro ? `⚠️ ${esc(N.filtro)}` : ""].filter(Boolean);
  const total = notas.reduce((s, n) => s + n.valor, 0), pend = notas.filter((n) => !n.feito).length;
  const chave = JSON.stringify([atualizandoNotas, N.lidoEm, N.tentouEm, N.erro, N.filtro, notas]);
  if (el.dataset.chave === chave) return;
  el.dataset.chave = chave;
  const inp = (n, campo) => `<input class="notaHora" data-k="${esc(n.k)}" data-campo="${campo}" value="${esc(n[campo])}" placeholder="--:--" maxlength="5" style="width:58px;text-align:center">`;
  el.innerHTML = `<div class="filtros">${botao} <span class="mut">${info}</span></div>
    ${avisos.length ? `<div class="aviso">${avisos.join("<br>")}</div>` : ""}
    ${!doDia || (N.semRomaneio && !notas.length) ? `<div class="vazio">${doDia && N.semRomaneio ? "O romaneio de hoje ainda não foi importado no IntegraNog. Quando for, clique em Atualizar." : "Ainda sem notas de hoje. Deixe o IntegraNog aberto em Monitoramento > Hoje e clique em Atualizar."}</div>`
      : !notas.length ? '<div class="vazio">Nenhuma parada prioritária hoje.</div>'
      : `<div class="cards"><div class="card"><b>${notas.length}</b><span>paradas prioritárias</span></div><div class="card"><b>${brl(total)}</b><span>valor total</span></div><div class="card ${pend ? "yel" : "grn"}"><b>${pend}</b><span>ainda não feitas</span></div></div>
      <table><tr><th>#</th><th>Valor</th><th>Placa</th><th>Cliente</th><th>Situação</th><th>Chegada</th><th>Saída</th><th>Tempo</th></tr>
      ${notas.map((n, i) => `<tr><td>${i + 1}</td><td><b>${brl(n.valor)}</b></td><td><b>${esc(placaBase(n.placa))}</b>${n.placaEnt ? `<div class="mut">feita por ${esc(n.placaEnt)}</div>` : ""}</td>
        <td>${esc(n.codigo)} - ${esc(n.cliente)}<div class="mut">${esc(enderecoCurto(n.endereco))}</div></td>
        <td><span class="tag ${n.cor}">${esc(n.txt)}</span>${n.alerta ? ` <span class="tag red">${esc(n.alerta)}</span>` : ""}</td>
        <td>${inp(n, "chegada")}</td><td>${inp(n, "saida")}</td><td>${tempoNota(n.chegada, n.saida)}</td></tr>`).join("")}</table>`}`;
}
// Yago 22/12: quanto tempo levou no cliente (saída − chegada), não editável
function tempoNota(a, b) {
  const m = (x) => { const r = /^(\d{1,2}):(\d{2})$/.exec(x || ""); return r ? +r[1] * 60 + +r[2] : null; };
  const ini = m(a), fim = m(b);
  if (ini == null || fim == null) return '<span class="mut">—</span>';
  let d = fim - ini; if (d < 0) d += 1440;
  return `<b>${d >= 60 ? Math.floor(d / 60) + "h" + String(d % 60).padStart(2, "0") : d + " min"}</b>`;
}
async function gravarNotaHora(input) {
  let v = input.value.trim().replace(/[^\d:]/g, "");
  if (/^\d{3,4}$/.test(v)) v = v.padStart(4, "0").replace(/(\d\d)(\d\d)/, "$1:$2");
  if (v && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)) { input.style.borderColor = "var(--red)"; return; }
  input.style.borderColor = "";
  const { notasManual = {} } = await chrome.storage.local.get("notasManual");
  const k = input.dataset.k, m = { ...(notasManual[k] || {}), [input.dataset.campo]: v ? v.padStart(5, "0") : "" };
  if (!m.chegada && !m.saida) delete notasManual[k]; else notasManual[k] = m;
  await chrome.storage.local.set({ notasManual });
}
document.addEventListener("change", (e) => { if (e.target.classList?.contains("notaHora")) gravarNotaHora(e.target); });
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.classList?.contains("notaHora")) e.target.blur(); });

// ---------------- Agendamentos (Yago 22/12): chamados de manutenção / socorro da NOGMIX no Unitrac ----------------
let atualizandoCham = false, agPlaca = "";
const dataBRms = (t) => { const m = /(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?/.exec(t || ""); return m ? +new Date(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : null; };
function placaDoChamado(v) { const m = /\(([^)]+)\)/.exec(v || ""); return placaBase((m ? m[1] : v || "").replace(/\s*SEC$/i, "")); }
function catChamado(l) {
  const tipo = (l["TIPO SERVIÇO"] || "").toUpperCase(), nat = (l["NATUREZA ATEND"] || "").toUpperCase();
  if (/SOCORRO T/.test(tipo) || (/SOCORRO/.test(nat) && !/MANUTEN/.test(tipo))) return "socorro";
  if (/MANUTEN/.test(tipo)) return "manut";
  return "";
}
function renderAgendamentos() {
  const el = $("agendamentos"); if (!el) return;
  const C = S.chamados || {};
  const hoje = new Date(), ini = (d) => +new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - d);
  const inicioMes = +new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const lista = (C.tec || []).map((l) => ({ ...l, placa: placaDoChamado(l["VEÍCULO"]), t: dataBRms(l["DATA SOLICITAÇÃO"]), cat: catChamado(l), cancel: /CANCEL/i.test(l["SITUAÇÃO"] || "") }));
  // um chamado do primário e outro do SEC no mesmo dia para a mesma coisa = 1 ocorrência
  const vistos = new Set(), conta = {};
  for (const l of lista) {
    if (!l.cat || l.cancel || !l.t) continue;
    const k = `${l.placa}|${l.cat}|${new Date(l.t).toDateString()}`; if (vistos.has(k)) continue; vistos.add(k);
    const c = (conta[l.placa] = conta[l.placa] || { manut: [0, 0, 0, 0], socorro: [0, 0, 0, 0] })[l.cat];
    if (l.t >= inicioMes) c[0]++; if (l.t >= ini(60)) c[1]++; if (l.t >= ini(90)) c[2]++; c[3]++;
  }
  // todos os veículos da NOGMIX (primários do mapa) + os que aparecem nos chamados
  const placas = new Set(Object.keys(conta));
  for (const v of S.brutos?.mapa?.veiculos || []) if (/NOGMIX/i.test(v.empresa || "") && !/SECUND|GUARDIAN/i.test((v.grupo || "") + " " + (v.ident || ""))) placas.add(placaBase(v.ident || v.placa, v.placa));
  const zero = { manut: [0, 0, 0, 0], socorro: [0, 0, 0, 0] };
  const linhas = [...placas].filter(Boolean).map((p) => ({ p, ...(conta[p] || zero) }))
    .sort((a, b) => (b.socorro[2] + b.manut[2]) - (a.socorro[2] + a.manut[2]) || (b.socorro[3] + b.manut[3]) - (a.socorro[3] + a.manut[3]) || a.p.localeCompare(b.p));
  const abertos = lista.filter((l) => !/CONCLU|CANCEL/i.test(l["SITUAÇÃO"] || "")).sort((a, b) => (b.t || 0) - (a.t || 0));
  const doCarro = agPlaca ? lista.filter((l) => l.placa === agPlaca).sort((a, b) => (b.t || 0) - (a.t || 0)) : [];
  const demais = (C.demais || []).map((l) => ({ ...l, t: dataBRms(l["DATA SOLICITAÇÃO"]) })).filter((l) => l.t && l.t >= ini(90)).sort((a, b) => b.t - a.t);
  const chave = JSON.stringify([atualizandoCham, C.lidoEm, C.tentouEm, C.erro, agPlaca, linhas.length, (C.tec || []).length, S.brutos?.mapa?.veiculos?.length]);
  if (el.dataset.chave === chave) return;
  el.dataset.chave = chave;
  const hh = (t) => t ? new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const n = (x, cor) => x ? `<b class="${cor}">${x}</b>` : '<span class="mut">0</span>';
  const tabChamados = (ls) => `<table><tr><th>Data</th><th>Veículo</th><th>Tipo</th><th>Situação</th><th>Agendado</th><th>Solicitação</th><th>Cód.</th></tr>
    ${ls.map((l) => `<tr class="${l.cancel ? "dim" : ""}"><td>${esc(l["DATA SOLICITAÇÃO"])}</td><td><b>${esc(l.placa)}</b><div class="mut">${esc(l["VEÍCULO"])}</div></td>
      <td><span class="tag ${l.cat === "socorro" ? "red" : l.cat === "manut" ? "yel" : ""}">${esc(l["TIPO SERVIÇO"] || "—")}</span>${l["NATUREZA ATEND"] ? `<div class="mut">${esc(l["NATUREZA ATEND"])}</div>` : ""}</td>
      <td>${esc(l["SITUAÇÃO"])}</td><td>${/\d/.test(l["DATA AGENDADA"] || "") ? esc(l["DATA AGENDADA"]) : "—"}</td><td class="mut">${esc(l["SOLICITAÇÃO"])}</td><td class="mut">${esc(l["CÓD"])}</td></tr>`).join("")}</table>`;
  el.innerHTML = `<div class="filtros"><button class="mini" data-acao="atualizarChamados" ${atualizandoCham ? "disabled" : ""}>${atualizandoCham ? "Atualizando…" : "🔄 Atualizar"}</button>
      <span class="mut">${C.lidoEm ? `Lido do Unitrac às ${hh(C.lidoEm)} (Suporte > Chamado Manutenções Técnicas e Demais Solicitações, só NOGMIX). Atualiza sozinho a cada 3 h.` : "Ainda não lido: clique em Atualizar (precisa da aba do Unitrac aberta e logada)."} Chamados cancelados não contam; primário + SEC no mesmo dia contam 1 vez. Clique na placa para ver os chamados dela.</span></div>
    ${C.erro && (!C.lidoEm || (C.tentouEm || 0) > C.lidoEm) ? `<div class="aviso">⚠️ ${esc(C.erro)}</div>` : ""}
    ${abertos.length ? `<h2>Chamados em aberto (${abertos.length})</h2>${tabChamados(abertos)}` : ""}
    <h2>Por veículo</h2>
    <table><tr><th rowspan="2">Placa</th><th colspan="4" style="text-align:center">Manutenções</th><th colspan="4" style="text-align:center">Socorros</th></tr>
      <tr><th>Esse mês</th><th>Em 60 dias</th><th>Em 90 dias</th><th>Histórico</th><th>Esse mês</th><th>Em 60 dias</th><th>Em 90 dias</th><th>Histórico</th></tr>
      ${linhas.map((x) => `<tr class="${x.p === agPlaca ? "atPend" : ""}"><td><button class="mini" data-acao="agPlaca" data-placa="${esc(x.p)}">${esc(x.p)}</button></td>
        ${x.manut.map((v) => `<td>${n(v, "")}</td>`).join("")}${x.socorro.map((v) => `<td>${n(v, "red")}</td>`).join("")}</tr>
        ${x.p === agPlaca ? `<tr><td colspan="9">${doCarro.length ? tabChamados(doCarro) : '<div class="vazio">Nenhum chamado desta placa.</div>'}</td></tr>` : ""}`).join("")}
    </table>
    ${demais.length ? `<h2>Demais solicitações (últimos 90 dias)</h2><table><tr><th>Data</th><th>Situação</th><th>Tipo</th><th>Solicitação</th><th>Ação realizada</th><th>Protocolo</th></tr>
      ${demais.map((l) => `<tr><td>${esc(l["DATA SOLICITAÇÃO"])}</td><td>${esc(l["SITUAÇÃO"])}</td><td>${esc(l["TIPO SERVIÇO"])}</td><td>${esc(l["SOLICITAÇÃO"])}</td><td class="mut">${esc(l["AÇÃO REALIZADA"])}</td><td class="mut">${esc(l["PROTOCOLO"])}</td></tr>`).join("")}</table>` : ""}`;
}

function renderRastreadores() {
  const el = $("rastreadores"); if (!el || !E) return;
  if (["motivo", "entIn"].some((c) => document.activeElement?.classList.contains(c)) && el.contains(document.activeElement)) return;
  const motivos = S.motivos || {};
  // automáticos (alertas + mapa) + carros sem rastreador vistos na aba Entregas (troca de placa)
  const auto = [...(E.rastreadores || [])];
  const dia = new Date().toLocaleDateString("pt-BR");
  for (const c of S.entregas?.carros || []) if (c.semRastreador) {
    const id = `rast:semrast:${dia}:${c.placaReal || c.placa}|-`;
    auto.push({ id, tipo: "semrast", placa: c.placaReal || c.placa, rastreador: "—", detalhe: `fazendo ${c.total} cliente${c.total > 1 ? "s" : ""} hoje sem rastreador (lançado na aba Entregas)`, emRota: true, dispensado: (S.dispensados || []).includes(id) });
  }
  const reg = Object.entries(S.rastReg || {}).map(([id, r]) => ({ ...r, id, manual: true }));
  // Yago 18/12: removidos COM observação = "Confirmados", numa lista separada no final
  const ehConf = (x) => x.dispensado && (motivos[x.id] || "").trim();
  const lista = auto.filter((x) => !ehConf(x) && (filtros.verDispR || !x.dispensado));
  const confirmados = auto.filter(ehConf);
  const cont = (t) => auto.filter((x) => x.tipo === t && !x.dispensado).length + reg.filter((x) => x.tipo === t).length;
  const tag = (t) => { const [cor, txt] = TIPOS_RAST[t] || ["", t]; return `<span class="tag ${cor}">${txt}</span>`; };
  // tempo sem sinal na coluna Problema: minutos (acima de 30), horas, dias, semanas, meses, anos
  const pl = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const tempoSemSinal = (m) => m < 60 ? pl(m, "minuto", "minutos") : m < 1440 ? pl(Math.floor(m / 60), "hora", "horas") : m < 10080 ? pl(Math.floor(m / 1440), "dia", "dias")
    : m < 43200 ? pl(Math.floor(m / 10080), "semana", "semanas") : m < 525600 ? pl(Math.floor(m / 43200), "mês", "meses") : pl(Math.floor(m / 525600), "ano", "anos");
  const tagProb = (x) => x.tipo === "semsinal" && x.min != null ? `<span class="tag red">Sem sinal · ${tempoSemSinal(x.min)}</span>` : tag(x.tipo);
  const zebra = (l) => { let z = false, ult = null; for (const x of l) { if (x.placa !== ult) { if (ult !== null) z = !z; ult = x.placa; } x._zb = z; } return l; };
  const linhaAuto = (x) => `<tr class="${x.dispensado ? "dim" : ""}${x._zb ? " zb" : ""}"><td><b>${esc(x.placa)}</b></td><td>${esc(x.rastreador)}</td><td style="white-space:nowrap">${tagProb(x)}</td><td>${esc(x.detalhe)}</td>
    <td>${x.emRota ? '<span class="tag blu">em rota</span>' : x.emRota === false ? '<span class="mut">sem rota</span>' : ""}</td>
    <td style="white-space:nowrap">${x.dispensado ? `<span class="mut">${esc(motivos[x.id] || "removido")}</span> ${botaoDisp(x.id, true)}`
      : LEITURA ? "" : `<input class="motivo" data-motivo="${esc(x.id)}" placeholder="observação (opcional)"> <button class="mini" data-acao="dispensar" data-id="${esc(x.id)}">Remover</button>`}</td></tr>`;
  const linhaConf = (x) => `<tr class="${x._zb ? "zb" : ""}"><td><b>${esc(x.placa)}</b></td><td>${esc(x.rastreador)}</td><td style="white-space:nowrap"><span class="tag grn">Confirmado</span> ${tagProb(x)}</td><td>${esc(x.detalhe)}<div style="margin-top:3px"><b>Obs.:</b> ${esc(motivos[x.id])}</div></td>
    <td>${x.emRota ? '<span class="tag blu">em rota</span>' : x.emRota === false ? '<span class="mut">sem rota</span>' : ""}</td><td style="white-space:nowrap">${LEITURA ? "" : botaoDisp(x.id, true)}</td></tr>`;
  const linhaReg = (x) => `<tr class="${x._zb ? "zb" : ""}"><td><b>${esc(x.placa)}</b></td><td>${esc(x.rastreador || "")}</td><td>${tag(x.tipo)}</td><td>${esc(x.obs || "")} <span class="mut">· registrado ${esc(x.quando || "")}${x.por ? " por " + esc(x.por) : ""}</span></td><td></td>
    <td>${LEITURA ? "" : `<button class="mini" data-acao="apagarRast" data-id="${esc(x.id)}">Remover</button>`}</td></tr>`;
  const cab = "<tr><th>Placa</th><th>Rastreador</th><th>Problema</th><th>Detalhe</th><th></th><th></th></tr>";
  const placas = [...new Set((S.brutos?.mapa?.veiculos || []).map((v) => v.placa))].sort();
  el.innerHTML = `<div class="filtros">${botaoAtualizar()} <label><input type="checkbox" data-filtro="verDispR" ${filtros.verDispR ? "checked" : ""}> mostrar removidos</label>
    <span class="mut">Tudo o que os alertas e o mapa mostram de problema de rastreador hoje. "Remover" tira da lista (com observação opcional). Use "Registrar" para anotar problemas que você sabe.</span></div>
    <div class="cards">${["semsinal", "semrast", "tensao", "bloqueio", "semsec"].map((t) => `<div class="card ${cont(t) ? TIPOS_RAST[t][0] : ""}"><b>${cont(t)}</b><span>${TIPOS_RAST[t][1].toLowerCase()}</span></div>`).join("")}</div>
    ${LEITURA ? "" : `<h2>Registrar</h2><div class="filtros"><input id="rg_placa" class="entIn" list="placasRast" placeholder="placa" style="width:110px">
      <datalist id="placasRast">${placas.map((p) => `<option value="${esc(p)}">`).join("")}</datalist>
      <select id="rg_rast" class="entIn"><option>PRIMÁRIO</option><option>SEC</option><option>GUARDIAN</option><option value="">—</option></select>
      <select id="rg_tipo" class="entIn">${Object.entries(TIPOS_RAST).map(([k, [, t]]) => `<option value="${k}">${t}</option>`).join("")}</select>
      <input id="rg_obs" class="entIn" placeholder="observação" style="width:340px"> <button class="mini" data-acao="registrarRast">Registrar</button></div>`}
    <h2>Registrados por vocês</h2>${reg.length ? `<table>${cab}${zebra(reg.sort((a, b) => (b.em || 0) - (a.em || 0))).map(linhaReg).join("")}</table>` : '<div class="vazio">Nenhum registro.</div>'}
    <h2>Detectados hoje</h2>${lista.length ? `<table>${cab}${zebra(lista).map(linhaAuto).join("")}</table>` : '<div class="vazio">Nenhum problema detectado. 👍</div>'}
    ${confirmados.length ? `<h2>Confirmados <span class="mut" style="font-weight:normal;font-size:13px">(removidos com observação)</span></h2><table>${cab}${zebra(confirmados).map(linhaConf).join("")}</table>` : ""}`;
}
async function acaoRast(acao, b) {
  const { rastReg = {} } = await chrome.storage.local.get("rastReg");
  if (acao === "apagarRast") {
    if (!confirm("Remover este registro?")) return;
    delete rastReg[b.dataset.id];
  } else {
    const placa = fmtPlaca($("rg_placa").value);
    if (!placa) { $("rg_placa").focus(); return; }
    const id = "r" + Date.now().toString(36);
    rastReg[id] = { placa, rastreador: $("rg_rast").value, tipo: $("rg_tipo").value, obs: $("rg_obs").value.trim(), em: Date.now(), quando: new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), por: S.online?.nome || "" };
    $("rg_placa").value = ""; $("rg_obs").value = ""; document.activeElement?.blur();
  }
  await chrome.storage.local.set({ rastReg });
}

chrome.storage.onChanged.addListener(() => carregar());
setInterval(carregar, 30000); // atualiza os tempos offline
carregar();

// ---------------- PONTOS DE ATENÇÃO (Yago 21/12: suspeita de desvio de carga) ----------------
// Mapa: "Desenhar círculo" -> clique no centro e arraste para fazer o raio (como no Paint).
// Toda parada de 3+ min dentro de um círculo vira um registro; vocês informam os entregadores.
let atMapa = null, atCamada = null, atDesenhando = false, atNovo = null, atCirculos = {}, atFiltro = "7";
const atHora = (t) => new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const atSemNome = () => Object.entries(S.atencaoEventos || {}).filter(([k, e]) => !(S.atencaoNomes || {})[k]?.nomes && !(S.atencaoNomes || {})[k]?.checado && S.pontosAtencao?.[e.ponto] && e.ini > Date.now() - 7 * 864e5).length;
function atIniciarMapa() {
  const el = $("atencao");
  if (!el || atMapa || typeof L === "undefined") return;
  el.innerHTML = `<div class="filtros">
      <button class="mini" id="at_desenhar">✏️ Desenhar círculo</button>
      <span id="at_dica" class="mut">Clique em "Desenhar círculo", depois clique no endereço e arraste para o lado para fazer o raio.</span></div>
    <div class="filtros"><input id="at_busca" class="entIn" list="at_clis" placeholder="procurar endereço (ex.: Rua André Cavalcanti, 10, Centro) ou colar lat, lon" style="width:420px"> <button class="mini" id="at_ir">Ir</button>
      <span id="at_res"></span>
      <span class="mut" style="margin-left:12px">Mapa:</span> <button class="mini" id="at_sat">Satélite</button> <button class="mini" id="at_ruas">Ruas</button></div>
    <div id="at_mapa" style="height:460px;border-radius:8px;margin-bottom:10px"></div>
    <div id="at_lista"></div>`;
  // Yago 21/12: só o estado do RJ (não deixa arrastar/afastar para MG, SP etc.)
  const RJ = L.latLngBounds([-23.45, -45.0], [-20.70, -40.90]);
  atMapa = L.map("at_mapa", { zoomControl: true, maxBounds: RJ, maxBoundsViscosity: 1, minZoom: 8 }).setView([-22.86, -43.35], 11);
  const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, bounds: RJ, attribution: "Esri" });
  const ruas = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, bounds: RJ, attribution: "Esri" });
  const rotulos = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, bounds: RJ });
  const usar = (q) => { [sat, ruas, rotulos].forEach((c) => atMapa.hasLayer(c) && atMapa.removeLayer(c)); (q === "sat" ? [sat, rotulos] : [ruas]).forEach((c) => c.addTo(atMapa)); localStorage.atMapaTipo = q; };
  usar(localStorage.atMapaTipo || "sat");
  $("at_sat").onclick = () => usar("sat"); $("at_ruas").onclick = () => usar("ruas");
  atCamada = L.layerGroup().addTo(atMapa);
  $("at_desenhar").onclick = () => {
    if (LEITURA) return alert("Este computador só visualiza (sem token do compartilhamento).");
    atDesenhando = !atDesenhando;
    atMapa.dragging[atDesenhando ? "disable" : "enable"]();
    $("at_mapa").style.cursor = atDesenhando ? "crosshair" : "";
    $("at_desenhar").textContent = atDesenhando ? "Cancelar desenho" : "✏️ Desenhar círculo";
    $("at_dica").textContent = atDesenhando ? "Clique no endereço e, sem soltar, arraste para o lado para fazer o raio." : 'Clique em "Desenhar círculo", depois clique no endereço e arraste para o lado para fazer o raio.';
  };
  atMapa.on("mousedown", (ev) => { if (!atDesenhando) return; atNovo = L.circle(ev.latlng, { radius: 1, color: "#f5a623", weight: 2, fillOpacity: 0.2 }).addTo(atMapa); });
  atMapa.on("mousemove", (ev) => { if (atNovo) { const r = Math.round(atNovo.getLatLng().distanceTo(ev.latlng)); atNovo.setRadius(r); $("at_dica").textContent = `Raio: ${r} m`; } });
  const terminar = async () => {
    if (!atNovo) return;
    const c = atNovo; atNovo = null;
    $("at_desenhar").click(); // sai do modo desenho
    const r = Math.round(c.getRadius()), p = c.getLatLng();
    if (r < 15) { atMapa.removeLayer(c); return alert("Círculo muito pequeno. Clique e ARRASTE para o lado para fazer o raio."); }
    const nome = (prompt(`Nome deste ponto de atenção (raio ${r} m):\nex.: Mercadinho da esquina - Rua X`, "") || "").trim();
    atMapa.removeLayer(c);
    if (!nome) return;
    const { pontosAtencao = {} } = await chrome.storage.local.get("pontosAtencao");
    const id = "pa" + Date.now().toString(36);
    pontosAtencao[id] = { nome, lat: +p.lat.toFixed(6), lon: +p.lng.toFixed(6), raio: r, em: Date.now(), por: S.online?.nome || "" };
    await chrome.storage.local.set({ pontosAtencao });
  };
  atMapa.on("mouseup", terminar);
  document.addEventListener("mouseup", terminar);
  // Yago 21/12: pesquisa por ENDEREÇO (geocodificador da Esri, o mesmo dono das imagens do mapa; só vai o texto digitado)
  const marcar = (lat, lon, txt) => { atCamada.clearLayers(); atMapa.setView([lat, lon], 18); L.circleMarker([lat, lon], { radius: 6, color: "#3b82f6", fillOpacity: 0.9 }).bindTooltip(txt, { permanent: true }).addTo(atCamada); };
  const ir = async () => {
    const t = $("at_busca").value.trim(); if (!t) return;
    const m = t.match(/^\s*(-?\d{1,2}[.,]\d+)\s*[,; ]\s*(-?\d{1,3}[.,]\d+)\s*$/);
    if (m) return marcar(+m[1].replace(",", "."), +m[2].replace(",", "."), "ponto");
    $("at_res").innerHTML = '<span class="mut">procurando…</span>';
    try {
      const u = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&maxLocations=6&countryCode=BRA&searchExtent=-44.95,-23.40,-40.90,-20.70&location=-43.35,-22.86&SingleLine=" + encodeURIComponent(t);
      const cs = ((await (await fetch(u)).json()).candidates || []).filter((c) => c.score >= 70);
      if (!cs.length) { $("at_res").innerHTML = '<span class="mut">Endereço não encontrado no estado do RJ. Tente com o bairro e a cidade.</span>'; return; }
      marcar(cs[0].location.y, cs[0].location.x, cs[0].address);
      $("at_res").innerHTML = cs.length > 1 ? '<span class="mut">Outros: </span>' + cs.slice(1).map((c, i) => `<button class="mini atRes" data-i="${i + 1}">${esc(c.address)}</button>`).join(" ") : "";
      $("at_res").querySelectorAll(".atRes").forEach((b) => (b.onclick = () => { const c = cs[+b.dataset.i]; marcar(c.location.y, c.location.x, c.address); }));
    } catch { $("at_res").innerHTML = '<span class="mut">Sem resposta da pesquisa de endereço. Tente de novo.</span>'; }
  };
  $("at_ir").onclick = ir;
}
function renderAtencao() {
  atIniciarMapa();
  if (!atMapa) { const el = $("atencao"); if (el && typeof L === "undefined") el.innerHTML = '<div class="aviso">O mapa não carregou (arquivo leaflet.js faltando). Atualize a extensão.</div>'; return; }
  if (aba === "atencao") setTimeout(() => atMapa.invalidateSize(), 50);
  const pontos = S.pontosAtencao || {}, nomes = S.atencaoNomes || {}, evs = S.atencaoEventos || {};
  // círculos no mapa
  const chaveDes = JSON.stringify(pontos);
  if (atCirculos._k !== chaveDes) {
    for (const [k, c] of Object.entries(atCirculos)) if (k !== "_k") atMapa.removeLayer(c);
    atCirculos = { _k: chaveDes };
    for (const [id, p] of Object.entries(pontos)) if (p) atCirculos[id] = L.circle([p.lat, p.lon], { radius: p.raio, color: "#e5484d", weight: 2, fillOpacity: 0.15 }).bindTooltip(`${p.nome} (${p.raio} m)`)
      .bindPopup(`<b>${esc(p.nome)}</b><br>raio ${p.raio} m${p.por ? " · " + esc(p.por) : ""}<br><br>${LEITURA ? "" : `<button class="mini" data-acao="atApagar" data-id="${esc(id)}">🗑 Excluir este ponto</button>`}`).addTo(atMapa);
  }
  const lst = $("at_lista");
  if (["atNomes"].some((c) => document.activeElement?.classList.contains(c)) && lst.contains(document.activeElement)) return;
  const dias = atFiltro === "tudo" ? 9999 : +atFiltro;
  const lim = +new Date(new Date().toDateString()) - (dias - 1) * 864e5;
  const lista = Object.entries(evs).filter(([, e]) => pontos[e.ponto] && e.ini >= lim).map(([k, e]) => ({ k, ...e, n: nomes[k] })).sort((a, b) => b.ini - a.ini);
  const pendentes = lista.filter((e) => !e.n?.nomes && !e.n?.checado).length;
  const contPonto = (id) => Object.values(evs).filter((e) => e.ponto === id).length;
  const linhaPonto = ([id, p]) => `<tr><td><b>${esc(p.nome)}</b></td><td>${p.raio} m</td><td>${contPonto(id)}</td><td class="mut">${p.em ? atHora(p.em) : ""}${p.por ? " · " + esc(p.por) : ""}</td>
    <td style="white-space:nowrap"><button class="mini" data-acao="atIr" data-id="${esc(id)}">ver no mapa</button> ${LEITURA ? "" : `<button class="mini" data-acao="atApagar" data-id="${esc(id)}">Apagar</button>`}</td></tr>`;
  const linhaEv = (e) => {
    const p = pontos[e.ponto], hora = `${atHora(e.ini)}${e.ultimo ? " → agora" : " às " + new Date(e.fim).toTimeString().slice(0, 5)}`;
    // Yago 29/12: "Checado" = parada normal (ex.: foi fazer cliente), encerra o alerta sem nome dos entregadores
    const ok = !e.n?.nomes && e.n?.checado;
    const campo = ok ? `<span class="tag grn">checado · sem problemas</span>${e.n.por ? ` <span class="mut">· ${esc(e.n.por)}</span>` : ""} ${LEITURA ? "" : `<button class="mini" data-acao="atDesfazerCheck" data-id="${esc(e.k)}">desfazer</button>`}`
      : e.n?.nomes ? `<b>${esc(e.n.nomes)}</b>${e.n.por ? ` <span class="mut">· ${esc(e.n.por)}</span>` : ""} ${LEITURA ? "" : `<button class="mini" data-acao="atEditar" data-id="${esc(e.k)}">editar</button>`}`
      : LEITURA ? '<span class="tag yel">falta informar</span>' : `<input class="entIn atNomes" data-ev="${esc(e.k)}" placeholder="nome dos entregadores (ex.: João, Pedro)" style="width:300px"> <button class="mini" data-acao="atSalvarNomes" data-id="${esc(e.k)}">Salvar</button> <button class="mini" data-acao="atChecado" data-id="${esc(e.k)}" title="Parada normal (ex.: foi fazer cliente): encerra o alerta sem informar entregadores">Checado</button>`;
    return `<tr class="${e.n?.nomes || ok ? "" : "atPend"}"><td style="white-space:nowrap">${hora}</td><td>${e.min} min</td><td><b>${esc(e.placa)}</b></td><td>${esc(p?.nome || "")} <span class="mut">(${e.dist} m do centro)</span></td><td style="white-space:nowrap">${campo}</td></tr>`;
  };
  // quem mais aparece
  const porNome = {};
  for (const [k, e] of Object.entries(evs)) {
    const t = nomes[k]?.nomes; if (!t || !pontos[e.ponto]) continue;
    for (const n of t.split(/,|;|\/|\se\s/i).map((x) => x.trim()).filter(Boolean)) {
      const key = n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
      const o = (porNome[key] = porNome[key] || { nome: n, vezes: 0, min: 0, placas: new Set(), pontos: new Set(), ult: 0 });
      o.vezes++; o.min += e.min; o.placas.add(e.placa); o.pontos.add(pontos[e.ponto].nome); o.ult = Math.max(o.ult, e.ini);
    }
  }
  const ranking = Object.values(porNome).sort((a, b) => b.vezes - a.vezes || b.min - a.min);
  const lp = Object.entries(pontos).filter(([, p]) => p);
  lst.innerHTML = `<h2>Pontos marcados (${lp.length})</h2>
    ${lp.length ? `<table><tr><th>Ponto</th><th>Raio</th><th>Paradas</th><th>Criado</th><th></th></tr>${lp.map(linhaPonto).join("")}</table>` : '<div class="vazio">Nenhum ponto ainda. Use "Desenhar círculo" no mapa.</div>'}
    <h2>Paradas de ${"3"}+ min dentro dos pontos ${pendentes ? `<span class="tag yel">${pendentes} sem nome dos entregadores</span>` : ""}</h2>
    <div class="filtros">Período: ${[["1", "hoje"], ["7", "7 dias"], ["30", "30 dias"], ["tudo", "tudo"]].map(([v, t]) => `<button class="mini${atFiltro === v ? " on" : ""}" data-acao="atFiltro" data-id="${v}">${t}</button>`).join(" ")}
      <span class="mut">Só carros em rota (com clientes) e com rastreador. Atualiza a cada leitura do mapa (10 min).</span></div>
    ${lista.length ? `<table><tr><th>Quando</th><th>Tempo</th><th>Placa</th><th>Ponto</th><th>Entregadores</th></tr>${lista.slice(0, 300).map(linhaEv).join("")}</table>` : '<div class="vazio">Nenhuma parada nos pontos neste período.</div>'}
    ${ranking.length ? `<h2>Entregadores que mais aparecem</h2><table><tr><th>Nome</th><th>Vezes</th><th>Tempo parado</th><th>Placas</th><th>Pontos</th><th>Última</th></tr>
      ${ranking.map((o) => `<tr><td><b>${esc(o.nome)}</b></td><td>${o.vezes}</td><td>${durTxt(o.min)}</td><td>${esc([...o.placas].join(", "))}</td><td>${esc([...o.pontos].join(", "))}</td><td class="mut">${atHora(o.ult)}</td></tr>`).join("")}</table>` : ""}`;
}
async function acaoAtencao(acao, b) {
  const id = b.dataset.id;
  if (acao === "atFiltro") { atFiltro = id; return renderAtencao(); }
  if (acao === "atIr") { const p = S.pontosAtencao?.[id]; if (p) { atMapa.setView([p.lat, p.lon], 17); window.scrollTo({ top: 0, behavior: "smooth" }); } return; }
  if (LEITURA) return;
  if (acao === "atApagar") {
    const { pontosAtencao = {} } = await chrome.storage.local.get("pontosAtencao");
    if (!confirm(`Apagar o ponto "${pontosAtencao[id]?.nome}"? As paradas já com nome dos entregadores continuam guardadas.`)) return;
    delete pontosAtencao[id];
    return chrome.storage.local.set({ pontosAtencao });
  }
  const { atencaoNomes = {} } = await chrome.storage.local.get("atencaoNomes");
  if (acao === "atSalvarNomes") {
    const v = document.querySelector(`.atNomes[data-ev="${CSS.escape(id)}"]`)?.value.trim();
    if (!v) return alert("Escreva o nome dos entregadores.");
    atencaoNomes[id] = { nomes: v, em: Date.now(), por: S.online?.nome || "" };
    document.activeElement?.blur();
  } else if (acao === "atChecado") {
    atencaoNomes[id] = { checado: true, em: Date.now(), por: S.online?.nome || "" };
  } else if (acao === "atDesfazerCheck") {
    delete atencaoNomes[id];
  } else if (acao === "atEditar") {
    const v = prompt("Nome dos entregadores:", atencaoNomes[id]?.nomes || "");
    if (v == null) return;
    if (v.trim()) atencaoNomes[id] = { nomes: v.trim(), em: Date.now(), por: S.online?.nome || "" }; else delete atencaoNomes[id];
  }
  await chrome.storage.local.set({ atencaoNomes });
}

// Levantamento (Yago 21/12): "PLACA - notas que faltam", na ordem da lista. Só as letras da placa (DRE - 5);
// se duas placas diferentes têm as mesmas letras, usa os números (RJL-0A12 e RJL-5H32 -> 0A12 - 1 / 5H32 - 6).
function gerarLevantamento() {
  const notas = (c) => c.faltam || 0; // Yago 21/12: igual à coluna "Faltam" (cliente com 2 notas conta 1)
  const carros = (S.entregas?.carros || []).filter((c) => notas(c) > 0); // Yago: só os que ainda têm notas
  const real = (c) => c.placaReal || c.placa;
  const porLetras = {};
  for (const c of carros) { const p = real(c), l = p.slice(0, 3); (porLetras[l] = porLetras[l] || new Set()).add(p); }
  const linhas = carros.map((c) => {
    const p = real(c), nome = porLetras[p.slice(0, 3)].size > 1 ? p.replace(/^[A-Z]{3}-?/, "") : p.slice(0, 3);
    return `${nome}${c.socorro ? " Socorro" : ""} - ${notas(c)}`;
  });
  const txt = linhas.join("\n") || "Nenhuma nota faltando.";
  let pop = $("velPop");
  if (!pop) { pop = Object.assign(document.createElement("div"), { id: "velPop" }); document.body.appendChild(pop); }
  pop.innerHTML = `<div class="fundo" data-velfechar="1"></div><div class="caixa" style="width:min(380px,92vw)">
    <div class="topo" style="display:flex;align-items:center;gap:8px"><b>Levantamento ${new Date().toTimeString().slice(0, 5)}</b>
      <button class="mini" id="lev_copiar" style="margin-left:auto">Copiar</button><button class="mini" data-velfechar="1">Fechar</button></div>
    <textarea id="lev_txt" readonly style="width:100%;height:${Math.min(520, 22 * linhas.length + 20)}px;margin-top:10px;font:14px monospace;background:var(--bg);color:var(--txt);border:1px solid #333;border-radius:6px;padding:8px">${esc(txt)}</textarea>
    <div class="mut" id="lev_msg"></div></div>`;
  pop.classList.add("on");
  const copiar = async () => { try { await navigator.clipboard.writeText(txt); $("lev_msg").textContent = "Copiado. É só colar (Ctrl+V)."; } catch { $("lev_txt").select(); $("lev_msg").textContent = "Selecionado: aperte Ctrl+C."; } };
  $("lev_copiar").onclick = copiar;
  copiar();
}
