// İşletme başvurusu gerçek tarayıcıda (G-107): tanıtım → giriş → başvuru → belge → gönderme → sonucu bekleme. Bayrak bu
// koşuda açıktır (run.ts). Karar yönetim panelindedir; API testleri onu uçtan uca dener.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Page } from '../src/chrome.ts';
import { mail, person, PHONE, signIn, step } from '../src/person.ts';
import { tour } from '../src/tour.ts';

const PLACE = '01900000-0000-7000-8000-000000000f02';
const work = mkdtempSync(join(tmpdir(), 'travel-e2e-belge-'));
after(() => { rmSync(work, { recursive: true, force: true }); });

async function upload(page: Page): Promise<void> {
  const file = join(work, 'belge.png');
  writeFileSync(file, await page.screenshot());
  const { result } = (await page.send('Runtime.evaluate', { expression: "document.querySelector('input[type=file]')" })) as { result: { objectId: string } };
  await page.send('DOM.setFileInputFiles', { files: [file], objectId: result.objectId });
}

test('işletme: tesisi seçer, belgesini yükler, başvurusunu gönderir', async () => {
  const page = await person(PHONE);
  await step('tanıtım', async () => {
    await page.goto(`/tesisler/${PLACE}`);
    await page.click('link', 'Yönetmek için başvur');
    await page.at('/isletme/basvuru');
    assert.ok(await page.exists({ role: 'link', name: 'İşletme girişi' }), 'giriş bağlantısı yok');
  });
  await step('giriş', () => signIn(page, mail('isletme'), `/isletme/basvuru?tesis=${PLACE}`));
  await step('başvuru', async () => {
    await page.see('Seni ve işletmeni tanıyalım');
    await page.fill(/^İşletmenin adı/, 'Kayın Kamp İşletmesi');
    await page.fill('Adın ve soyadın', 'Deneme Kişi');
    await page.choose('Tesisteki görevin', 'owner');
    await page.fill('Telefonun', '+90 555 000 00 01');
    await page.click('button', 'Kaydet ve belgeye geç');
    await page.at(/^\/isletme\/basvuru\/[0-9a-f-]{36}$/, 15_000);
  });
  const claim = await page.path();
  await step('belge', async () => {
    assert.ok(await page.eval("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Başvuruyu gönder').disabled"), 'belgesiz başvuru gönderilebiliyor');
    await upload(page);
    await page.see(/Hazır/, 30_000);
  });
  await tour(page, ['/isletme', '/isletme/basvuru', claim]);
  await step('gönderme', async () => {
    await page.goto(claim);
    await page.click('button', 'Başvuruyu gönder');
    await page.see('Gönderdiğin bilgiler', 15_000);
    await page.goto('/isletme');
    await page.see('İnceleniyor');
  });
  // Başkasının başvurusu ile olmayan başvuru aynı görünür (AZ-04).
  await step('başkası göremez', async () => {
    const other = await person();
    await signIn(other, mail('isletme-baskasi'), claim);
    await other.see(/bulunamadı|bulamadık|yok/i);
    assert.ok(!(await other.text()).includes('Kayın Kamp'), 'başvuru başkasına göründü');
  });
});
