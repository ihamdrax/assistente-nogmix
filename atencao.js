// Pontos de atenção (Yago 21/12): círculos marcados no mapa onde há suspeita de desvio de carga
// (entregador tira mercadoria das caixas e vende num estabelecimento). Toda parada de 3+ minutos dentro
// do círculo vira um registro; vocês informam o nome dos entregadores de cada uma.
import { dist, limparPts, juntarFontes, periodosParados } from "./entregas.js";
import { placaBase } from "./analise.js";

export const ATENCAO_MIN = 3; // minutos parado dentro do círculo

// pontos = { id: { nome, lat, lon, raio } } ; posicoes = { dia, carros: { veicId: { pts } }, fontes: { prim: [secs] } }
// devolve { "<dia0>|<ponto>|<placa>|<ini>": { ponto, placa, ini, fim, min, ultimo, dist, dia } }
export function detectarAtencao(posicoes, veiculos, pontos, agora = new Date()) {
  const dia0 = +new Date(agora.toDateString()), out = {};
  const lista = Object.entries(pontos || {}).filter(([, p]) => p && isFinite(p.lat) && isFinite(p.lon) && p.raio > 0);
  if (!lista.length || posicoes?.dia !== dia0) return out;
  const prims = Object.keys(posicoes.fontes || {}).length ? Object.keys(posicoes.fontes) : Object.keys(posicoes.carros || {});
  for (const id of prims) {
    const prim = posicoes.carros?.[id]?.pts || [];
    const secs = (posicoes.fontes?.[id] || []).map((s) => posicoes.carros?.[s]?.pts || []).filter((x) => x.length);
    const pts = limparPts(juntarFontes(prim, secs).pts);
    if (!pts.length) continue;
    const v = (veiculos || []).find((x) => x.id === id);
    const placa = v ? placaBase(v.ident || v.placa, v.placa) : id;
    for (const s of periodosParados(pts, dia0)) {
      if (s.min < ATENCAO_MIN) continue;
      for (const [pid, p] of lista) {
        const d = dist(s.lat, s.lon, p.lat, p.lon);
        if (d > p.raio) continue;
        out[`${dia0}|${pid}|${placa}|${s.ini}`] = { ponto: pid, placa, ini: s.ini, fim: s.fim, min: s.min, ultimo: !!s.ultimo, dist: Math.round(d), dia: dia0 };
      }
    }
  }
  return out;
}

// junta o que foi detectado agora com o histórico (guarda 120 dias)
export function juntarEventos(antigos, novos, agora = new Date()) {
  const lim = +new Date(agora.toDateString()) - 120 * 864e5, r = {};
  for (const [k, e] of Object.entries(antigos || {})) if (e.dia >= lim) r[k] = e;
  return Object.assign(r, novos);
}
