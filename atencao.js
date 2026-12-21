// Pontos de atenção (Yago 21/12): círculos marcados no mapa onde há suspeita de desvio de carga
// (entregador tira mercadoria das caixas e vende num estabelecimento). Toda parada de 3+ minutos dentro
// do círculo vira um registro; vocês informam o nome dos entregadores de cada uma.
import { dist, limparPts, juntarFontes, periodosParados } from "./entregas.js";
import { placaBase } from "./analise.js";

export const ATENCAO_MIN = 3; // minutos parado dentro do círculo

// Yago 21/12: parada curta na Av. Brasil / Linha Vermelha (Manguinhos etc.) é engarrafamento, não conta.
// Usa as cercas de rodovia do Unitrac (grupo "DUTRA - BRASIL - VERMELHA - VIAGENS").
function dentroPoli(lat, lon, pts) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
// distância (m) do ponto até a borda do polígono
function distBorda(lat, lon, pts) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let m = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = (pts[j][1] - lon) * kx, ay = (pts[j][0] - lat) * ky, bx = (pts[i][1] - lon) * kx, by = (pts[i][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return m;
}
// dentro da cerca ou até 120 m dela (o ponto do GPS às vezes sai uns 150 m da pista)
export const naRodovia = (lat, lon, poligonos) => (poligonos || []).some((p) => /DUTRA/i.test(p.grupo || "") && p.pontos?.length > 2 && (dentroPoli(lat, lon, p.pontos) || distBorda(lat, lon, p.pontos) < 120));
// nome da via mais próxima (OSRM): vias expressas = engarrafamento
export const VIA_EXPRESSA = /avenida brasil|linha vermelha|linha amarela|rodovia|via dutra|br-?\d|ponte|elevado|transol[ií]mpica|transbrasil|arco metropolitano|avenida presidente jo[aã]o goulart/i;

// pontos = { id: { nome, lat, lon, raio } } ; posicoes = { dia, carros: { veicId: { pts } }, fontes: { prim: [secs] } }
// devolve { "<dia0>|<ponto>|<placa>|<ini>": { ponto, placa, ini, fim, min, ultimo, dist, dia } }
export function detectarAtencao(posicoes, veiculos, pontos, agora = new Date(), poligonos = []) {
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
      if (s.min < ATENCAO_MIN || (s.min < 30 && naRodovia(s.lat, s.lon, poligonos))) continue; // 30+ min parado na via expressa continua aparecendo
      for (const [pid, p] of lista) {
        const d = dist(s.lat, s.lon, p.lat, p.lon);
        if (d > p.raio) continue;
        out[`${dia0}|${pid}|${placa}|${s.ini}`] = { ponto: pid, placa, ini: s.ini, fim: s.fim, min: s.min, ultimo: !!s.ultimo, dist: Math.round(d), dia: dia0, lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5) };
      }
    }
  }
  return out;
}

// junta o que foi detectado agora com o histórico (guarda 120 dias). Os de hoje são recalculados inteiros
// (o que saiu da regra, ex.: engarrafamento, some), menos os que já têm nome dos entregadores.
export function juntarEventos(antigos, novos, agora = new Date(), nomes = {}) {
  const hoje = +new Date(agora.toDateString()), lim = hoje - 120 * 864e5, r = {};
  for (const [k, e] of Object.entries(antigos || {})) if (e.dia >= lim && (e.dia !== hoje || nomes[k])) r[k] = e;
  return Object.assign(r, novos);
}
