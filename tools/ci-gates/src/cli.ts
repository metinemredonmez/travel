// CI kapıları: `node src/cli.ts <kapı> [seçenekler]`. Hata düzeyinde bulgu varsa çıkış kodu 1.
//   secrets     [--range base..head] [--exclude glob]...
//   sast
//   migrations  [--base <commit>]
//   licenses
//   deps        (ağ: OSV ve CISA KEV)
//   sbom        [--out dosya]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { activeExceptions, type Exception, type Finding, git, print, ROOT } from './common.ts';
import * as deps from './deps.ts';
import * as licenses from './licenses.ts';
import { allPackages } from './lockfiles.ts';
import * as migrations from './migrations.ts';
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

/** Taban commit: boş, sıfırlardan oluşan ya da depoda olmayan değer yok sayılır (ilk itme, zorla itme). */
function usableBase(value: string | undefined): string | undefined {
  if (!value || /^0+$/.test(value)) return undefined;
  try {
    git(['cat-file', '-e', `${value}^{commit}`]);
    return value;
  } catch {
    return undefined;
  }
}

async function main(): Promise<number> {
  const [gate, ...args] = process.argv.slice(2);
  let findings: Finding[];
  switch (gate) {
    case 'secrets': {
      const ex = exceptions('secret-allowlist.json');
      const range = option(args, '--range')[0];
      const base = range?.split('..')[0];
      findings = [
        ...ex.problems,
        ...secrets.scanRepository({
          ...(range && usableBase(base) ? { range } : {}),
          exclude: option(args, '--exclude'),
          allow: ex.active,
        }),
      ];
      break;
    }
    case 'sast':
      findings = sast.scanRepository();
      break;
    case 'migrations':
      findings = migrations.checkAll(usableBase(option(args, '--base')[0]));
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
    default:
      console.error('kullanım: node src/cli.ts <secrets|sast|migrations|licenses|deps|sbom>');
      return 2;
  }
  print(findings);
  const errors = findings.filter((f) => f.level === 'error').length;
  const warns = findings.length - errors;
  console.log(`${gate}: ${errors} hata, ${warns} uyarı`);
  return errors > 0 ? 1 : 0;
}

process.exitCode = await main();
