// Comunidades do mapa público "[UTILIDADE PÚBLICA] Mapa Das Facções RJ" (Google My Maps), baixado 1x por semana.
// Cada comunidade: nome, facção (camada do mapa), caixa [minLat, minLon, maxLat, maxLon] e contorno simplificado.
export const KML_FACCOES = "https://www.google.com/maps/d/kml?mid=1lnMoFlzrZEwwlsqdNuPDPUtnoIUGBbU&forcekml=1";

const limpa = (t) => (t || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
function faccaoDaCamada(n) {
  const t = n.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (/COMANDO VERMELHO|\bCV\b/.test(t)) return "CV";
  if (/\bTCP\b|TERCEIRO/.test(t)) return "TCP";
  if (/\bADA\b|AMIGOS/.test(t)) return "ADA";
  if (/MILICIA|LIGA DA JUSTICA/.test(t)) return "Milícia";
  if (/NEUTRA/.test(t)) return "Neutra";
  return n.slice(0, 30);
}
export function lerKmlComunidades(kml) {
  const out = [];
  // camadas = <Folder><name>...</name> ... </Folder>
  const pastas = kml.split(/<Folder>/).slice(1);
  for (const pasta of pastas) {
    const camada = limpa((pasta.match(/<name>([\s\S]*?)<\/name>/) || [])[1]);
    const faccao = faccaoDaCamada(camada);
    for (const pm of pasta.split(/<Placemark>/).slice(1)) {
      if (!/<Polygon>/.test(pm)) continue;
      const nome = limpa((pm.match(/<name>([\s\S]*?)<\/name>/) || [])[1]);
      for (const anel of pm.matchAll(/<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)) {
        const pts = []; let ult = null;
        for (const tok of anel[1].trim().split(/\s+/)) {
          const [lo, la] = tok.split(",").map(Number);
          if (!isFinite(la) || !isFinite(lo)) continue;
          if (ult && Math.abs(la - ult[0]) + Math.abs(lo - ult[1]) < 0.0003) continue; // ~30 m
          ult = [+la.toFixed(5), +lo.toFixed(5)]; pts.push(ult);
        }
        if (pts.length < 3) continue;
        const las = pts.map((p) => p[0]), los = pts.map((p) => p[1]);
        out.push({ nome, faccao, caixa: [Math.min(...las), Math.min(...los), Math.max(...las), Math.max(...los)], pts });
      }
    }
  }
  return out;
}

function dentro(lat, lon, pts) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i], [yj, xj] = pts[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
// distância (m) do ponto até a borda do contorno = quão "para dentro" o carro foi
function profundidade(lat, lon, pts) {
  const k = 111320, kx = k * Math.cos((lat * Math.PI) / 180);
  let best = 1e9;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const ax = (pts[j][1] - lon) * kx, ay = (pts[j][0] - lat) * k, bx = (pts[i][1] - lon) * kx, by = (pts[i][0] - lat) * k;
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
export function comunidadeEm(lat, lon, comunidades) {
  for (const c of comunidades || []) {
    const b = c.caixa;
    if (lat < b[0] || lat > b[2] || lon < b[1] || lon > b[3]) continue;
    if (dentro(lat, lon, c.pts)) return c;
  }
  return null;
}
// trechos do rastro (índices iA..iB) dentro de comunidades: [{com, i0, i1, prof}]
export function episodiosComunidade(trilha, iA, iB, comunidades) {
  const eps = []; let ep = null;
  for (let i = iA; i <= iB; i++) {
    const c = comunidadeEm(trilha[i][0], trilha[i][1], comunidades);
    if (c && ep && ep.com === c) { ep.i1 = i; ep.prof = Math.max(ep.prof, profundidade(trilha[i][0], trilha[i][1], c.pts)); continue; }
    if (ep) { eps.push(ep); ep = null; }
    if (c) ep = { com: c, i0: i, i1: i, prof: profundidade(trilha[i][0], trilha[i][1], c.pts) };
  }
  if (ep) eps.push(ep);
  return eps;
}
