// Lápides e ordem das listas, para a mescla da sincronização.
//
// Cada registro (internação, paciente, ajustes…) tem listas de itens com id (pendências, evoluções,
// procedimentos…). Quando um item sai da lista neste aparelho, o id dele fica guardado em `_tomb`
// (com a data); quando a ordem de uma lista muda (arrastar), a data fica em `_ord`. Na mescla com a
// versão de outro aparelho, nenhum item com lápide volta, e a ordem vem de quem a mudou por último.
// A interface nunca lê esses campos: os itens excluídos continuam fora das listas.

type J = unknown;
type Obj = Record<string, J>;
export type Tomb = Record<string, string>;
const isObj = (x: J): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const isIdList = (x: J): x is { id: string }[] => Array.isArray(x) && x.length > 0 && x.every((i) => isObj(i) && typeof i.id === 'string');
const META = new Set(['_tomb', '_ord']);

/** Lápides mais antigas que isto são descartadas (os aparelhos já sincronizaram há muito tempo). */
export const TOMB_TTL_DAYS = 120;

/** Listas com id de um registro: caminho → ids em ordem. O caminho usa nomes de campo e ids (não posições). */
export function listIndex(v: J, path = '', out = new Map<string, string[]>()): Map<string, string[]> {
  if (Array.isArray(v)) {
    if (isIdList(v)) {
      out.set(path, v.map((i) => i.id));
      for (const i of v) listIndex(i, `${path}/${i.id}`, out);
    }
    return out;
  }
  if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!META.has(k)) listIndex(x, path ? `${path}.${k}` : k, out);
  return out;
}

const relOrder = (ids: string[], keep: Set<string>) => ids.filter((i) => keep.has(i));

/**
 * Depois de uma alteração local: registra em `value._tomb` os itens que saíram e em `value._ord`
 * as listas reordenadas, comparando com o índice anterior. Devolve o índice novo.
 */
export function track(prev: Map<string, string[]> | undefined, value: J, now = new Date().toISOString()): Map<string, string[]> {
  const next = listIndex(value);
  if (!isObj(value)) return next;
  const tomb: Tomb = { ...((value._tomb as Tomb | undefined) ?? {}) };
  const ord: Tomb = { ...((value._ord as Tomb | undefined) ?? {}) };
  const present = new Set<string>();
  for (const ids of next.values()) for (const i of ids) present.add(i);
  if (prev) {
    for (const [path, ids] of prev) {
      for (const i of ids) if (!present.has(i)) tomb[i] = tomb[i] ?? now;
      const cur = next.get(path);
      if (cur) {
        const both = new Set(ids.filter((i) => cur.includes(i)));
        if (relOrder(ids, both).join('|') !== relOrder(cur, both).join('|')) ord[path] = now;
      }
    }
  }
  for (const i of present) delete tomb[i]; // item recolocado (desfazer)
  const limit = new Date(Date.parse(now) - TOMB_TTL_DAYS * 86_400_000).toISOString();
  for (const [k, at] of Object.entries(tomb)) if (at < limit) delete tomb[k];
  for (const [k, at] of Object.entries(ord)) if (at < limit || !next.has(k)) delete ord[k];
  if (Object.keys(tomb).length) value._tomb = tomb; else delete value._tomb;
  if (Object.keys(ord).length) value._ord = ord; else delete value._ord;
  return next;
}

function unionTimes(a: Tomb | undefined, b: Tomb | undefined): Tomb {
  const out: Tomb = { ...(a ?? {}) };
  for (const [k, v] of Object.entries(b ?? {})) if (!out[k] || out[k] < v) out[k] = v;
  return out;
}

function mergeAt(a: J, b: J, aNewer: boolean, path: string, tomb: Tomb, ordA: Tomb, ordB: Tomb): J {
  const listy = (x: J) => isIdList(x) || (Array.isArray(x) && !x.length);
  if (listy(a) && listy(b) && (isIdList(a) || isIdList(b))) {
    const A = (a as { id: string }[]).filter((i) => !tomb[i.id]);
    const B = (b as { id: string }[]).filter((i) => !tomb[i.id]);
    // a ordem vem de quem reordenou por último; sem reordenação, da versão mais recente
    const oa = ordA[path] ?? '';
    const ob = ordB[path] ?? '';
    const aOrder = oa || ob ? oa >= ob : aNewer;
    const [first, second] = aOrder ? [A, B] : [B, A];
    const firstIsA = aOrder;
    const other = new Map(second.map((i) => [i.id, i]));
    const out: J[] = first.map((i) => {
      if (!other.has(i.id)) return i;
      const [x, y] = firstIsA ? [i, other.get(i.id)] : [other.get(i.id), i];
      return mergeAt(x, y, aNewer, `${path}/${i.id}`, tomb, ordA, ordB);
    });
    const seen = new Set(first.map((i) => i.id));
    for (const i of second) if (!seen.has(i.id)) out.push(i);
    return out;
  }
  if (isObj(a) && isObj(b)) {
    const out: Obj = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (META.has(k)) continue;
      const p = path ? `${path}.${k}` : k;
      if (!(k in a)) out[k] = b[k];
      else if (!(k in b)) out[k] = a[k];
      else out[k] = mergeAt(a[k], b[k], aNewer, p, tomb, ordA, ordB);
    }
    return out;
  }
  return aNewer ? a : b;
}

/**
 * Junta duas versões do mesmo registro (os dois aparelhos o alteraram): listas com id são unidas,
 * menos os itens com lápide em qualquer lado; nos demais campos vale a versão mais recente.
 */
export function mergeRecord(a: J, b: J, aNewer: boolean): J {
  if (!isObj(a) || !isObj(b)) return mergeAt(a, b, aNewer, '', {}, {}, {});
  const tomb = unionTimes(a._tomb as Tomb | undefined, b._tomb as Tomb | undefined);
  const ordA = (a._ord as Tomb | undefined) ?? {};
  const ordB = (b._ord as Tomb | undefined) ?? {};
  const out = mergeAt(a, b, aNewer, '', tomb, ordA, ordB) as Obj;
  if (Object.keys(tomb).length) out._tomb = tomb;
  const ord = unionTimes(ordA, ordB);
  if (Object.keys(ord).length) out._ord = ord;
  return out;
}
