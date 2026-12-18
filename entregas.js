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

export const LIM = { paradoRaio: 80, paradoMin: 3, provavelMin: 4, provavelDist: 400, baseDist: 400, longeBase: 1500 };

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
export function lerRealizacao(html) {
  const m = /Data Realiza[^<]*<\/b><\/td>\s*<td>([^<]*)</.exec(html || "");
  return m ? m[1].trim() : "";
}

// períodos parados: pontos seguidos a até 80 m do primeiro, por ≥3 min
export function periodosParados(pts, dia0) {
  const out = [];
  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && dist(pts[i][1], pts[i][2], pts[j + 1][1], pts[j + 1][2]) < LIM.paradoRaio) j++;
    const min = (pts[j][0] - pts[i][0]) / 60;
    if (min >= LIM.paradoMin) {
      const n = j - i + 1;
      let la = 0, lo = 0;
      for (let k = i; k <= j; k++) { la += pts[k][1]; lo += pts[k][2]; }
      out.push({ ini: dia0 + pts[i][0] * 1000, fim: dia0 + pts[j][0] * 1000, min: Math.round(min), lat: la / n, lon: lo / n, ultimo: j === pts.length - 1 });
    }
    i = j + 1;
  }
  return out;
}

const hm = (t) => (t ? new Date(t).toTimeString().slice(0, 5) : "");

// mapa = brutos.mapa; posicoes = { dia, carros: { veicId: { pts } } }; realizacoes = { dia, por: { c15: "dd/mm/aa hh:mm" } }
export function montarEntregas(mapa, posicoes, realizacoes, agora = new Date()) {
  const dia0 = +new Date(agora.toDateString());
  const res = { carros: [], total: 0, feitas: 0, provaveis: 0, faltam: 0, em: agora.getTime() };
  if (!mapa?.clientes?.length) return res;
  const polis = mapa.poligonos || [];
  const g = polis.find((p) => /GARAGEM/i.test(p.grupo || ""));
  const basePt = g ? g.pontos.reduce((s, [y, x]) => [s[0] + y / g.pontos.length, s[1] + x / g.pontos.length], [0, 0]) : [-22.8131, -43.3276];
  const porVeic = {};
  for (const c of mapa.clientes) (porVeic[c.veicId] = porVeic[c.veicId] || []).push(c);
  const doDia = posicoes?.dia === dia0;
  const reais = realizacoes?.dia === dia0 ? realizacoes.por || {} : {};
  for (const [veicId, clis] of Object.entries(porVeic)) {
    const pts = doDia ? posicoes.carros?.[veicId]?.pts || [] : [];
    const segs = periodosParados(pts, dia0);
    // saída da base / término (volta à base depois de sair para a rota)
    // término = primeira PARADA (≥3 min) na base depois de ter ido a mais de 1,5 km (só passar pela Av. Brasil não conta)
    let saida = null, retorno = null, tLonge = null;
    for (const p of pts) { // só conta saída depois de o carro ter estado na base (carro que dormiu fora chega antes)
      const d = dist(p[1], p[2], basePt[0], basePt[1]), t = dia0 + p[0] * 1000;
      if (d < LIM.baseDist) saida = t; else if (saida && d > LIM.longeBase) { tLonge = t; break; }
    }
    if (!tLonge) saida = null;
    else retorno = segs.find((s) => s.ini > tLonge && dist(s.lat, s.lon, basePt[0], basePt[1]) < LIM.baseDist)?.ini || null;
    const itens = clis.map((c) => {
      const real = dataGps(reais[c.c15]);
      const ds = segs.map((s) => ({ s, d: Math.round(dist(c.lat, c.lon, s.lat, s.lon)) }));
      let st, seg = null, d = null, cheg = null;
      if (real) {
        const t = +real;
        const cand = ds.filter(({ s }) => t >= s.ini - 5 * 60000 && t <= s.fim + 10 * 60000 && dist(c.lat, c.lon, s.lat, s.lon) < 1000).sort((a, b) => a.d - b.d)[0];
        st = "feita"; if (cand) { seg = cand.s; d = cand.d; }
        cheg = seg ? Math.min(seg.ini, t) : t;
      } else {
        const cand = ds.filter(({ s, d }) => d <= LIM.provavelDist && s.min >= LIM.provavelMin).sort((a, b) => a.d - b.d || a.s.ini - b.s.ini)[0];
        if (cand) { st = "provavel"; seg = cand.s; d = cand.d; cheg = seg.ini; }
        else if (/PASSAGEM/i.test(c.situacao)) {
          st = "passou";
          let best = null;
          for (const p of pts) { const dd = dist(c.lat, c.lon, p[1], p[2]); if (!best || dd < best.dd) best = { dd, t: dia0 + p[0] * 1000 }; }
          if (best && best.dd < 500) { cheg = best.t; d = Math.round(best.dd); }
        } else st = retorno ? "naofeita" : "pendente";
      }
      return { nome: c.nome, codigo: c.codigo, situacao: c.situacao, st, chegada: cheg, saida: seg && !seg.ultimo ? seg.fim : null,
        noLocal: !!(seg && seg.ultimo), min: seg ? Math.round(((seg.ultimo ? agora.getTime() : seg.fim) - cheg) / 60000) : null, dist: d, real: real ? +real : null };
    });
    itens.sort((a, b) => (a.chegada ?? 9e15) - (b.chegada ?? 9e15) || a.nome.localeCompare(b.nome));
    const n = (k) => itens.filter((x) => x.st === k).length;
    const feitas = n("feita"), prov = n("provavel"), faltam = n("pendente") + n("naofeita") + n("passou");
    const comHora = itens.filter((x) => x.chegada && (x.st === "feita" || x.st === "provavel"));
    const v = (mapa.veiculos || []).find((x) => x.id === veicId);
    const durs = comHora.filter((x) => x.min != null && !x.noLocal).map((x) => x.min);
    res.carros.push({ veicId, placa: clis[0].veiculo || v?.placa || veicId, itens, total: clis.length, feitas, provaveis: prov, faltam,
      saida, retorno, primeira: comHora[0]?.chegada || null, ultima: comHora.length ? comHora[comHora.length - 1].chegada : null,
      mediaMin: durs.length ? Math.round(durs.reduce((s, x) => s + x, 0) / durs.length) : null,
      semHistorico: !pts.length, ultPos: pts.length ? dia0 + pts[pts.length - 1][0] * 1000 : null });
    res.total += clis.length; res.feitas += feitas; res.provaveis += prov; res.faltam += faltam;
  }
  res.carros.sort((a, b) => a.placa.localeCompare(b.placa));
  return res;
}
export { hm };
