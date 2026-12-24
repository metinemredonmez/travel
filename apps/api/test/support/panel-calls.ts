// Panelin (apps/admin/lib/api.ts) gerçekten çağırdığı uçlar: yöntem ve tam yol, sözdizimi ağacından okunur (API-01).
// Yalnız ekranların kullandığı sarmalayıcı sayılır; ortak yol öneki ya da aynı yolun başka yöntemi yetmez (Codex D7-04).
import ts from 'typescript';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const SENDERS = new Set(['call', 'send']);

export interface PanelCall {
  /** `PATCH /admin/v1/places/{}` biçimi: yol parametresinin adı yok sayılır, sorgu atılır. */
  operation: string;
  /** Çağrıyı saran `api` alanı ya da işlev. */
  owner: string;
}

/** Sözleşmedeki operasyonu aynı biçime getirir. */
export const anonymous = (operation: string): string => operation.replace(/\{[^}]*\}/g, '{}');

function literalPath(node: ts.Expression): string | null {
  let text: string;
  if (ts.isStringLiteralLike(node)) text = node.text;
  else if (ts.isTemplateExpression(node)) text = node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join('');
  else return null;
  return text.split('?')[0] ?? text;
}

function ownerOf(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ts.isVariableDeclaration(p.parent.parent)) return p.name.text;
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
  }
  return '';
}

/**
 * `elsewhere`: yolu değişmez yazılmayan ya da `call` ile gitmeyen kullanımlar, saran adıyla birlikte
 * (`<img src>` adresi, sunucunun verdiği yükleme adresi). Yolu okunamayan ve burada yazılmayan çağrı hatadır.
 */
export function panelCalls(apiSource: string, elsewhere: Readonly<Record<string, string>> = {}): PanelCall[] {
  const file = ts.createSourceFile('api.ts', apiSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const calls: PanelCall[] = [];
  const aliases = new Map<string, string>();
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      names.add(node.name.text);
      if (ts.isIdentifier(node.initializer)) aliases.set(node.initializer.text, node.name.text);
    }
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) names.add(node.name.text);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && SENDERS.has(node.expression.text)) {
      const [method, path] = node.arguments;
      if (method !== undefined && path !== undefined && ts.isStringLiteralLike(method) && METHODS.has(method.text)) {
        const owner = ownerOf(node);
        const literal = literalPath(path);
        if (literal !== null) calls.push({ operation: `${method.text} ${literal}`, owner });
        else if (elsewhere[owner] === undefined) throw new Error(`Panelin çağırdığı yol okunamadı: ${owner} (${method.text})`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  for (const [owner, operation] of Object.entries(elsewhere)) {
    if (names.has(owner)) calls.push({ operation: anonymous(operation), owner });
  }
  return calls.map((c) => ({ ...c, owner: aliases.get(c.owner) ?? c.owner }));
}

/** Ekranların kullandığı operasyonlar. `internal`: api.ts'in kendi içinde kullandığı işlevler (ör. CSRF token'ı). */
export function usedOperations(calls: readonly PanelCall[], screens: string, internal: readonly string[] = []): Set<string> {
  const used = (owner: string): boolean => internal.includes(owner) || new RegExp(`\\bapi\\.${owner}\\b`).test(screens) || new RegExp(`\\b${owner}\\(`).test(screens);
  return new Set(calls.filter((c) => c.owner !== '' && used(c.owner)).map((c) => c.operation));
}
