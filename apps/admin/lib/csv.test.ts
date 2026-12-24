// CSV dışa aktarma: tırnak kaçışı ve formül enjeksiyonu (hücre `=`, `+`, `-`, `@` ile başlarsa metin olarak yazılır).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvCell, toCsv } from './csv.ts';

test('CSV hücresi tırnaklanır, iç tırnak ikilenir, boş değer boş hücre', () => {
  assert.equal(csvCell('Deniz "test"'), '"Deniz ""test"""');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(3), '"3"');
});

test('formül gibi başlayan hücre metne çevrilir (CSV injection)', () => {
  for (const v of ['=HYPERLINK("x")', '+1', '-2', '@SUM(A1)', '\tx']) assert.ok(csvCell(v).startsWith(`"'`), v);
  assert.equal(csvCell('admin.role.granted'), '"admin.role.granted"');
});

test('hücrenin içindeki ayırıcıdan sonraki formül de metindir: dosya `,`, `;` ya da sekmeyle bölünse de formül hücresi çıkmaz (INP-03)', () => {
  // Elektronik tablonun yaptığı gibi böler: tırnak yalnız hücrenin başındaysa hücreyi sarar.
  const cells = (line: string, separator: string): string[] => {
    const out: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const c = line[i] as string;
      if (quoted && c === '"' && line[i + 1] === '"') { cell += '"'; i += 1; }
      else if (quoted && c === '"') quoted = false;
      else if (!quoted && c === '"' && cell === '') quoted = true;
      else if (!quoted && (c === separator || c === '\n' || c === '\r')) { out.push(cell); cell = ''; }
      else cell += c;
    }
    return [...out, cell];
  };
  for (const note of ['x;=1+1;y', 'a;"=1+1"', 'a, =1+1', 'a;  @SUM(A1)', 'a\t+1', 'a\n-1', `a;'"=1+1`]) {
    const line = toCsv(['Tesis', 'Not'], [['Kamp', note]]);
    for (const separator of [',', ';', '\t']) {
      for (const cell of cells(line, separator)) assert.doesNotMatch(cell.replace(/^["\s]+/, ''), /^[=+\-@]/, `${JSON.stringify(note)} ayırıcı ${JSON.stringify(separator)}`);
    }
  }
  // Olağan metin değişmez.
  assert.equal(csvCell('Normal - metin; devam, 2 + 2'), '"Normal - metin; devam, 2 + 2"');
});

test('satırlar CRLF ile ayrılır, başlık ilk satır', () => {
  assert.equal(toCsv(['a', 'b'], [['1', '2']]), '"a","b"\r\n"1","2"');
});
