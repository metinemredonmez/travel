// CI kapıları: `node src/cli.ts <kapı> [seçenekler]`. Hata düzeyinde bulgu varsa çıkış kodu 1.
//   secrets     [--range base..head] [--exclude glob]...
//   sast
//   migrations  [--base <commit>]
//   licenses
//   deps        (ağ: OSV ve CISA KEV)
//   sbom        [--out dosya]
//   evidence    --junit dosya [--junit dosya]... [--out dosya]   (eşlenen kontrol testleri bu koşuda geçti mi)
//   codeql      --sarif dosya-ya-da-dizin [--sarif ...] [--expect-language dil ...]   (CodeQL sonucu; yüksek ve kritik
//               bulgu kapıyı durdurur; tarama kaydı ve beklenen dil doğrulanır)
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeExceptions, type BaseChoice, chooseBase, commitExists, type Exception, type Finding, git, inCi, print, ROOT } from './common.ts';
import * as deps from './deps.ts';
import * as evidence from './evidence.ts';
import * as licenses from './licenses.ts';
import { allPackages } from './lockfiles.ts';
import * as migrations from './migrations.ts';
import * as sarif from './sarif.ts';
import * as sast from './sast.ts';
import { cyclonedx } from './sbom.ts';
import * as secrets from './secrets.ts';

function option(args: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) if (args[i] === name && args[i + 1] !== undefined) out.push(args[++i] as string);
  return out;
}

function exceptions(file: string): { active: Set<string>; problems: Finding[] } {
  const list = JSON.parse(readFileSync(join(ROOT, 'tools/ci-gates', file), 'utf8')) as Exception[];
  return activeExceptions(list);
}

/** Taban seçimi (D2-06): CI'da kullanılamayan taban tam geçmiş taramasına döner; seçim loga yazılır. */
function base(value: string | undefined): BaseChoice {
  const choice = chooseBase(value, { ci: inCi(), exists: commitExists });
  if (choice.mode !== 'range') console.log(`taban: ${choice.reason}; ${choice.mode === 'full' ? 'tam geçmiş taranıyor' : 'aralık denetimi atlandı (yerel)'}`);
  return choice;
}

async function main(): Promise<number> {
  const [gate, ...args] = process.argv.slice(2);
  let findings: Finding[];
  switch (gate) {
    case 'secrets': {
      const ex = exceptions('secret-allowlist.json');
      const range = option(args, '--range')[0];
      const choice = range === undefined ? undefined : base(range.split('..')[0]);
      findings = [
        ...ex.problems,
        ...secrets.scanRepository({
          ...(choice?.mode === 'range' ? { range: `${choice.base}..HEAD` } : choice?.mode === 'full' ? { range: 'HEAD' } : {}),
          exclude: option(args, '--exclude'),
          allow: ex.active,
        }),
      ];
      break;
    }
    case 'sast':
      findings = sast.scanRepository(JSON.parse(readFileSync(join(ROOT, 'tools/ci-gates/sast-exceptions.json'), 'utf8')) as sast.SastException[]);
      break;
    case 'migrations':
      findings = migrations.checkAll(base(option(args, '--base')[0]));
      break;
    case 'licenses': {
      const ex = exceptions('license-exceptions.json');
      findings = [...ex.problems, ...licenses.check([...licenses.npmLicenses(), ...licenses.pythonLicenses()], ex.active)];
      break;
    }
    case 'deps': {
      const ex = exceptions('vuln-exceptions.json');
      const pkgs = allPackages();
      console.log(`${pkgs.length} paket sorgulanıyor (npm + PyPI)`);
      findings = [...ex.problems, ...(await deps.audit(pkgs, ex.active))];
      break;
    }
    case 'sbom': {
      const out = option(args, '--out')[0] ?? 'sbom.cdx.json';
      const commit = git(['rev-parse', 'HEAD']).trim();
      const bom = cyclonedx(allPackages(), [...licenses.npmLicenses(), ...licenses.pythonLicenses()], commit);
      writeFileSync(out, `${JSON.stringify(bom, null, 2)}\n`);
      console.log(`SBOM yazıldı: ${out} (${(bom as { components: unknown[] }).components.length} bileşen)`);
      findings = [];
      break;
    }
    case 'evidence': {
      const files = option(args, '--junit');
      if (files.length === 0) {
        console.error('kullanım: evidence --junit <dosya> [--out kanit.json]');
        return 2;
      }
      let cases: evidence.TestCase[];
      try {
        cases = files.flatMap((f) => evidence.parseJunit(readFileSync(f, 'utf8'), ROOT));
      } catch (err) {
        // Kesik ya da tutarsız girdi: kanıt dosyası yazılmaz, kapı düşer (D3-04).
        if (!(err instanceof evidence.JunitFormatError)) throw err;
        console.error(err.message);
        return 1;
      }
      const map = JSON.parse(readFileSync(join(ROOT, 'tools/ci-gates/evidence-map.json'), 'utf8')) as evidence.EvidenceMapEntry[];
      const r = evidence.build(map, cases, { commit: git(['rev-parse', 'HEAD']).trim(), env: process.env, now: new Date(), junit: files.map((f) => f.split('/').pop() ?? f) });
      const out = option(args, '--out')[0] ?? 'evidence.json';
      writeFileSync(out, `${JSON.stringify(r.evidence, null, 2)}\n`);
      for (const c of r.evidence.controls) console.log(`${c.id}: ${c.status} (${c.tests.filter((t) => t.result === 'pass').length}/${c.tests.length} test)`);
      findings = r.findings;
      break;
    }
    case 'codeql': {
      const paths = option(args, '--sarif');
      if (paths.length === 0) {
        console.error('kullanım: codeql --sarif <dosya-ya-da-dizin>');
        return 2;
      }
      const files = paths.flatMap((p) =>
        statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith('.sarif')).map((f) => join(p, f)) : [p],
      );
      const list = JSON.parse(readFileSync(join(ROOT, 'tools/ci-gates/codeql-exceptions.json'), 'utf8')) as sarif.CodeqlException[];
      const ex = sarif.codeqlExceptions(list);
      const expectLanguages = option(args, '--expect-language');
      try {
        findings = [
          ...ex.problems,
          ...sarif.check(
            files.map((f) => JSON.parse(readFileSync(f, 'utf8')) as sarif.SarifLog),
            ex.active,
            { ...(expectLanguages.length > 0 ? { expectLanguages } : {}), report: (line) => console.log(line) },
          ),
        ];
      } catch (err) {
        // Tarama çıktısı yok ya da bozuk: kapı düşer, "bulgu yok" sayılmaz.
        if (!(err instanceof sarif.SarifFormatError || err instanceof SyntaxError)) throw err;
        console.error(`codeql: ${err.message}`);
        return 1;
      }
      console.log(`codeql: ${files.length} SARIF dosyası okundu`);
      break;
    }
    default:
      console.error('kullanım: node src/cli.ts <secrets|sast|migrations|licenses|deps|sbom|evidence|codeql>');
      return 2;
  }
  print(findings);
  const errors = findings.filter((f) => f.level === 'error').length;
  const warns = findings.length - errors;
  console.log(`${gate}: ${errors} hata, ${warns} uyarı`);
  return errors > 0 ? 1 : 0;
}

process.exitCode = await main();
