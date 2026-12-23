// Aba ENTREGAS: quando cada cliente foi atendido, a partir do Histórico de Posições do Unitrac
// (datalayer /history: posição a cada ~2 min com horário exato) e da "Data Realização" do cliente.
// Estudo de 17/12: a Data Realização do Unitrac cai no 1º minuto em que o carro para no raio do cliente
// (mediana 1 min, 33 m). Quando o carro para longe (entrega a pé / carrinho no Centro, ponto do cliente
// deslocado), o Unitrac não registra: aqui isso vira "provável" se o carro ficou parado ≥4 min a até 400 m.

const R = 6371000, RAD = Math.PI / 180;
export function dist(a1, o1, a2, o2) {
  const x = (o2 - o1) * RAD * Math.cos(((a1 + a2) / 2) * RAD), y = (a2 - a1) * RAD;
  return Math.sqrt(x * x + y * y) * R;
}

// Yago 18/12: base da LP Alimentos (onde os carros da LP terminam a rota; carregam na base NOGMIX)
function dentroPoli(lat, lon, pts) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
export const BASE_LP = [-22.711724, -43.728966];
export const LIM = { paradoRaio: 80, paradoMin: 3, provavelMin: 4, provavelDist: 400, baseDist: 400, longeBase: 1500, pertoDist: 200 };

// "17/12/2026 05:28:10" -> Date (hora local do PC)
export function dataGps(s) {
  const m = /(\d\d)\/(\d\d)\/(\d{2,4}) (\d\d):(\d\d)(?::(\d\d))?/.exec(s || "");
  if (!m) return null;
  const ano = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  if (ano < 2010) return null; // "01/01/01 00:00" = não realizado
  return new Date(ano, +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
}

// XML do /history -> [[segundosDoDia, lat, lon, ignição]]
export function lerHistorico(xml, dia0) {
  const out = [];
  for (const m of xml.matchAll(/<marker>([\s\S]*?)<\/marker>/g)) {
    const b = m[1], g = (t) => (b.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || "";
    const d = dataGps(g("datagps")), lat = +g("latitude"), lon = +g("longitude");
    if (!d || !lat || !lon) continue;
    out.push([Math.round((d - dia0) / 1000), +lat.toFixed(5), +lon.toFixed(5), g("ignicao") === "1" ? 1 : 0]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

// Data Realização do card do cliente (/infowindow/<c15>/2). Nunca usar o botão concluir() que vem junto.
export function lerRealizacao(html) { return campoInfo(html, "Data Realiza"); }
export function campoInfo(html, rotulo) {
  const m = new RegExp(rotulo + "[^<]*(?:</b>)?</td>\\s*<td>(?:<b>)?([^<]*)<").exec(html || "");
  return m ? m[1].trim() : "";
}

// ---------- troca de placa (rota lançada num carro com rastreador, mas feita por outro) ----------
const soPlaca = (p) => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const fmtPlaca = (p) => { const x = soPlaca(p); return x.length === 7 ? x.slice(0, 3) + "-" + x.slice(3) : x; };
export const chaveTroca = (dia0, rota) => `${dia0}|${rota}`;
// trocas = { "<dia0>|<rota>": "PLACA", "<dia0>|c:<c15>": { placa, motivo: "2saida"|"problema" } }.
// A troca por cliente (2ª saída / problema-socorro) vale mais que a troca da rota inteira.
export const chaveCli = (dia0, c15) => `${dia0}|c:${c15}`;
export function aplicarTrocas(mapa, trocas, dia0) {
  if (!mapa?.clientes || !trocas || !Object.keys(trocas).length) return mapa;
  let mudou = false;
  const clientes = mapa.clientes.map((c) => {
    const tc = trocas[chaveCli(dia0, c.c15)];
    const nova = tc?.placa || (c.rota && trocas[chaveTroca(dia0, c.rota)]);
    if (!nova || soPlaca(nova) === soPlaca(c.veiculo)) return c;
    const v = (mapa.veiculos || []).find((x) => !/SECUND/i.test(x.grupo || "") && [x.placa, x.ident].some((p) => soPlaca(p) === soPlaca(nova)));
    mudou = true;
    return { ...c, veicId: v ? v.id : "sem:" + soPlaca(nova), veiculo: v ? v.placa : fmtPlaca(nova), trocadaDe: c.veiculo, veicIdOrig: c.veicId, trocaMotivo: tc?.motivo || "rota" };
  });
  return mudou ? { ...mapa, clientes } : mapa;
}

// ---------- obs: o que aconteceu na entrega (interpretado aqui mesmo, nada sai do computador) ----------
const semA = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const APRENDE = {
  escolta: { nome: "escolta leva a mercadoria", raio: 1500 },
  pe: { nome: "entrega a pé / carrinho", raio: 800 },
  local: { nome: "entrega em outro local", raio: 400 },
};
export function interpretarObs(texto) {
  const t = semA(texto);
  if (!t.trim()) return null;
  if (/n[aã]o (foi )?entreg|nao fez|devolv|recus|fechad|remarc|cancel|voltou com|sem receb|nao receb|ficou para|amanha/.test(t)) return { st: "naofeita", nome: "não entregue" };
  if (/(segunda|2a|2ª|2o|outra) saida|segundo carregamento|recarreg/.test(t)) return { st: null, nome: "2ª saída (sai mais tarde)" };
  if (/escolta|seguranc|batedor|\bguia\b/.test(t)) return { st: "feita", aprende: "escolta", nome: "entregue · " + APRENDE.escolta.nome };
  if (/outro (local|endereco|lugar|ponto)|endereco (errado|diferente)|local diferente|ponto errado|bolinha errada|filial|deposito do cliente|entrega(m|r)? (no|na|em) /.test(t)) return { st: "feita", aprende: "local", nome: "entregue · " + APRENDE.local.nome };
  if (/a pe\b|carrinho|andando|na mao|caminhando/.test(t)) return { st: "feita", aprende: "pe", nome: "entregue · " + APRENDE.pe.nome };
  if (/entreg|feit[ao]|realizad|\bok\b|deixou|recebeu|descarreg/.test(t)) return { st: "feita", nome: "entregue (obs)" };
  return { st: null, nome: "anotação" };
}

// Erro de GPS: ponto isolado que "pula" longe (ex.: EJR-8A50 18/12 02:21 e 05:04, 9,8 km) e volta. Sai da conta.
export function limparPts(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    if (a && c && dist(a[1], a[2], b[1], b[2]) > 1000 && dist(b[1], b[2], c[1], c[2]) > 1000 && dist(a[1], a[2], c[1], c[2]) < 500) continue;
    out.push(b);
  }
  return out;
}
// Primário sem sinal: completa os buracos (>10 min sem posição) com o secundário (SEC / Guardian) do mesmo carro.
export function juntarFontes(prim, secs) {
  let usouSec = false;
  if (!secs?.length) return { pts: prim, usouSec };
  const extra = [];
  for (const sec of secs) for (const p of sec) {
    // primário mais perto antes e depois deste ponto do secundário
    let lo = 0, hi = prim.length - 1, k = prim.length;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (prim[m][0] >= p[0]) { k = m; hi = m - 1; } else lo = m + 1; }
    const antes = prim[k - 1], depois = prim[k];
    // Yago 22/12 (GVI-5E81 em Nova Friburgo): de ignição desligada o primário manda posição só a cada 10 min.
    // Só completa com o secundário quando o primário ficou mais de 15 min sem posição e não estava parado no mesmo lugar
    // (o GPS do secundário fica a dezenas de metros do primário e "quebrava" a parada no cliente: 91 min viravam 35).
    if (antes && Math.abs(p[0] - antes[0]) <= 300) continue;
    if (depois && Math.abs(depois[0] - p[0]) <= 300) continue;
    if (antes && depois && depois[0] - antes[0] <= 15 * 60) continue;
    if (antes && depois && dist(antes[1], antes[2], depois[1], depois[2]) < LIM.paradoRaio) continue;
    extra.push(p);
  }
  if (!extra.length) return { pts: prim, usouSec };
  usouSec = true;
  const pts = prim.concat(extra).sort((a, b) => a[0] - b[0]);
  const uniq = pts.filter((p, i) => !i || p[0] !== pts[i - 1][0]);
  return { pts: uniq, usouSec };
}

// períodos parados: pontos seguidos a até 80 m do primeiro, por ≥3 min
export function periodosParados(pts, dia0, minimo = LIM.paradoMin) {
  const out = [];
  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && dist(pts[i][1], pts[i][2], pts[j + 1][1], pts[j + 1][2]) < LIM.paradoRaio) j++;
    const min = (pts[j][0] - pts[i][0]) / 60;
    if (min >= minimo) {
      const n = j - i + 1;
      let la = 0, lo = 0;
      for (let k = i; k <= j; k++) { la += pts[k][1]; lo += pts[k][2]; }
      out.push({ ini: dia0 + pts[i][0] * 1000, fim: dia0 + pts[j][0] * 1000, min: Math.round(min), lat: la / n, lon: lo / n, ultimo: j === pts.length - 1 });
    }
    i = j + 1;
  }
  // Yago 22/12 (GVI-5E81, 08:40-10:10 em Nova Friburgo virou 35 min): o raio é medido do 1º ponto, que muitas vezes ainda é
  // o carro chegando; o GPS "anda" uns metros e a parada se partia em duas. Junta paradas seguidas no mesmo lugar.
  const junto = [];
  for (const s of out) {
    const a = junto[junto.length - 1];
    if (a && s.ini - a.fim <= 5 * 60000 && dist(a.lat, a.lon, s.lat, s.lon) < LIM.paradoRaio) {
      const wa = a.min || 1, ws = s.min || 1;
      Object.assign(a, { fim: s.fim, min: Math.round((s.fim - a.ini) / 60000), lat: (a.lat * wa + s.lat * ws) / (wa + ws), lon: (a.lon * wa + s.lon * ws) / (wa + ws), ultimo: s.ultimo });
    } else junto.push({ ...s });
  }
  return junto;
}

const hm = (t) => (t ? new Date(t).toTimeString().slice(0, 5) : "");

// mapa = brutos.mapa (clientes com rota/realTxt); posicoes = { dia, carros: { veicId: { pts } } }
// extras = { trocas, obs: { "<dia0>|<c15>": {texto} }, cliAprendidos: { codigoCliente: {tipo, lat, lon} } }
export function montarEntregas(mapa0, posicoes, extras = {}, agora = new Date()) {
  const dia0 = +new Date(agora.toDateString());
  const mapa = aplicarTrocas(mapa0, extras.trocas, dia0);
  const statusDia = extras.status || {}, cliApr = extras.cliAprendidos || {}, enguicos = extras.enguicos || {};
  const res = { carros: [], total: 0, feitas: 0, provaveis: 0, faltam: 0, em: agora.getTime() };
  if (!mapa?.clientes?.length) return res;
  const polis = mapa.poligonos || [];
  const g = polis.find((p) => /GARAGEM/i.test(p.grupo || ""));
  const basePt = g ? g.pontos.reduce((s, [y, x]) => [s[0] + y / g.pontos.length, s[1] + x / g.pontos.length], [0, 0]) : [-22.8131, -43.3276];
  const porVeic = {};
  // socorro: os clientes vão para o carro que socorreu, mas numa lista separada ("RJL-0A12 Socorro")
  for (const c of mapa.clientes) { const k = c.trocaMotivo === "socorro" ? c.veicId + "#socorro" : c.veicId; (porVeic[k] = porVeic[k] || []).push(c); }
  const doDia = posicoes?.dia === dia0;
  for (const [chave, clis] of Object.entries(porVeic)) {
    const veicId = clis[0].veicId, ehSocorro = chave.endsWith("#socorro");
    const prim = doDia ? posicoes.carros?.[veicId]?.pts || [] : [];
    const secs = doDia ? (posicoes.fontes?.[veicId] || []).map((id) => posicoes.carros?.[id]?.pts || []).filter((x) => x.length) : [];
    const junto = juntarFontes(prim, secs);
    const pts = limparPts(junto.pts);
    const segs = periodosParados(pts, dia0);
    const segs2 = periodosParados(pts, dia0, 2); // paradas curtas (o GPS manda ponto a cada ~2 min) só para achar entregas
    // viagens: saída da base -> volta (PARADA ≥3 min na base depois de ter ido a mais de 1,5 km; só passar pela Av. Brasil não conta).
    // Pode haver 2ª saída (Yago 18/12: alguns clientes esperam um carro voltar, carregar e sair de novo).
    const viagens = [];
    {
      let ultBase = null, fora = null;
      const ehLP = /LP ALIMENTOS/i.test((mapa.veiculos || []).find((x) => x.id === veicId)?.empresa || "");
      const dBase = (lat, lon) => Math.min(dist(lat, lon, basePt[0], basePt[1]), ehLP ? dist(lat, lon, BASE_LP[0], BASE_LP[1]) : Infinity);
      const longeTb = (q) => q && dBase(q[1], q[2]) > LIM.longeBase;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], d = dBase(p[1], p[2]), t = dia0 + p[0] * 1000;
        if (!fora) {
          if (d < LIM.baseDist) ultBase = t; // só conta saída depois de o carro ter estado na base (carro que dormiu fora chega antes)
          else if (ultBase && d > LIM.longeBase && longeTb(pts[i + 1]) && longeTb(pts[i + 2])) { fora = { saida: ultBase, tLonge: t, volta: null }; viagens.push(fora); }
        } else {
          const s = segs.find((x) => x.ini > fora.tLonge && x.ini <= t && dBase(x.lat, x.lon) < LIM.baseDist);
          if (s) { fora.volta = s.ini; fora = null; ultBase = s.fim; while (i + 1 < pts.length && dia0 + pts[i + 1][0] * 1000 <= s.fim) i++; }
        }
      }
    }
    const saida = viagens[0]?.saida || null, ultV = viagens[viagens.length - 1];
    const retorno = ultV?.volta || null; // na base agora (depois de pelo menos uma viagem)
    const fimDia = agora.getHours() >= 18;
    const placaR = clis[0]?.veiculo || "";
    const terminou = !!retorno && !(enguicos[`${dia0}|${placaR}`] || []).some((x) => !x.fim);
    const itens0 = clis.map((c) => {
      const real = dataGps(c.realTxt);
      const manual = statusDia[`${dia0}|${c.c15}`]; // "confirmado" | "pendente" (botões da aba Entregas)
      const apr = cliApr[c.codigo];
      // distância do carro parado até o cliente (ou até o lugar onde você ensinou que a entrega é feita)
      const dCli = (s) => Math.min(dist(c.lat, c.lon, s.lat, s.lon), apr?.lat != null ? dist(apr.lat, apr.lon, s.lat, s.lon) : Infinity);
      const raioProv = Math.max(LIM.provavelDist, apr ? APRENDE[apr.tipo]?.raio || 0 : 0);
      const ds = segs.map((s) => ({ s, d: Math.round(dCli(s)) }));
      let st, seg = null, d = null, cheg = null;
      if (real) {
        const t = +real;
        const cand = ds.filter(({ s, d }) => t >= s.ini - 5 * 60000 && t <= s.fim + 10 * 60000 && d < 1000).sort((a, b) => a.d - b.d)[0];
        st = "feita"; if (cand) { seg = cand.s; d = cand.d; }
        cheg = seg ? Math.min(seg.ini, t) : t;
      } else {
        const cand = ds.filter(({ s, d }) => d <= raioProv && s.min >= LIM.provavelMin).sort((a, b) => a.d - b.d || a.s.ini - b.s.ini)[0];
        if (cand) { st = "provavel"; seg = cand.s; d = cand.d; cheg = seg.ini; }
        else if (/PASSAGEM/i.test(c.situacao)) {
          st = "passou";
          let best = null;
          for (const p of pts) { const dd = dist(c.lat, c.lon, p[1], p[2]); if (!best || dd < best.dd) best = { dd, t: dia0 + p[0] * 1000 }; }
          if (best && best.dd < 500) { cheg = best.t; d = Math.round(best.dd); }
        } else st = retorno && fimDia ? "naofeita" : retorno ? "espera" : "pendente";
      }
      // Yago 18/12: só é FEITO o que é 100% certo (Unitrac registrou) ou o que você confirmou. O resto é NÃO FEITO.
      const stAuto = st;
      st = manual === "confirmado" ? "confirmado" : manual === "pendente" ? "pendente" : stAuto === "feita" ? "feito" : "naofeito";
      // Yago 18/12: carro que voltou para a base depois da rota = rota terminada, o que faltava conta como feito.
      // Exceto: cliente de 2ª saída enquanto o carro só fez 1 viagem, e carro enguiçado (sem "Resolvido").
      // Yago 18/12: parou até 200 m do cliente (ex.: rua sem acesso para o caminhão) = foi à área do cliente = feito.
      // Yago 21/12: o carro foi à área do cliente = feito. Comparado com o levantamento real de 21/12:
      //  - parada curta bem perto (KQJ 609164: 3 min a 18 m; TUM 203456: 2 min a 24 m)
      //  - parou perto e saiu (948791 a 234 m, 822067 a 301 m) ou está parado ali há 10+ min (KPA 661248, 14 min a 333 m)
      //  - um pouco mais longe e saiu (a pé / carrinho): TUM 916282 8 min a 417 m; KZB 668038 30 min a 594 m (até 650 m só com 25+ min;
//    KZA 203680 21 min a 532 m NÃO foi entregue)
      if (st === "naofeito") {
        // só paradas depois de sair da base e fora dela (a noite parado na base não conta)
        const naRua = (s) => (!saida || s.fim > saida) && dist(s.lat, s.lon, basePt[0], basePt[1]) > LIM.baseDist;
        const ok = segs2.filter(naRua).map((s) => ({ s, d: Math.round(dCli(s)) })).filter(({ s, d }) => (d <= 150 && s.min >= 2) || (d <= LIM.pertoDist && s.min >= 4)
          || (d <= 450 && s.min >= 4 && (!s.ultimo || s.min >= 10)) || (d <= 650 && s.min >= 25 && !s.ultimo)).sort((a, b) => a.d - b.d)[0];
        if (ok) { st = "perto"; if (!seg || stAuto !== "provavel") { seg = ok.s; d = ok.d; cheg = ok.s.ini; } }
      }
      if (st === "naofeito" && terminou && !(((extras.trocas || {})[chaveCli(dia0, c.c15)]?.motivo === "2saida" || c.trocaMotivo === "2saida") && viagens.length < 2)) st = "finalizado";
      return { nome: c.nome, codigo: c.codigo, c15: c.c15, rota: c.rota || "", doc: c.doc || "", situacao: c.situacao, st, stAuto,
        aprendido: apr ? APRENDE[apr.tipo]?.nome || apr.tipo : "",
        lat: c.lat, lon: c.lon, segLat: seg?.lat ?? null, segLon: seg?.lon ?? null, trocadaDe: c.trocadaDe || "", trocaMotivo: c.trocaMotivo || "",
        chegada: cheg, saida: seg && !seg.ultimo ? seg.fim : null,
        noLocal: !!(seg && seg.ultimo), min: seg ? Math.round(((seg.ultimo ? agora.getTime() : seg.fim) - cheg) / 60000) : null, dist: d, real: real ? +real : null };
    });
    // Yago 21/12 (RJL-0A12): carro que fez a região da rota e foi embora para longe (sem voltar à base) = rota finalizada.
    // Regra: já fez pelo menos 1 cliente, posição recente, e nos últimos 40 min ficou sempre a 5+ km de qualquer cliente
    // que falta (agora 8+ km) sem estar se aproximando deles (quem vai para outro grupo de clientes chega mais perto).
    let fimLonge = null;
    if (!terminou && pts.length && !(enguicos[`${dia0}|${placaR}`] || []).some((x) => !x.fim)) {
      const falta = itens0.filter((x) => x.st === "naofeito");
      const fez = itens0.some((x) => ["feito", "confirmado", "perto"].includes(x.st));
      const ult = pts[pts.length - 1], tUlt = dia0 + ult[0] * 1000;
      if (falta.length && fez && agora.getTime() - tUlt <= 45 * 60000) {
        const dF = (p) => Math.min(...falta.map((x) => dist(x.lat, x.lon, p[1], p[2])));
        // Yago 21/12 (KZA-9D20): fez os clientes longe (Seropédica) e volta para os que faltam (S. J. de Meriti) = NÃO terminou.
        // Por isso também precisa estar longe de TODOS os clientes do carro (inclusive os já feitos) nos últimos 40 min.
        const dT = (p) => Math.min(...itens0.map((x) => dist(x.lat, x.lon, p[1], p[2])));
        const ult30 = pts.filter((p) => p[0] >= ult[0] - 40 * 60);
        const p0 = ult30[0];
        if (ult30.length >= 3 && ult[0] - p0[0] >= 30 * 60 && dF(ult) > 8000 && ult30.every((p) => dF(p) > 5000 && dT(p) > 3000) && dF(ult) >= dF(p0) - 500) {
          fimLonge = tUlt;
          for (const x of itens0) if (x.st === "naofeito" && !(((extras.trocas || {})[chaveCli(dia0, x.c15)]?.motivo === "2saida" || x.trocaMotivo === "2saida") && viagens.length < 2)) { x.st = "finalizado"; x.fimLonge = true; }
        }
      }
    }
    // Yago 23/12: quilometragem desde a saída da base até o fim da rota (volta à base, ou parada final em oficina /
    // lava-jato / garagem / base LP / Lote XV etc. depois do último cliente), mesmo que tenha deixado clientes para trás.
    let km = null, kmFim = null, kmAndamento = false;
    if (saida && pts.length && !ehSocorro) {
      const feitosT = itens0.filter((x) => ["feito", "confirmado", "perto"].includes(x.st)).map((x) => x.saida || x.chegada).filter(Boolean);
      const tUltCli = feitosT.length ? Math.max(...feitosT) : null;
      const acabou = terminou || fimLonge || (itens0.length && itens0.every((x) => x.st !== "naofeito" && x.st !== "pendente"));
      let fim = retorno || null;
      if (acabou && tUltCli) {
        const longeCli = (q) => itens0.every((x) => dist(x.lat, x.lon, q.lat, q.lon) > 1000);
        const lugarFim = (q) => polis.some((pl) => /OFICINA|LAVA|GARAGEM/i.test(pl.grupo || "") && dentroPoli(q.lat, q.lon, pl.pontos)) || dist(q.lat, q.lon, BASE_LP[0], BASE_LP[1]) < LIM.baseDist;
        const s = segs.find((q) => q.ini > tUltCli && longeCli(q) && ((q.fim - q.ini >= 15 * 60000 && lugarFim(q)) || q.fim - q.ini >= 40 * 60000));
        if (s && (!fim || s.ini < fim)) fim = s.ini;
      }
      if (!fim && !acabou) kmAndamento = true;
      if (!fim && acabou) fim = fimLonge || null;
      const t0 = (saida - dia0) / 1000, t1 = fim ? (fim - dia0) / 1000 : Infinity;
      let m = 0, ant = null;
      for (const p of pts) {
        if (p[0] < t0) continue; if (p[0] > t1) break;
        if (ant) m += dist(ant[1], ant[2], p[1], p[2]);
        ant = p;
      }
      km = Math.round(m / 100) / 10; kmFim = fim;
    }
    // Yago 18/12: um cliente com 2+ notas aparece uma vez só (vale o melhor status entre as notas)
    const ORD = { feito: 0, confirmado: 1, perto: 2, finalizado: 3, pendente: 4, naofeito: 5 };
    const porCli = new Map();
    for (const x of itens0) {
      const k = `${x.codigo || x.c15}|${x.rota}|${x.trocaMotivo}`, o = porCli.get(k);
      if (!o) { porCli.set(k, { ...x, c15s: [x.c15], docs: x.doc ? [x.doc] : [] }); continue; }
      o.c15s.push(x.c15); if (x.doc) o.docs.push(x.doc);
      if ((ORD[x.st] ?? 9) < (ORD[o.st] ?? 9)) Object.assign(o, { ...x, c15s: o.c15s, docs: o.docs });
    }
    const itens = [...porCli.values()];
    itens.sort((a, b) => (a.chegada ?? 9e15) - (b.chegada ?? 9e15) || a.nome.localeCompare(b.nome));
    const n = (k) => itens.filter((x) => x.st === k).length;
    const feitas = n("feito") + n("confirmado") + n("finalizado") + n("perto"), prov = n("confirmado"), faltam = itens.length - feitas;
    const comHora = itens.filter((x) => x.chegada && (x.st === "feito" || x.st === "confirmado" || x.st === "perto"));
    const finalizados = n("finalizado");
    const v = (mapa.veiculos || []).find((x) => x.id === veicId);
    const durs = comHora.filter((x) => x.min != null && !x.noLocal).map((x) => x.min);
    const rotas = {};
    for (const c of clis) if (c.rota) rotas[c.rota] = rotas[c.rota] || { rota: c.rota, n: 0, trocadaDe: c.trocadaDe || "" }, rotas[c.rota].n++;
    const placaReal = clis[0].veiculo || v?.placa || veicId;
    res.carros.push({ veicId: chave, placa: ehSocorro ? placaReal + " Socorro" : placaReal, placaReal, socorro: ehSocorro, socorroDe: ehSocorro ? [...new Set(clis.map((c) => c.trocadaDe))].join(", ") : "", semRastreador: veicId.startsWith("sem:"), rotas: Object.values(rotas), itens, finalizados, total: itens.length, feitas, provaveis: prov, faltam,
      saida, retorno, fimLonge, km, kmFim, kmAndamento, viagens: viagens.map((v) => [v.saida, v.volta]), primeira: comHora[0]?.chegada || null, ultima: comHora.length ? comHora[comHora.length - 1].chegada : null,
      mediaMin: durs.length ? Math.round(durs.reduce((s, x) => s + x, 0) / durs.length) : null,
      semHistorico: !pts.length, viaSec: junto.usouSec, primSemSinal: !!(secs.length && (!prim.length || agora.getTime() - (dia0 + prim[prim.length - 1][0] * 1000) > 30 * 60000)), ultPos: pts.length ? dia0 + pts[pts.length - 1][0] * 1000 : null });
    res.total += itens.length; res.feitas += feitas; res.provaveis += prov; res.faltam += faltam;
  }
  res.carros.sort((a, b) => a.placa.localeCompare(b.placa));
  return res;
}
export { hm };
