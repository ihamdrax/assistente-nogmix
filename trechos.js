// Desvio de rota por TRECHO: o dia de cada carro é dividido em trechos entre "âncoras" (base, clientes visitados).
// Em cada trecho o carro deve ir do ponto A ao ponto B (próximo cliente ou a base). Caminhos alternativos são normais;
// só vira desvio quando o carro sai do caminho pelas ruas (OSRM, com alternativas) E
//   - fica parado 20 min ou mais fora do caminho, longe de clientes, posto e base, ou
//   - anda no sentido contrário ao destino (se afasta 3 km ou mais do destino depois de já ter chegado mais perto).
// Funções puras: usadas pelo segundo plano (pedir as rotas) e pela análise (avaliar).

export function distM(a1, o1, a2, o2) {
  const r = Math.PI / 180, x = (o2 - o1) * r * Math.cos(((a1 + a2) / 2) * r), y = (a2 - a1) * r;
  return Math.hypot(x, y) * 6371000;
}
const dataStop = (s) => { const m = String(s).match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})/); return m ? new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +m[6]) : null; };
import { episodiosComunidade } from "./comunidades.js";
const semAc = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
function dentro(lat, lon, pts) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
const perto = (lat, lon, p, folga) => dentro(lat, lon, p.pontos) || p.pontos.some(([y, x]) => distM(lat, lon, y, x) < folga);
// base, oficinas, postos e lava-jatos a partir das cercas da NOGMIX
export function contextoMapa(mapa, agora) {
  const polis = mapa.poligonos || [];
  const base = polis.filter((p) => /GARAGEM/.test(semAc(p.grupo)));
  const apoio = polis.filter((p) => /POSTO|LAVA|OFICINA/.test(semAc(p.grupo)));
  const basePt = base[0] ? base[0].pontos.reduce((s, [y, x]) => [s[0] + y / base[0].pontos.length, s[1] + x / base[0].pontos.length], [0, 0]) : [-22.8131, -43.3276];
  return { agora, basePt, naBase: (lat, lon) => base.some((p) => perto(lat, lon, p, 250)) || distM(lat, lon, basePt[0], basePt[1]) < 600 || distM(lat, lon, -22.711724, -43.728966) < 400, // + base LP Alimentos
    apoio: (lat, lon) => apoio.some((p) => perto(lat, lon, p, 150)) };
}
const dentroCom = (lat, lon, com) => dentro(lat, lon, com.pts) || com.pts.some(([y, x]) => distM(lat, lon, y, x) < 200);
export const chaveTrecho = (A, B) => `${A[0].toFixed(4)},${A[1].toFixed(4)}>${B[0].toFixed(4)},${B[1].toFixed(4)}`;

export const LIM = { parada: 20, regressao: 3000, fora: 1500, foraComplexa: 2500, volta: 600, fatorTempo: 1.8 };

// ctx: { naBase(lat,lon), apoio(lat,lon) (posto/lava/oficina), basePt, agora }
export function trechosDoVeiculo(clis, stopsBrutos, trilha, ctx) {
  const hoje0 = +new Date(ctx.agora.toDateString());
  const stops = stopsBrutos.map((s) => ({ ...s, ini: s.ini || dataStop(s.data) })).filter((s) => s.ini && +s.ini + s.min * 60000 >= hoje0);
  if (!trilha?.length || !stops.length) return [];
  // alinha cada STOP a um ponto do rastro (em ordem). Pega a PRIMEIRA passagem pelo local depois do STOP anterior
  // (o ponto mais perto dentro dessa passagem), não o ponto mais perto do dia todo: em área de entrega densa
  // (ex.: Niterói, Centro) o carro passa várias vezes perto do mesmo lugar e o "mais perto" caía numa visita de horas depois.
  // Raio cresce se não achar (o rastro do Unitrac às vezes corta a chegada ao cliente).
  let j0 = 0;
  for (const s of stops) {
    for (const raio of [700, 2500]) {
      const run = [];
      for (let j = j0; j < trilha.length; j++) {
        const d = distM(s.lat, s.lon, trilha[j][0], trilha[j][1]);
        if (d <= raio) run.push([j, d]);
        else if (run.length) break; // saiu da primeira passagem
      }
      if (!run.length) continue;
      const min = Math.min(...run.map((r) => r[1]));
      s.idx = run.find((r) => r[1] <= min + 100)[0]; // primeiro ponto quase tão perto quanto o mais perto
      j0 = s.idx;
      break;
    }
  }
  const al = stops.filter((s) => s.idx != null);
  const clienteDe = (s) => clis.find((c) => distM(s.lat, s.lon, c.lat, c.lon) - c.raio <= 300);
  for (const s of al) { s.cli = clienteDe(s); s.base = ctx.naBase(s.lat, s.lon); s.ancora = !!(s.cli || s.base); }
  // hora estimada de um ponto do rastro: interpolada entre os STOPs alinhados
  const horaDe = (i) => {
    let a = null, b = null;
    for (const s of al) { if (s.idx <= i) a = s; else { b = s; break; } }
    if (a && a.idx === i) return new Date(+a.ini + a.min * 60000);
    if (!a) return b ? b.ini : null;
    const tA = +a.ini + a.min * 60000;
    if (!b) return new Date(tA);
    let dTot = 0, dAte = 0;
    for (let k = a.idx + 1; k <= b.idx; k++) { const d = distM(trilha[k - 1][0], trilha[k - 1][1], trilha[k][0], trilha[k][1]); dTot += d; if (k <= i) dAte += d; }
    return new Date(tA + (dTot ? dAte / dTot : 0) * Math.max(0, +b.ini - tA));
  };
  const ancoras = al.filter((s) => s.ancora);
  // "PENDENTE" no Unitrac não quer dizer que não foi entregue: algumas vans (ex.: TUH/TUM/TUO, ELH) nunca têm a entrega
  // registrada e ficam pendentes o dia todo. Cliente onde o carro já parou conta como visitado.
  const visitado = (c) => al.some((s) => s.min >= 2 && distM(s.lat, s.lon, c.lat, c.lon) - c.raio <= 300);
  const pend = clis.filter((c) => /PENDENTE/i.test(c.situacao || "") && !visitado(c));
  const out = [];
  for (let k = 0; k < ancoras.length; k++) {
    const A = ancoras[k], prox = ancoras[k + 1];
    const iA = A.idx, iB = prox ? prox.idx : trilha.length - 1;
    if (ctx.fimRota && +A.ini >= +ctx.fimRota) {
      // já voltou para a base: rota terminada, não há mais desvio de trajeto. Mas entrar em comunidade continua sendo risco (Yago, LTJ-0D95 em Austin).
      const comunidades = !ctx.comunidades?.length || iB - iA < 1 ? [] : episodiosComunidade(trilha, iA + 1, iB, ctx.comunidades)
        .filter((e) => e.prof >= 250 && !clis.some((c) => dentroCom(c.lat, c.lon, e.com)));
      if (comunidades.length) out.push({ posRota: true, A: [A.lat, A.lon], iA, iB, soltas: [], horaDe, al, comunidades, destino: "depois de terminar a rota" });
      continue;
    }
    if (iB - iA < 3) continue;
    const pA = [A.lat, A.lon];
    // destino: o próximo cliente/base visitado; no trecho em aberto, o destino que o carro mais se aproxima (pendentes ou base)
    let alvos = prox ? [[prox.lat, prox.lon]] : [...pend.map((c) => [c.lat, c.lon]), ctx.basePt];
    if (!prox && A.base) alvos = pend.map((c) => [c.lat, c.lon]); // saiu da base: vai para um cliente
    if (!alvos.length) continue;
    let melhor = null;
    for (const B of alvos) {
      if (distM(pA[0], pA[1], B[0], B[1]) < 800) continue;
      let dmin = distM(pA[0], pA[1], B[0], B[1]), reg = 0, iReg = -1;
      for (let i = iA + 1; i <= iB; i++) {
        const d = distM(trilha[i][0], trilha[i][1], B[0], B[1]);
        if (d < dmin) dmin = d; else if (d - dmin > reg) { reg = d - dmin; iReg = i; }
      }
      if (!melhor || reg < melhor.reg) melhor = { B, reg, iReg };
    }
    if (!melhor) continue;
    // paradas sem explicação dentro do trecho
    const soltas = al.filter((s) => s.idx > iA && s.idx < (prox ? iB : 1e9) && !s.ancora && s !== A
      && (s === al[al.length - 1] ? Math.max(s.min, (ctx.agora - s.ini) / 60000) : s.min) >= LIM.parada
      && !ctx.apoio(s.lat, s.lon) && distM(s.lat, s.lon, ctx.basePt[0], ctx.basePt[1]) > 3000
      && !clis.some((c) => distM(s.lat, s.lon, c.lat, c.lon) < 1000));
    // entrou em comunidade (mapa das facções) bem para dentro: o rastro do Unitrac pode ficar ~250 m deslocado da pista
    // (ex.: Linha Vermelha ao lado do Conjunto Pinheiros), então só conta a partir de 250 m para dentro, sem ser para entregar a um cliente lá dentro
    const comunidades = !ctx.comunidades?.length ? [] : episodiosComunidade(trilha, iA + 1, Math.max(iA + 1, iB - 1), ctx.comunidades)
      .filter((e) => e.prof >= 250 && !clis.some((c) => dentroCom(c.lat, c.lon, e.com)));
    if (melhor.reg < LIM.regressao && !soltas.length && !comunidades.length) continue;
    const paraBase = distM(melhor.B[0], melhor.B[1], ctx.basePt[0], ctx.basePt[1]) < 800;
    const cliB = paraBase ? null : clis.find((c) => distM(melhor.B[0], melhor.B[1], c.lat, c.lon) < 50) || prox?.cli;
    out.push({ chave: chaveTrecho(pA, melhor.B), A: pA, B: melhor.B, iA, iB, fimA: new Date(+A.ini + A.min * 60000), iniB: prox ? prox.ini : null, iReg: melhor.iReg, reg: melhor.reg, soltas, horaDe, al, comunidades,
      destino: paraBase ? "voltando para a base" : cliB ? `indo para o cliente ${cliB.codigo} - ${cliB.nome}` : "indo para o próximo cliente" });
  }
  return out;
}

// rota: { alts: [[[lat,lon],...]], nomes: [[nome por ponto]] } (vinda do OSRM)
export function avaliarTrecho(t, trilha, rota, complexa) {
  if (!rota?.alts?.length) return null;
  const distRota = (p) => {
    let best = 1e9, nome = "";
    rota.alts.forEach((pts, a) => pts.forEach((q, i) => { const d = distM(p[0], p[1], q[0], q[1]); if (d < best) { best = d; nome = rota.nomes?.[a]?.[i] || ""; } }));
    return [best, nome];
  };
  const lim = complexa ? LIM.foraComplexa : LIM.fora;
  const dR = [];
  for (let i = t.iA; i <= t.iB; i++) dR[i] = distRota(trilha[i]);
  // motivo 1: parada longa fora do caminho; motivo 2: sentido contrário ao destino, fora do caminho
  const parada = t.soltas.find((s) => dR[s.idx] && dR[s.idx][0] > 1000);
  let iFora = -1, max = 0, iMax = -1;
  for (let i = t.iA; i <= t.iB; i++) if (dR[i][0] > max) { max = dR[i][0]; iMax = i; }
  if (parada) iFora = parada.idx;
  else if (t.reg >= LIM.regressao && t.iReg >= 0 && dR[t.iReg][0] > lim) {
    // Trecho já fechado (chegou ao próximo cliente/base): só é desvio se demorou bem mais que o caminho pelas ruas.
    // No estudo de 17/12, voltas "estranhas" que levaram até 1,8x o tempo do OSRM eram caminhos normais (Av. Brasil, trânsito).
    // tempo em movimento: tira as paradas do trecho (fila na Linha Vermelha de manhã, engarrafamento na Ponte/Caju à tarde).
    // Parada longa fora do caminho já é tratada à parte (motivo 1).
    const parado = t.al.filter((s) => s.idx > t.iA && s.idx < t.iB).reduce((m, s) => m + s.min, 0);
    const real = t.iniB && t.fimA ? (t.iniB - t.fimA) / 60000 - parado : null;
    const osrm = rota.dur ? rota.dur / 60 : null;
    if (real == null || osrm == null || real > osrm * LIM.fatorTempo + 10) iFora = t.iReg;
  }
  // comunidade: conta se saiu do caminho pelas ruas lá dentro (>500 m) ou parou 10 min ou mais dentro dela, fora do caminho
  const comunidades = [];
  for (const e of t.comunidades || []) {
    let fora = 0; for (let i = e.i0; i <= e.i1; i++) fora = Math.max(fora, dR[i]?.[0] || 0);
    // parada no próprio caminho (ex.: engarrafamento na Linha Vermelha ao lado do Pinheiro) não conta
    const paradas = t.al.filter((s) => s.idx >= e.i0 && s.idx <= e.i1 && s.min >= 10 && (dR[s.idx]?.[0] || 0) > 350);
    const min = paradas.reduce((m, s) => m + s.min, 0);
    // um ponto só do rastro lá dentro costuma ser a pista que passa na beira (ex.: Av. Brasil ao lado do Batan): precisa de 2+ pontos
    const pontos = e.i1 - e.i0 + 1;
    if ((fora > 500 && pontos >= 2) || paradas.length) comunidades.push({ nome: e.com.nome, faccao: e.com.faccao, hora: paradas[0]?.ini || t.horaDe(e.i0), min, i: e.i0, pt: trilha[Math.round((e.i0 + e.i1) / 2)] });
  }
  if (iFora < 0) return comunidades.length ? { comunidades } : null;
  // ponto em que deixou o caminho: último ponto ainda no caminho antes do ponto fora
  let iSaiu = iFora;
  while (iSaiu > t.iA && dR[iSaiu][0] > LIM.volta) iSaiu--;
  const via = dR[iSaiu][1] || dR[Math.min(iSaiu + 1, t.iB)][1] || "";
  // hora: início de uma parada (sinal, retorno, saída da pista) bem no ponto em que deixou o caminho; senão, estimada pelo rastro
  const pS = trilha[iSaiu];
  const st = t.al.find((s) => s.idx > t.iA && s.idx >= iSaiu - 6 && s.idx < iFora && !s.ancora && distM(s.lat, s.lon, pS[0], pS[1]) < 1000);
  return { iSaiu, iFora, parada, max, iMax, via, hora: st ? st.ini : t.horaDe(iSaiu), dFora: dR[iFora][0], comunidades };
}
