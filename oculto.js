// Documento oculto da extensão: baixa o HTML de cada perfil do X (já vem com as últimas postagens) e extrai os textos.
chrome.runtime.onMessage.addListener((m, _s, responder) => {
  if (m?.tipo !== "lerX") return;
  lerX(m.contas).then(responder, () => responder(null));
  return true;
});

async function lerX(contas) {
  const out = [], erros = [];
  for (const conta of contas) {
    try {
      const t = await (await fetch("https://x.com/" + conta, { credentials: "include" })).text();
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
    } catch (e) { erros.push(conta); }
    await new Promise((r) => setTimeout(r, 800));
  }
  return { posts: out, erros };
}

// Fotos e vídeos: o HTML do perfil traz os dados das postagens (JSON) com a mídia de cada uma.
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
