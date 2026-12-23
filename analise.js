import { VIAS, CIDADES, BAIRROS } from "./lugares.js";
import { localDe } from "./geo.js";
import { contextoMapa, trechosDoVeiculo, avaliarTrecho } from "./trechos.js";
import { lugarAprendido } from "./aprender.js";
import { aplicarTrocas, BASE_LP } from "./entregas.js";
// Interpreta os dados brutos do Unitrac e do X e monta o que o painel mostra.

export const PADRAO = {
  empresa: "NOGMIX",
  offlineMin: 3,
  falhasConhecidas: "EJR-8A50: TENSÃO, JAMMER / LQO-2H20: TENSÃO",
  horasNoticias: 12,
  codUsuario: "2746",
  contas: "PMERJ, record_rio, tinojunior, OperacoesRio, ConexaoGuerra, g1rio, LinhaAmarelaRJ, InformeRJO, PopularNewsBR, RJ_OTT, brurj2, informeRJ21, pegavisaorjnews, jornalextra, jornaldestaqueb, transitorj, sbtrio, DebateRJ, FogoCruzadoRJ, PCERJ, PProcurados, riodenojeiraofc, Caosnorio1",
  minVeiculos: 1, minHistorico: 3, minNoticias: 5,
};

export const semAcento = (t) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function lerData(t) {
  t = (t || "").trim().split(".")[0];
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  m = t.match(/^(\d{2})\/(\d{2})\/(\d{2,4}) (\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) { const a = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return new Date(a, m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)); }
  return null;
}
const hhmm = (d) => d.toTimeString().slice(0, 5);
const ddmmhhmm = (d) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")} ${hhmm(d)}`;

export function linhasParaObjetos(grade) {
  if (!grade || !grade.cabecalho) return [];
  return grade.linhas.map((l) => {
    const o = {};
    grade.cabecalho.forEach((n, i) => { if (n && !(n in o)) o[n] = l[i] ?? ""; });
    return o;
  });
}

export function placaBase(veiculo, placa = "") {
  const v = (veiculo || placa || "").toUpperCase().replace(" SEC", "").replace("GUARDIAN", "").trim();
  // TUH7I25 -> TUH-7I25; placa antiga vira Mercosul (DRQ-8408 -> DRQ-8E08), para não duplicar o mesmo carro
  return v.replace(/^([A-Z]{3})(\d)/, "$1-$2").replace(/^([A-Z]{3}-\d)(\d)(\d{2})$/, (_, a, d, b) => a + "ABCDEFGHIJ"[+d] + b);
}

export function tipoRastreador(veiculo, placa, grupo) {
  const v = (veiculo || "").toUpperCase(), p = (placa || "").toUpperCase(), g = semAcento(grupo);
  if (v.includes("GUARDIAN") || g.includes("GUARDIAN")) return "GUARDIAN";
  if (v.endsWith(" SEC") || p.startsWith("SEC") || g.includes("SECUNDARIO")) return "SEC";
  return "PRIMÁRIO";
}

function nivelArea(area, grupo) {
  const a = semAcento(area), g = semAcento(grupo);
  if (a.endsWith("PERIGO")) return "perigo";
  if (a.endsWith("ATENCAO") || a.endsWith("ALERTA")) return "atencao";
  if (g.includes("AREA DE RISCO") || g.includes("FAC")) return "atencao"; // cercas de risco sem nível = atenção
  return "info";
}

export function interpretarEvento(ev) {
  ev = (ev || "").trim();
  const m = ev.match(/^(ENTRADA EM|SA[IÍ]DA DE)\s+(.+?)\s*\/\s*(.+?)\s*\/\s*(.+)$/i);
  if (m) {
    const acao = m[1].toUpperCase().startsWith("ENTRADA") ? "entrada" : "saida";
    const area = m[2].trim(), grupo = m[3].trim();
    const base = semAcento(area).includes("BASE NOGMIX");
    return { tipo: base ? "base" : "area", acao, area, grupo, nivel: base ? "info" : nivelArea(area, grupo) };
  }
  const e = semAcento(ev);
  if (e.includes("TENSAO")) return { tipo: "tensao", nivel: "atencao" };
  if (e.includes("JAMMER")) return { tipo: "jammer", nivel: "perigo" };
  if (e.includes("PANICO")) return { tipo: "panico", nivel: "perigo" };
  if (e.includes("VELOCIDADE")) return { tipo: "velocidade", nivel: "atencao" };
  return { tipo: "outro", nivel: "atencao" };
}

export function lerFalhas(texto) {
  const out = {};
  for (const parte of (texto || "").split(/[|\/]/)) {
    const i = parte.indexOf(":");
    if (i < 0) continue;
    out[parte.slice(0, i).trim().toUpperCase()] = parte.slice(i + 1).split(",").map((x) => semAcento(x.trim())).filter(Boolean);
  }
  return out;
}

export function normalizarAlertas(pendentes, historico, empresa, placas = {}) {
  const brutos = new Map();
  for (const [origem, lista] of [["historico", historico], ["pendente", pendentes]]) {
    for (const r of lista) {
      if (empresa && !semAcento(r["EMPRESA"]).includes(semAcento(empresa))) continue; // LP Alimentos fica de fora
      const cod = r["CÓD"] || "";
      const veic = r["VEÍCULO"] || r["FROTA"] || "", placa = r["PLACA"] || "";
      const data = lerData(r["DATA EVENTO"] || r["DATA GPS"]);
      if (!data) continue;
      let base = placaBase(veic, placa);
      base = placas[base] || base; // SEC-8A50 -> EJR-8A50
      const ev = r["EVENTO"] || "";
      const a = {
        cod, veiculo: base, rastreador: tipoRastreador(veic, placa, r["GRUPO"]), evento: ev, data,
        situacao: r["SITUAÇÃO"] || (origem === "pendente" ? "PENDENTE" : ""),
        tratadoPor: r["USUÁRIO TRATAMENTO"] || r["USUÁRIO CONCLUSÃO"] || "",
        lat: r["LAT"] || "", lon: r["LON"] || "", ...interpretarEvento(ev),
      };
      const chave = cod || `${veic}|${ev}|${data}`;
      if (!brutos.has(chave) || origem === "pendente") brutos.set(chave, a);
    }
  }
  const lista = [...brutos.values()].sort((a, b) => a.data - b.data);
  const juntos = [];
  for (const a of lista) {
    const par = juntos.slice(-30).reverse().find((j) => j.veiculo === a.veiculo && j.evento === a.evento && Math.abs(j.data - a.data) <= 180000);
    if (par) {
      par.rastreadores.add(a.rastreador); par.cods.push(a.cod);
      if (a.situacao === "PENDENTE") par.situacao = "PENDENTE";
    } else {
      a.rastreadores = new Set([a.rastreador]); a.cods = [a.cod]; juntos.push(a);
    }
  }
  return juntos;
}

export function fraseEvento(a) {
  const h = hhmm(a.data);
  if (a.tipo === "base") return `${h} ${a.acao === "entrada" ? "entrou na" : "saiu da"} base`;
  if (a.tipo === "area") return `${h} ${a.acao === "entrada" ? "entrou em" : "saiu de"} ${a.area} (${a.grupo})`;
  return `${h} ${a.evento.charAt(0) + a.evento.slice(1).toLowerCase()}`;
}

export function tempoLegivel(m) {
  if (m == null) return "sem dados";
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

// ---------------- Rastro e paradas (a partir da posição lida a cada minuto) ----------------
const num = (s) => parseFloat(String(s || "").replace(",", "."));
export function distM(a1, o1, a2, o2) {
  const R = 6371000, r = Math.PI / 180, dA = (a2 - a1) * r, dO = (o2 - o1) * r;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const chaveVeic = (r) => placaBase(r["VEÍCULO"] || "", r["PLACA"] || "") + "|" + tipoRastreador(r["VEÍCULO"] || "", r["PLACA"] || "", r["GRUPO"]);
const RAIO_PARADO = 150; // metros: andou menos que isso = continua parado
export function atualizarRastros(rastros, grade, agora, empresa) {
  const R = rastros && rastros.veic ? rastros : { veic: {}, base: null };
  const hoje = agora.toDateString();
  if (R.dia !== hoje) { for (const v of Object.values(R.veic)) v.pontos = []; R.dia = hoje; }
  for (const r of linhasParaObjetos(grade)) {
    if (empresa && !semAcento(r["EMPRESA"]).includes(semAcento(empresa))) continue;
    const lat = num(r["LAT"]), lon = num(r["LON"]);
    if (!isFinite(lat) || !isFinite(lon) || (!lat && !lon)) continue;
    const t = +(lerData(r["DATA GPS"]) || agora);
    const k = chaveVeic(r);
    let v = R.veic[k];
    if (!v) { v = R.veic[k] = { lat, lon, desde: t, incerto: true, pontos: [] }; }
    else if (distM(v.lat, v.lon, lat, lon) > RAIO_PARADO) {
      // saiu do ponto: se ficou 30 min ou mais, guarda a parada do dia
      if (v.ult - v.desde >= 30 * 60000) { v.paradas = (v.paradas || []).filter((p) => p.fim > +agora - 86400000); v.paradas.push({ ini: v.desde, fim: v.ult, lat: v.lat, lon: v.lon, areas: v.areas || "", incerto: !!v.incerto }); }
      v.lat = lat; v.lon = lon; v.desde = t; v.incerto = false;
    }
    v.ult = t; v.areas = r["ÁREAS"] || "";
    const p = v.pontos[v.pontos.length - 1];
    if (!p || distM(p[1], p[2], lat, lon) > 80) { v.pontos.push([t, +lat.toFixed(5), +lon.toFixed(5)]); if (v.pontos.length > 1500) v.pontos.splice(0, v.pontos.length - 1500); }
    if (/BASE NOGMIX/i.test(r["ÁREAS"] || "")) {
      const b = R.base || { lat, lon, n: 0 };
      if (b.n < 200 || distM(b.lat, b.lon, lat, lon) < 500) { b.lat = (b.lat * b.n + lat) / (b.n + 1); b.lon = (b.lon * b.n + lon) / (b.n + 1); b.n = Math.min(b.n + 1, 200); }
      R.base = b;
    }
  }
  return R;
}

function montarVeiculos(linhas, empresa, agora, limite, rastros) {
  const out = [];
  for (const r of linhas) {
    if (empresa && !semAcento(r["EMPRESA"]).includes(semAcento(empresa))) continue;
    const veic = r["VEÍCULO"] || "", placa = r["PLACA"] || "";
    const datas = [lerData(r["DATA COM"]), lerData(r["DATA GPS"])].filter(Boolean);
    const ultimo = datas.length ? new Date(Math.max(...datas)) : null;
    const off = ultimo ? Math.floor((agora - ultimo) / 60000) : null;
    const rv = rastros?.veic?.[chaveVeic(r)];
    const lat = num(r["LAT"]), lon = num(r["LON"]);
    const areas = r["ÁREAS"] || "";
    const naBase = /BASE NOGMIX/i.test(areas) || (rastros?.base && isFinite(lat) && distM(rastros.base.lat, rastros.base.lon, lat, lon) < 400);
    const naOficina = /OFICINA|TRANSRIO/i.test(semAcento(areas));
    const paradoMin = rv && rv.desde ? Math.max(0, Math.floor((agora - rv.desde) / 60000)) : null;
    out.push({ naBase: !!naBase, naOficina, paradoMin, paradoIncerto: !!rv?.incerto, paradoTxt: paradoMin == null ? "" : paradoMin < 30 ? "menos de 30 min" : (rv.incerto ? "≥ " : "") + Math.floor(paradoMin / 30) * 30 + " min",
      kmh: num(r["KM/H GPS"]) || 0,
      veiculo: placaBase(veic, placa), placa, rastreador: tipoRastreador(veic, placa, r["GRUPO"]),
      areas: r["ÁREAS"] || "", dataCom: ultimo ? ddmmhhmm(ultimo) : "?", offlineMin: off,
      offline: off == null || off >= limite, offlineTxt: tempoLegivel(off),
      velocidade: r["KM/H GPS"] || "", lat: r["LAT"] || "", lon: r["LON"] || "",
    });
  }
  return out.sort((a, b) => (a.veiculo + a.rastreador).localeCompare(b.veiculo + b.rastreador));
}

// Paradas de 30 em 30 minutos (30 = amarelo; 60, 90, 120... = vermelho), fora da base e de oficinas.
export function montarParadasProprias(rastros, agora, dispensados) {
  const out = [], base = rastros?.base;
  const porVeic = {};
  for (const [k, v] of Object.entries(rastros?.veic || {})) {
    const [veic, rast] = k.split("|");
    // um registro por carro: o primário, ou o outro rastreador se o primário não tiver dados
    if (porVeic[veic] && porVeic[veic][0] === "PRIMÁRIO") continue;
    porVeic[veic] = [rast, v];
  }
  const ehBase = (lat, lon, areas) => /BASE NOGMIX/i.test(areas || "") || (base && distM(base.lat, base.lon, lat, lon) < 400) || (isFinite(lat) && distM(BASE_LP[0], BASE_LP[1], lat, lon) < 400);
  const ehOficina = (areas) => /OFICINA|TRANSRIO/i.test(semAcento(areas || ""));
  for (const [veic, [rast, v]] of Object.entries(porVeic)) {
    const lista = [...(v.paradas || [])];
    const semSinal = +agora - v.ult > 10 * 60000;
    if (v.desde && !semSinal) lista.push({ ini: v.desde, fim: +agora, lat: v.lat, lon: v.lon, areas: v.areas, incerto: !!v.incerto, agora: true });
    for (const p of lista) {
      const min = Math.floor((p.fim - p.ini) / 60000);
      if (min < 30 || ehBase(p.lat, p.lon, p.areas) || ehOficina(p.areas)) continue;
      if (new Date(p.ini).toDateString() !== agora.toDateString() && !p.agora) continue;
      const degrau = Math.floor(min / 30) * 30;
      const id = `parada:${veic}:${p.ini}`;
      out.push({ id, veiculo: veic, rastreador: rast, inicio: hhmm(new Date(p.ini)), fim: p.agora ? "" : hhmm(new Date(p.fim)), ativa: !!p.agora,
        degrau, degrauTxt: (p.incerto ? "≥ " : "") + degrau + " min", nivel: degrau >= 60 ? "perigo" : "atencao", incerto: p.incerto,
        areas: p.areas || "", lat: p.lat, lon: p.lon, mapa: `https://www.google.com/maps?q=${p.lat},${p.lon}`,
        dispensado: dispensados.has(id) });
    }
  }
  return out.sort((x, y) => (y.ativa - x.ativa) || (y.degrau - x.degrau));
}

// ---------------- Paradas e desvios com os dados do mapa do Unitrac (STOPs + clientes) ----------------
function dentroPoli(lat, lon, pts) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
function pertoPoli(lat, lon, p, folga = 150) {
  if (dentroPoli(lat, lon, p.pontos)) return true;
  return p.pontos.some(([y, x]) => distM(lat, lon, y, x) < folga);
}
export function cercaEm(lat, lon, poligonos, grupos) {
  return (poligonos || []).find((p) => (!grupos || grupos.test(semAcento(p.grupo))) && dentroPoli(lat, lon, p.pontos));
}
const dataStop = (s) => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/); return m ? new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +m[6]) : null; };
// distância de um ponto ao segmento A-B (metros, aproximação plana)
function distSeg(lat, lon, a, b) {
  const k = 111320, kx = k * Math.cos((lat * Math.PI) / 180);
  const px = (lon - a[1]) * kx, py = (lat - a[0]) * k, bx = (b[1] - a[1]) * kx, by = (b[0] - a[0]) * k;
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
  return Math.hypot(px - t * bx, py - t * by);
}

const BAIRROS_DENSOS = /^(CENTRO|LAPA|GLORIA|CATETE|FLAMENGO|LARANJEIRAS|COSME VELHO|BOTAFOGO|HUMAITA|URCA|LEME|COPACABANA|IPANEMA|LEBLON|LAGOA|GAVEA|JARDIM BOTANICO|SAO CONRADO|TIJUCA|PRACA DA BANDEIRA|MARACANA|VILA ISABEL|GRAJAU|ANDARAI|ALTO DA BOA VISTA|RIO COMPRIDO|ESTACIO|CIDADE NOVA|CATUMBI|SANTA TERESA|SAUDE|GAMBOA|SANTO CRISTO|SAO CRISTOVAO)$/;
export function analisarMapa(mapa, rastros, agora, dispensados, opcoes = {}) {
  const res = { paradas: [], desvios: [], porPlaca: {}, rotas: {}, saidas: {}, retornos: {} };
  if (!mapa?.veiculos) return res;
  const polis = mapa.poligonos || [];
  const base = polis.filter((p) => /GARAGEM/.test(semAcento(p.grupo)));
  const ofic = polis.filter((p) => /OFICINA/.test(semAcento(p.grupo)));
  const apoio = polis.filter((p) => /POSTO|LAVA/.test(semAcento(p.grupo)));
  const basePt = base[0] ? base[0].pontos.reduce((s, [y, x]) => [s[0] + y / base[0].pontos.length, s[1] + x / base[0].pontos.length], [0, 0]) : [-22.8131, -43.3276];
  const naBase = (lat, lon) => base.some((p) => pertoPoli(lat, lon, p, 250)) || distM(lat, lon, basePt[0], basePt[1]) < 400 || distM(lat, lon, BASE_LP[0], BASE_LP[1]) < 400;
  const cliPorVeic = {};
  for (const c of mapa.clientes || []) (cliPorVeic[c.veicId] = cliPorVeic[c.veicId] || []).push(c);
  const hoje = agora.toDateString();
  const aprendidos = opcoes.aprendidos || [];
  const ctx0 = contextoMapa(mapa, agora);
  // lugares que você já explicou (oficina, posto...) contam como apoio: parada ali não é desvio
  const ctxT = { ...ctx0, comunidades: opcoes.comunidades || [], apoio: (lat, lon) => ctx0.apoio(lat, lon) || !!lugarAprendido(lat, lon, aprendidos)?.libera };
  for (const v of mapa.veiculos) {
    if (/SECUND/i.test(v.grupo)) continue;
    const placa = placaBase(v.ident || v.placa, v.placa);
    const clis = cliPorVeic[v.id] || [];
    const ehNog = /NOGMIX/i.test(v.empresa || "NOGMIX");
    if (!ehNog && !clis.length) continue; // LP Alimentos só entra quando tem cliente (bolinha) da NOGMIX
    // rota complexa: muitos clientes numa área urbana pequena (ex.: Centro, Tijuca)
    // só em bairros densos (Zona Sul, Centro, Tijuca e vizinhos): ruas curtas e mão única tornam o caminho imprevisível.
    // Subúrbio e Zona Oeste (ex.: Inhoaíba, Campo Grande) não são complexos.
    let complexa = false;
    if (clis.length >= 6) {
      const la = clis.map((c) => c.lat), lo = clis.map((c) => c.lon);
      const diag = distM(Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo));
      const densos = clis.filter((c) => BAIRROS_DENSOS.test(semAcento(localDe(c.lat, c.lon) || ""))).length;
      complexa = diag < 7000 && densos >= clis.length * 0.6;
    }
    const centro = clis.length ? [clis.reduce((s, c) => s + c.lat, 0) / clis.length, clis.reduce((s, c) => s + c.lon, 0) / clis.length] : null;
    res.rotas[placa] = { clientes: clis.length, complexa, regiao: centro ? localDe(centro[0], centro[1]) : "" };
    const stops = (mapa.stops?.[v.id] || []).map((s) => ({ ...s, ini: dataStop(s.data) })).filter((s) => s.ini);
    const ult = stops[stops.length - 1];
    // saída e retorno à base pelos STOPs: saiu = fim da última parada na base antes da primeira parada longe (>1,5 km) da base;
    // voltou = primeira parada na base depois da última parada longe
    const hojeS = stops.filter((s) => +s.ini + s.min * 60000 >= +new Date(agora.toDateString()));
    const longeBase = (s) => distM(s.lat, s.lon, basePt[0], basePt[1]) > 1500;
    const iPrim = hojeS.findIndex(longeBase);
    // Yago: voltou para a base depois de sair para a rota = TÉRMINO da rota. O que o carro faz depois (sair de novo) não é desvio.
    const fimRota = iPrim >= 0 ? hojeS.slice(iPrim + 1).find((s) => naBase(s.lat, s.lon))?.ini || null : null;
    if (!clis.length) { /* sem cliente (sem bolinha) = não está em rota: não conta como saída */ }
    else if (iPrim >= 0) {
      const antes = hojeS.slice(0, iPrim).filter((s) => naBase(s.lat, s.lon)).pop();
      res.saidas[placa] = antes ? hhmm(new Date(+antes.ini + antes.min * 60000)) : "?";
      let iUlt = -1; hojeS.forEach((s, i) => { if (longeBase(s)) iUlt = i; });
      const volta = hojeS.slice(iUlt + 1).find((s) => naBase(s.lat, s.lon));
      if (volta) res.retornos[placa] = hhmm(volta.ini);
    } else if (clis.some((c) => /REALIZADO/.test(c.situacao))) res.saidas[placa] = "?";
    for (const s of stops) {
      const fim = new Date(+s.ini + s.min * 60000);
      const ativa = s === ult && agora - fim < 8 * 60000;
      if (s.ini.toDateString() !== hoje && !ativa) continue;
      const min = ativa ? Math.max(s.min, Math.floor((agora - s.ini) / 60000)) : s.min;
      if (naBase(s.lat, s.lon) || ofic.some((p) => pertoPoli(s.lat, s.lon, p))) { if (ativa) res.porPlaca[placa] = { min, onde: "base" }; continue; }
      let perto = null, dmin = 1e9;
      for (const c of clis) { const d = distM(s.lat, s.lon, c.lat, c.lon) - c.raio; if (d < dmin) { dmin = d; perto = c; } }
      const noCliente = perto && dmin <= 250;
      const local = localDe(s.lat, s.lon);
      const cerca = cercaEm(s.lat, s.lon, polis);
      // vários clientes no mesmo lugar (vizinhos / bolinhas lado a lado): o carro para entre eles e faz todos de uma vez
      const juntos = noCliente ? clis.map((c) => [c, distM(s.lat, s.lon, c.lat, c.lon) - c.raio]).filter(([, d]) => d <= 250).sort((x, y) => x[1] - y[1])
        .map(([c]) => `Cliente ${c.codigo} - ${c.nome}`).filter((t, i, l) => l.indexOf(t) === i) : []; // mesmo cliente com várias bolinhas = 1 linha
      // shopping / Centro com muitos clientes no mesmo ponto: só 2 e "+ outros" (Yago)
      const ondeTxt = noCliente ? (juntos.length > 3 ? [juntos[0], `${juntos[1]} +${juntos.length - 2} outros`] : juntos).join("\n") : `Fora de cliente${cerca ? " · " + cerca.nome : ""}${local ? " · " + local : ""}`;
      // Yago 18/12: endereço (rua, nº, bairro, cidade, CEP) na linha debaixo de cada cliente
      const endDe = (txt) => { const cod = txt.match(/^Cliente (\S+)/)?.[1]; return clis.find((c) => c.codigo === cod)?.endereco || ""; };
      const mostrar = juntos.length > 3 ? [juntos[0], `${juntos[1]} +${juntos.length - 2} outros`] : juntos;
      const localDet = noCliente ? mostrar.map((t) => { const e = endDe(t); return e ? `${t}\n\t${e}` : t; }).join("\n") : "";
      if (ativa) res.porPlaca[placa] = { min, onde: ondeTxt.replace(/\n/g, " + ") };
      if (!clis.length) continue; // carro sem cliente (sem bolinha) não está em rota: sem paradas nem desvios
      const apr = lugarAprendido(s.lat, s.lon, aprendidos);
      const mapaUrl = `https://www.google.com/maps?q=${s.lat},${s.lon}`;
      // Yago 21/12: carro que já terminou a rota (voltou à base, saiu da região da rota ou fez todos os clientes) não entra em Paradas
      const fimEnt = (opcoes.fimEntregas || {})[placa];
      const terminouRota = [fimRota ? +fimRota : null, fimEnt].filter(Boolean);
      if (min >= 30 && !(terminouRota.length && +s.ini >= Math.min(...terminouRota))) {
        // Yago 21/12: fora de cliente sinaliza UMA vez por parada (não a cada 30 min): removida = não volta enquanto o carro
        // ficar ali; parou em outro lugar = nova linha. Parado EM CLIENTE continua avisando a cada 30 min (novo degrau = nova linha).
        // Yago 23/12: "Checado" = some só este aviso (volta no próximo degrau de 30 min); "Remover" = some a parada inteira.
        const degrau = Math.floor(min / 30) * 30, idParada = `parada:${placa}:${s.data}`, id = `${idParada}:${degrau}`;
        const dispP = dispensados.has(id) || dispensados.has(idParada);
        res.paradas.push({ id, idParada, removida: dispensados.has(idParada), veiculo: placa, inicio: hhmm(s.ini), fim: ativa ? "" : hhmm(fim), ativa, degrau, min, degrauTxt: degrau + " min",
          nivel: degrau >= 60 ? "perigo" : "atencao", local: ondeTxt, localDet, noCliente: !!noCliente, mapa: mapaUrl, complexa, lat: s.lat, lon: s.lon,
          aprendido: apr ? `${apr.nome}: “${apr.motivo}”` : "", dispensado: dispP || !!apr?.libera, auto: !dispP && !!apr?.libera });
      }
      // parada longe de qualquer cliente (não conta posto/lava-jato)
      const longe = clis.length && dmin > (complexa ? 2000 : 1000) && !apoio.some((p) => pertoPoli(s.lat, s.lon, p))
        && distM(s.lat, s.lon, basePt[0], basePt[1]) > 3000; // perto da base (posto, café) não conta
      // parada dentro das cercas de rodovia (Av. Brasil, Linha Vermelha, Dutra, BR-101, Arco...) costuma ser engarrafamento
      const rodovia = longe && polis.some((p) => /DUTRA/.test(semAcento(p.grupo)) && pertoPoli(s.lat, s.lon, p, 0));
      if (longe && min >= (rodovia ? 40 : 20) && !apr?.libera && !(fimRota && s.ini >= fimRota)) {
        const id = `desvio:parada:${placa}:${s.data}`;
        res.desvios.push({ id, tipo: "parada", veiculo: placa, hora: hhmm(s.ini), min, texto: `Parou ${tempoLegivel(min)} a ${(dmin / 1000).toFixed(1)} km do cliente mais próximo${local ? " · " + local : ""}${cerca ? " · " + cerca.nome : ""}${rodovia ? " · na rodovia (pode ser trânsito)" : ""}`,
          mapa: mapaUrl, complexa, dispensado: dispensados.has(id), ativa, lat: s.lat, lon: s.lon, aprendido: apr ? `${apr.nome}: “${apr.motivo}”` : "" });
      }
    }
    // desvio de rota por trecho (cliente -> próximo cliente / último cliente -> base), comparado com o caminho pelas ruas
    const trilha = mapa.rastros?.[v.id] || [];
    if (clis.length && trilha.length && mapa.rotasTrecho) {
      for (const t of trechosDoVeiculo(clis, stops, trilha, { ...ctxT, complexa, fimRota })) {
        if (t.posRota) {
          // depois do fim da rota não há caminho esperado: conta se entrou bem fundo (400 m+) ou parou 10 min ou mais lá dentro
          for (const e of t.comunidades) {
            const pars = t.al.filter((s) => s.idx >= e.i0 && s.idx <= e.i1 && s.min >= 10);
            if ((e.prof < 400 || e.i1 - e.i0 < 1) && !pars.length) continue;
            const min = pars.reduce((m, s) => m + s.min, 0), hora = pars[0]?.ini || t.horaDe(e.i0), pt = trilha[Math.round((e.i0 + e.i1) / 2)];
            const id = `desvio:comunidade:${placa}:${hoje}:${e.com.nome}:${hora ? hhmm(hora) : e.i0}`;
            res.desvios.push({ id, tipo: "comunidade", veiculo: placa, hora: hora ? "~" + hhmm(hora) : "", lat: pt[0], lon: pt[1],
              texto: `Entrou na comunidade ${e.com.nome} (${e.com.faccao})${min ? `, parou ${tempoLegivel(min)} lá dentro` : ""} · depois de terminar a rota (já tinha voltado para a base) · ${localDe(pt[0], pt[1]) || ""}`,
              mapa: `https://www.google.com/maps?q=${pt[0]},${pt[1]}`, complexa, dispensado: dispensados.has(id), ativa: false });
          }
          continue;
        }
        const a = avaliarTrecho(t, trilha, mapa.rotasTrecho[t.chave], complexa);
        if (!a) continue;
        for (const c of a.comunidades || []) {
          const id = `desvio:comunidade:${placa}:${hoje}:${c.nome}:${c.hora ? hhmm(c.hora) : c.i}`;
          res.desvios.push({ id, tipo: "comunidade", veiculo: placa, hora: c.hora ? "~" + hhmm(c.hora) : "", lat: c.pt[0], lon: c.pt[1],
            texto: `Entrou na comunidade ${c.nome} (${c.faccao})${c.min ? `, parou ${tempoLegivel(c.min)} lá dentro` : ", fora do caminho pelas ruas"} · ${t.destino} · ${localDe(c.pt[0], c.pt[1]) || ""}`,
            mapa: `https://www.google.com/maps?q=${c.pt[0]},${c.pt[1]}`, complexa, dispensado: dispensados.has(id), ativa: false });
        }
        if (a.iFora == null) continue;
        const pF = trilha[a.iFora], pS = trilha[a.iSaiu];
        const local = localDe(pF[0], pF[1]);
        const id = `desvio:trecho:${placa}:${hoje}:${t.chave}`;
        const km = (a.dFora / 1000).toFixed(1).replace(".", ",");
        let texto = `${t.destino[0].toUpperCase() + t.destino.slice(1)}, saiu do caminho${a.via ? " na " + a.via : ""}`;
        if (a.parada) {
          const s = a.parada, fimS = new Date(+s.ini + s.min * 60000), ativaS = s.data === stops[stops.length - 1]?.data && agora - fimS < 8 * 60000;
          const min = ativaS ? Math.max(s.min, Math.floor((agora - s.ini) / 60000)) : s.min;
          texto += ` e parou ${tempoLegivel(min)}${ativaS ? " (parado agora)" : ""} em ${local || "?"}, ${km} km fora do caminho`;
          res.desvios = res.desvios.filter((d) => d.id !== `desvio:parada:${placa}:${s.data}`); // já está aqui
        } else texto += ` e seguiu no sentido contrário até ${local || "?"}, ${km} km fora do caminho`;
        res.desvios.push({ id, tipo: "regiao", veiculo: placa, hora: a.hora ? "~" + hhmm(a.hora) : "", texto,
          mapa: `https://www.google.com/maps/dir/${pS[0]},${pS[1]}/${pF[0]},${pF[1]}`, complexa, dispensado: dispensados.has(id), lat: pF[0], lon: pF[1],
          aprendido: (() => { const x = lugarAprendido(pF[0], pF[1], aprendidos); return x ? `${x.nome}: “${x.motivo}”` : ""; })(), ativa: !!(a.parada && a.parada.data === stops[stops.length - 1]?.data && agora - (+a.parada.ini + a.parada.min * 60000) < 8 * 60000) });
      }
    }
  }
  res.paradas.sort((x, y) => (y.ativa - x.ativa) || (y.degrau - x.degrau));
  res.desvios.sort((x, y) => (y.ativa - x.ativa) || String(y.hora).replace("~", "").localeCompare(String(x.hora).replace("~", "")));
  return res;
}

// ---------------- Notícias ----------------
// Local da ocorrência: "PAVUNA | ACIDENTE ...", vias ("Linha Vermelha"), "Rua X", comunidades, bairros e cidades.
const GAZ = [...VIAS.map((n) => [n, "via"]), ...CIDADES.map((n) => [n, "cidade"]), ...BAIRROS.map((n) => [n, "bairro"])]
  .map(([n, t]) => [n, t, new RegExp("(^|[^A-Z0-9])" + esc(semAcento(n)).replace(/\\ /g, "\\s+") + "($|[^A-Z0-9])")])
  .sort((a, b) => b[0].length - a[0].length);
export function localDaNoticia(texto) {
  const t = String(texto || "").replace(/#\w+/g, " ");
  const T = semAcento(t);
  const achados = [];
  const add = (nome) => { const k = semAcento(nome); if (nome && !achados.some((x) => semAcento(x).includes(k) || k.includes(semAcento(x)))) achados.push(nome); };
  // 1) cabeçalho no estilo do COR: "REGIÃO | EVENTO"
  const cab = t.match(/^(?:[\d/]+\s*-\s*[\dh:]+\s*-\s*)?([A-ZÀ-Ú][A-ZÀ-Ú .'-]{2,40})\s*\|/);
  if (cab && GAZ.some(([, , rx]) => rx.test(semAcento(cab[1].trim())) )) add(titulo(cab[1].trim()));
  // 2) logradouros escritos no texto
  for (const m of t.matchAll(/\b(?:na|no|da|do)\s+((?:Rua|Avenida|Av\.|Estrada|Rodovia|Travessa|Praça|Largo|Elevado|Túnel|Viaduto|Ponte)\s+(?:[A-ZÀ-Ú0-9][\wÀ-ú.'-]*|d[aeo]s?|de)(?:\s+(?:[A-ZÀ-Ú0-9][\wÀ-ú.'-]*|d[aeo]s?|de)){0,5})/g))
    add(m[1].replace(/\s+(d[aeo]s?|de)$/i, ""));
  // 3) vias, comunidades, bairros e cidades conhecidos
  for (const [nome, , rx] of GAZ) { if (achados.length >= 4) break; if (rx.test(T)) add(nome); }
  return achados.slice(0, 4);
}
const titulo = (s) => s.toLowerCase().replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toUpperCase()).replace(/\b(Da|De|Do|Das|Dos|E)\b/g, (x) => x.toLowerCase());
const CATEGORIAS = [
  ["Tiroteio", /tiroteio|\btiros?\b|disparos?|baleado|bala perdida|confronto|ataque a|invad/i],
  ["Roubo", /roubo|roubad|assalt|arrast[aã]o|sequestr|ref[eé]ns?|carga roubada/i],
  ["Operação policial", /opera[cç][aã]o|\bbope\b|\bcore\b|\bbpm\b|pol[ií]cia|policiais|pris[aã]o|presos?|apreend/i],
  ["Manifestação", /manifesta|protesto|barricada|[ôo]nibus (incendiad|queimad)|incendi|queima de/i],
  ["Acidente", /acidente|capot|colis[aã]o|atropel|tomb(ou|ad)|engavetamento/i],
  ["Trânsito", /engarraf|congestion|tr[aâ]nsito (lento|intenso|parado|retido|congestionado)|interdi|bloquead|bloqueio|reten[cç][aã]o|lentid[aã]o/i],
];
const ALTA = /tiroteio|\btiros\b|baleado|roubo de carga|arrast[aã]o|manifesta|protesto|barricada|incendi|totalmente interditad|pistas? (fechad|interditad)|acidente grave|v[ií]tima|morto|morre|feridos?|opera[cç][aã]o policial|confronto|sequestr|ref[eé]ns/i;
const RUIDO = /engui[cç]ad|siga nossas redes|whatsapp|telegram|instagram|calor \d|protocolo de calor/i;

export function lugaresDasCercas(cercas) {
  const ignorar = new Set(["AREA SUSPEITA", "RETORNO BASE", "CAMPO", "CERCA TEMPORARIA", "ATENCAO ATENCAO ATENCAO"]);
  const s = new Set();
  for (const c of cercas) for (const parte of c.split(/\s+-\s+|\s+X\s+/)) {
    const p = semAcento(parte.replace(/\b(PERIGO|ATEN[CÇ][AÃ]O|ALERTA|\d+)\b/gi, "").trim());
    if (p.length >= 5 && !ignorar.has(p)) s.add(p);
  }
  return [...s];
}

export function montarNoticias(posts, agora, horas, lugares, dispensados) {
  const vistos = new Set(), out = [];
  for (const p of posts) {
    if (vistos.has(p.id)) continue;
    vistos.add(p.id);
    if (agora - p.ts > horas * 3600000) continue;
    const t = p.texto || "";
    if (RUIDO.test(t) && !ALTA.test(t)) continue;
    const cats = CATEGORIAS.filter(([, rx]) => rx.test(t)).map(([n]) => n);
    if (!cats.length) continue;
    const alta = ALTA.test(t), ta = semAcento(t);
    const locais = lugares.filter((l) => new RegExp("\\b" + esc(l) + "\\b").test(ta)).slice(0, 4);
    const midias = p.midias || [];
    const midia = p.video || midias.some((m) => m.tipo === "video") ? "vídeo" : p.foto || midias.length ? "foto" : null;
    out.push({ id: p.id, conta: p.conta, data: ddmmhhmm(new Date(p.ts)), ts: p.ts, texto: t.slice(0, 600), url: p.url,
      categorias: cats, alta: alta || locais.length > 0, cercas: locais, local: (() => { const l = localDaNoticia(t); if (!l.length && /linhaamarela/i.test(p.conta)) l.push("Linha Amarela"); return l; })(), midia, midias, dispensado: dispensados.has("noticia:" + p.id) });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

// ---------------- Estado final ----------------
// Histórico de velocidade: só leituras acima de 100 km/h, por dia e placa: [hora, km/h, lat, lon]
export const VEL_LIMITE = 100;
export function registrarVelocidades(hist, grade, empresa, agora = new Date()) {
  hist = hist || {};
  for (const r of linhasParaObjetos(grade)) {
    if (empresa && !semAcento(r["EMPRESA"]).includes(semAcento(empresa)) && !/LP ALIMENTOS/.test(semAcento(r["EMPRESA"]))) continue;
    const kmh = Math.round(num(r["KM/H GPS"]) || 0);
    const quando = lerData(r["DATA GPS"]) || lerData(r["DATA COM"]) || agora;
    const dia = `${quando.getFullYear()}-${String(quando.getMonth() + 1).padStart(2, "0")}-${String(quando.getDate()).padStart(2, "0")}`;
    const placa = placaBase(r["VEÍCULO"] || "", r["PLACA"] || "");
    // maior velocidade do dia (qualquer valor), para a coluna "Vel. histórica"
    const mx = ((hist.max = hist.max || {})[dia] = hist.max[dia] || {});
    if (kmh > 0 && (!mx[placa] || kmh > mx[placa][0])) mx[placa] = [kmh, hhmm(quando)];
    if (kmh <= VEL_LIMITE) continue;
    const lista = ((hist[dia] = hist[dia] || {})[placa] = hist[dia][placa] || []);
    const h = hhmm(quando);
    if (lista.some((x) => x[0] === h)) continue; // mesma leitura (primário e SEC, ou leitura repetida)
    lista.push([h, kmh, +num(r["LAT"]).toFixed(4), +num(r["LON"]).toFixed(4)]);
  }
  const dias = Object.keys(hist).filter((d) => d !== "max").sort();
  while (dias.length > 120) delete hist[dias.shift()]; // guarda ~4 meses
  for (const d of Object.keys(hist.max || {}).sort().slice(0, -120)) delete hist.max[d];
  return hist;
}

export function montarEstado(brutos, dispensados, cfg, agora, cercas) {
  // rota lançada num carro mas feita por outro (troca de placa na aba Entregas): os clientes vão para o carro certo
  if (brutos.mapa && brutos.trocas) brutos = { ...brutos, mapa: aplicarTrocas(brutos.mapa, brutos.trocas, +new Date(agora.toDateString())) };
  const empresa = cfg.empresa;
  const veicL = linhasParaObjetos(brutos.veiculos);
  const placas = {};
  for (const r of veicL) {
    const b = placaBase(r["VEÍCULO"], r["PLACA"]);
    for (const p of [r["PLACA"], r["VEÍCULO"]]) if (p) placas[p.toUpperCase().trim()] = b;
  }
  const falhas = lerFalhas(cfg.falhasConhecidas);
  const hoje = agora.toDateString();
  const alertas = normalizarAlertas(linhasParaObjetos(brutos.pendentes), linhasParaObjetos(brutos.historico), empresa, placas)
    .filter((a) => a.data.toDateString() === hoje);
  for (const a of alertas) {
    const conhecidas = falhas[a.veiculo] || [];
    a.conhecido = conhecidas.some((k) => semAcento(a.evento).includes(k));
    a.id = "alerta:" + (a.cods[0] || a.veiculo + a.data.getTime());
    a.dispensado = dispensados.has(a.id);
  }
  const perigo = alertas.filter((a) => a.nivel === "perigo" && !a.conhecido && (a.tipo !== "area" || a.acao === "entrada"));
  const atencao = alertas.filter((a) => a.tipo === "area" && a.acao === "entrada" && a.nivel === "atencao");

  const porVeic = new Map();
  for (const a of alertas) if (a.tipo === "base" || a.tipo === "area" || !a.conhecido) {
    if (!porVeic.has(a.veiculo)) porVeic.set(a.veiculo, []);
    porVeic.get(a.veiculo).push(a);
  }
  // fim de rota por carro, vindo da aba Entregas (volta à base / saiu da região da rota / todos os clientes feitos)
  const fimEntregas = {};
  const ent = brutos.entregas;
  if (ent?.carros && new Date(ent.em || 0).toDateString() === agora.toDateString()) for (const c of ent.carros) {
    if (c.socorro) continue;
    const fim = c.retorno || c.fimLonge || (c.total > 0 && c.faltam === 0 && c.ultima ? c.ultima + 10 * 60000 : null);
    if (fim) fimEntregas[placaBase(c.placaReal || c.placa)] = fim;
  }
  const mapaA = brutos.mapa ? analisarMapa(brutos.mapa, brutos.rastros, agora, dispensados, { aprendidos: brutos.aprendidos || [], comunidades: brutos.comunidades || [], fimEntregas })
    : { paradas: montarParadasProprias(brutos.rastros, agora, dispensados), desvios: [], porPlaca: {}, rotas: {}, saidas: {}, retornos: {} };
  let veiculos = montarVeiculos(veicL, empresa, agora, cfg.offlineMin, brutos.rastros);
  // só carros em rota (com cliente / bolinha no Acompanhamento de Serviço)
  let comCli = null;
  if (brutos.mapa?.clientes?.length) {
    const ids = new Set(brutos.mapa.clientes.map((c) => c.veicId));
    comCli = new Set(brutos.mapa.veiculos.filter((v) => ids.has(v.id)).map((v) => placaBase(v.ident || v.placa, v.placa)));
    veiculos = veiculos.filter((v) => comCli.has(v.veiculo));
  }
  for (const v of veiculos) {
    const la = num(v.lat), lo = num(v.lon);
    const cerca = brutos.mapa ? cercaEm(la, lo, brutos.mapa.poligonos) : null;
    v.bairro = [localDe(la, lo), cerca?.nome].filter(Boolean).join(" · ");
    if (cerca && /GARAGEM/.test(semAcento(cerca.grupo))) v.naBase = true;
    if (cerca && /OFICINA/.test(semAcento(cerca.grupo))) v.naOficina = true;
    const p = mapaA.porPlaca[v.veiculo];
    if (p && brutos.mapa) { v.paradoMin = p.min; v.paradoIncerto = false; v.paradoTxt = p.min < 30 ? "menos de 30 min" : Math.floor(p.min / 30) * 30 + " min"; if (p.onde === "base") v.naBase = true; }
    else if (brutos.mapa && v.kmh > 3) { v.paradoMin = 0; v.paradoTxt = ""; }
  }
  const offline = veiculos.filter((v) => v.offline).sort((a, b) => (b.offlineMin ?? 1e9) - (a.offlineMin ?? 1e9));

  const saiu = new Set(alertas.filter((a) => a.tipo === "base" && a.acao === "saida").map((a) => a.veiculo));
  for (const p of Object.keys(mapaA.saidas)) saiu.add(p);
  // em rota = só carros com cliente no Acompanhamento de Serviço (os outros saem para oficina, lavagem etc.)
  if (comCli) for (const p of [...saiu]) if (!comCli.has(p)) saiu.delete(p);
  const ultimaBase = new Map();
  for (const a of alertas) if (a.tipo === "base") ultimaBase.set(a.veiculo, a);
  const retSet = new Set([...ultimaBase].filter(([v, a]) => a.acao === "entrada" && saiu.has(v)).map(([v]) => v));
  for (const [p, h] of Object.entries(mapaA.retornos)) if (!ultimaBase.has(p) || ultimaBase.get(p).acao === "entrada") retSet.add(p);
  const retornaram = [...retSet].sort();
  const naRua = [...saiu].filter((v) => !retSet.has(v)).sort();

  const js = (a) => ({ id: a.id, veiculo: a.veiculo, hora: hhmm(a.data), evento: a.evento, nivel: a.nivel, tipo: a.tipo,
    situacao: a.situacao, rastreadores: [...a.rastreadores].sort(), tratadoPor: a.tratadoPor, conhecido: a.conhecido,
    dispensado: a.dispensado, mapa: a.lat ? `https://www.google.com/maps?q=${a.lat.replace(",", ".")},${a.lon.replace(",", ".")}` : "" });

  const todosV = new Set([...porVeic.keys(), ...Object.keys(mapaA.saidas)]);
  const linhaTempo = [...todosV].sort().map((v) => {
    const evs = porVeic.get(v) || [];
    const frases = evs.map((a) => [hhmm(a.data), fraseEvento(a) + (a.nivel === "perigo" ? " ⚠️" : "")]);
    if (!evs.some((a) => a.tipo === "base" && a.acao === "saida") && mapaA.saidas[v] && mapaA.saidas[v] !== "?") frases.push([mapaA.saidas[v], `${mapaA.saidas[v]} saiu da base`]);
    if (!evs.some((a) => a.tipo === "base" && a.acao === "entrada") && mapaA.retornos[v]) frases.push([mapaA.retornos[v], `${mapaA.retornos[v]} voltou para a base`]);
    frases.sort((x, y) => x[0].localeCompare(y[0]));
    return { veiculo: v, eventos: frases.map((f) => f[1]), perigo: evs.some((a) => a.nivel === "perigo" && !a.conhecido) };
  });
  const rastreadores = montarRastreadores(montarVeiculos(veicL, empresa, agora, 30, brutos.rastros), alertas, brutos.mapa, comCli, dispensados, agora);
  const noticias = montarNoticias(brutos.posts || [], agora, cfg.horasNoticias, lugaresDasCercas(cercas), dispensados);
  const offPrim = offline.filter((v) => v.rastreador === "PRIMÁRIO");
  return {
    resumo: {
      atualizado: agora.toLocaleString("pt-BR"),
      alertasHoje: alertas.length, pendentes: alertas.filter((a) => a.situacao === "PENDENTE").length,
      perigoAbertos: perigo.filter((a) => !a.dispensado).length, entradasAtencao: atencao.length,
      sairamBase: saiu.size, retornaram, naRua, offlinePrimarios: offPrim.length, offlineTotal: offline.length,
      veiculos: new Set(veiculos.map((v) => v.veiculo)).size,
      noticiasImportantes: noticias.filter((n) => n.alta && !n.dispensado).length,
    },
    perigo: perigo.reverse().map(js), atencao: atencao.reverse().map(js), alertas: [...alertas].reverse().map(js),
    linhaTempo, offline, veiculos, noticias, rastreadores, paradas: mapaA.paradas, desvios: mapaA.desvios, rotas: mapaA.rotas,
  };
}

// ---------------- Aba RASTREADORES (Yago 18/12): problemas de rastreador vistos nos alertas e no mapa ----------------
// sem sinal 30+ min · variação elétrica (quantidade no dia) · bloqueio do Guardian · carro sem secundário (SEC ou Guardian)
export function montarRastreadores(todos, alertas, mapa, comCli, dispensados, agora) {
  const dia = agora.toLocaleDateString("pt-BR"), out = [];
  const add = (tipo, placa, rastreador, detalhe, extra = {}) => {
    const id = `rast:${tipo}:${dia}:${placa}|${rastreador}`;
    out.push({ id, tipo, placa, rastreador, detalhe, emRota: comCli ? comCli.has(placa) : null, dispensado: dispensados.has(id), ...extra });
  };
  for (const v of todos) if (v.offlineMin != null && v.offlineMin >= 30)
    add("semsinal", v.veiculo, v.rastreador, `sem sinal há ${tempoLegivel(v.offlineMin)} (última comunicação ${v.dataCom})`, { min: v.offlineMin });
  const conta = (filtro) => {
    const g = {};
    for (const a of alertas.filter(filtro)) for (const r of a.rastreadores) { const k = a.veiculo + "|" + r; (g[k] = g[k] || []).push(a); }
    return Object.entries(g).map(([k, l]) => [k.split("|"), l.sort((x, y) => x.data - y.data)]);
  };
  for (const [[placa, r], l] of conta((a) => a.tipo === "tensao"))
    add("tensao", placa, r, `${l.length} alerta${l.length > 1 ? "s" : ""} de variação elétrica hoje (${hhmm(l[0].data)}${l.length > 1 ? " a " + hhmm(l[l.length - 1].data) : ""})`, { qtd: l.length });
  for (const [[placa, r], l] of conta((a) => /BLOQUE/.test(semAcento(a.evento))))
    add("bloqueio", placa, r, `${l.length} bloqueio${l.length > 1 ? "s" : ""} hoje: ${[...new Set(l.map((a) => a.evento))].join(" / ")} (${l.map((a) => hhmm(a.data)).join(", ")})`, { qtd: l.length });
  if (mapa?.veiculos?.length) {
    // secundário = SEC ou Guardian, venha do grupo (SECUNDÁRIOS), do nome ("OZZ-5F97 SEC") ou da placa ("SEC-..."),
    // seja no Acompanhamento de Serviço ou na grade de veículos. Casa pela placa e, se o nome não tiver placa inteira, pelos 4 finais.
    const nog = mapa.veiculos.filter((v) => /NOGMIX/i.test(v.empresa || ""));
    const pb = (v) => placaBase(v.ident || v.placa, v.placa);
    const ehSec = (v) => tipoRastreador(v.ident, v.placa, v.grupo) !== "PRIMÁRIO" || /SECUND/i.test(v.grupo || "");
    const cheia = (p) => /^[A-Z]{3}-\d[A-Z0-9]\d{2}$/.test(p);
    const comSec = new Set(), fins = new Set();
    const marca = (p) => { if (cheia(p)) comSec.add(p); else { const f = p.replace(/[^A-Z0-9]/g, "").slice(-4); if (f.length === 4) fins.add(f); } };
    for (const v of nog) if (ehSec(v)) { marca(pb(v)); marca(placaBase(v.placa)); }
    for (const v of todos) if (v.rastreador !== "PRIMÁRIO") marca(v.veiculo);
    const temSec = (p) => comSec.has(p) || fins.has(p.replace(/[^A-Z0-9]/g, "").slice(-4));
    const ja = new Set();
    for (const v of nog) if (!ehSec(v) && !temSec(pb(v)) && !ja.has(pb(v)) && ja.add(pb(v))) add("semsec", pb(v), "PRIMÁRIO", "não tem SEC nem Guardian no Acompanhamento de Serviço");
  }
  const ordem = { semsinal: 0, bloqueio: 1, tensao: 2, semsec: 3 };
  return out.sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || (b.min || b.qtd || 0) - (a.min || a.qtd || 0) || a.placa.localeCompare(b.placa));
}
