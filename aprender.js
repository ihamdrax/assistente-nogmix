// Aprende com o "motivo" que você escreve ao remover uma parada ou um desvio.
// O texto é interpretado aqui mesmo (nada sai do computador) e o lugar fica guardado: se outro carro, em outro
// dia, parar a até 250 m dali, a extensão já sabe o que é aquele lugar.
const sem = (t) => (t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// tipos de lugar. "libera" = parada ali é normal e sai sozinha da lista (fica em "mostrar removidas")
export const TIPOS = [
  { tipo: "oficina", nome: "Oficina / manutenção", libera: true, re: /oficina|mecanic|conserto|consert|manutenc|eletric|funilar|retific|pneu|borrachar|guincho|reboque|quebr|defeito|\bpane\b|vistoria|revisao|freio|\bmotor\b/ },
  { tipo: "posto", nome: "Posto de combustível", libera: true, re: /posto|abastec|combustiv|gasolina|diesel|\bgnv\b|calibr/ },
  { tipo: "lava", nome: "Lava-jato", libera: true, re: /lava ?jato|lavage|lavar/ },
  { tipo: "fornecedor", nome: "Fornecedor / carregamento", libera: true, re: /fornecedor|carregam|carregar|coleta|retirad|frigorif|deposito|armazem|cd\b/ },
  { tipo: "cliente", nome: "Cliente / entrega", libera: true, re: /client|entreg|descarg|pedido|nota fiscal|\bnf\b|autoriz|canhoto|cobranc|devoluc|troca/ },
  { tipo: "base", nome: "Base / garagem", libera: true, re: /\bbase\b|garagem|empresa|patio|estacionam|nogmix/ },
  { tipo: "refeicao", nome: "Refeição / descanso", libera: false, re: /almoc|refeic|lanche|cafe|janta|restaurante|comer|descans|banheiro/ },
  { tipo: "casa", nome: "Casa do motorista / particular", libera: false, re: /casa|residenc|particular|pessoal|familia|mora/ },
];
// motivos de momento (não são do lugar): não guarda o lugar
const MOMENTO = /transito|engarraf|acident|interdi|blitz|policia|operacao|tiroteio|chuva|alaga|manifesta|protesto|fiscaliz|sinal|gps|rastreador|teste/;

const CIENTE = /^\s*(rt|ok|ciente|visto|normal|liberado|certo)\s*\.?\s*$/; // só "ciente": nada a aprender do lugar
export function interpretarMotivo(texto) {
  const t = sem(texto);
  if (!t.trim()) return null;
  if (CIENTE.test(t)) return { tipo: "ciente", nome: "Ciente", libera: false, lugar: false };
  const achado = TIPOS.find((x) => x.re.test(t));
  if (achado) return { tipo: achado.tipo, nome: achado.nome, libera: achado.libera, lugar: true };
  if (MOMENTO.test(t)) return { tipo: "momento", nome: "Situação do momento", libera: false, lugar: false };
  return { tipo: "outro", nome: "Lugar já visto", libera: false, lugar: true };
}

const dist = (a1, o1, a2, o2) => { const r = Math.PI / 180; return Math.hypot((o2 - o1) * r * Math.cos(((a1 + a2) / 2) * r), (a2 - a1) * r) * 6371000; };
export const RAIO_APRENDIDO = 250;
export function lugarAprendido(lat, lon, aprendidos) {
  let best = null, bd = RAIO_APRENDIDO;
  for (const a of aprendidos || []) { const d = dist(lat, lon, a.lat, a.lon); if (d < bd) { bd = d; best = a; } }
  return best;
}
// novo lugar aprendido (ou atualiza um que já existe no mesmo ponto)
export function aprender(aprendidos, item, motivo, agora = new Date()) {
  const inter = interpretarMotivo(motivo);
  if (!inter?.lugar || item?.lat == null) return aprendidos;
  const lista = (aprendidos || []).filter((a) => dist(a.lat, a.lon, item.lat, item.lon) > 60);
  lista.push({ lat: +item.lat, lon: +item.lon, motivo: motivo.trim(), tipo: inter.tipo, nome: inter.nome, libera: inter.libera,
    veiculo: item.veiculo || "", quando: agora.toLocaleDateString("pt-BR") });
  return lista;
}
