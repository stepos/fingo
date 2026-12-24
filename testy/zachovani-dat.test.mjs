// Web nesmí při uložení smazat sekce, které nezná (vozidla, servis, tachometr, koš). Umělá data.
// Spuštění: node --test testy/zachovani-dat.test.mjs   (jiný soubor: FINGO_HTML=/cesta/index.html)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(process.env.FINGO_HTML || new URL('../index.html', import.meta.url), 'utf8');
const kod = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).sort((a, b) => b.length - a.length)[0];

const cizi = {
  vehicles: [{ id: 'v1', name: 'Zkušební motorka' }],
  serviceRecords: [{ id: 's1' }], serviceIntervals: [{ id: 'i1' }],
  mileageReadings: [{ id: 'm1', km: 100 }], deletedTransactions: [{ id: 'd1' }], budouciSekce: { a: 1 },
};
const db = (extra = cizi) => ({
  transactions: [{ id: 't1', type: 'expense', amount: 10, category: 'cat-jidlo', date: '2026-01-02', description: 'x' }],
  recurring: [], categories: [{ id: 'cat-jidlo', name: 'Jídlo' }], loans: [], budgets: [], savingsGoals: [], ...extra,
});

// Prvek stránky, který snese cokoli.
function prvek() {
  const f = function () {};
  return new Proxy(f, {
    get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* () {} :
      k === 'length' ? 0 : k === 'then' ? undefined : (t[k] ??= prvek()),
    set: () => true, apply: () => prvek(), construct: () => prvek(),
  });
}
function uloziste() {
  const m = new Map();
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}
function soubor(data) {
  const s = { text: JSON.stringify(data), zmena: 1 };
  s.handle = {
    name: 'zkouska.json',
    queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    getFile: async () => ({ lastModified: s.zmena, text: async () => s.text }),
    createWritable: async () => ({ write: async t => { s.text = t; }, close: async () => {} }),
  };
  return s;
}
function web() {
  const w = {
    console: { log() {}, warn() {}, error() {} }, localStorage: uloziste(), sessionStorage: uloziste(),
    document: prvek(), navigator: { userAgent: '', language: 'cs' }, location: { reload() {} },
    lucide: prvek(), Chart: prvek(), tailwind: {}, indexedDB: prvek(), confirm: () => true, alert() {},
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame: () => 0,
    addEventListener() {}, matchMedia: () => prvek(), Intl, URL, Blob, fetch: async () => ({ ok: false }),
    showOpenFilePicker() {}, showSaveFilePicker() {},
    FileReader: class { readAsText(f) { this.onload({ target: { result: f.obsah } }); } },
  };
  w.window = w; w.self = w;
  vm.createContext(w);
  vm.runInContext(kod, w);
  // Překreslování a ukládání odkazu na soubor zkouška nepotřebuje.
  vm.runInContext(`storeFileHandle = async () => {}; updateDashboardAndData = () => {}; populatePeriodSelect = () => {};
    selectAndOpenDatabase = (n, t) => { dbConfig.name = n; dbConfig.storageType = t; loadState(); };`, w);
  const run = js => vm.runInContext(js, w);
  return { w, run, stav: () => JSON.parse(run('JSON.stringify(state)')) };
}
const sedi = (data, ocekavane = cizi) => { for (const k of Object.keys(cizi)) assert.deepEqual(data[k], ocekavane[k], k); };

test('otevření souboru, úprava a uložení zachová vozidla, servis i koš', async () => {
  const { w, run } = web(); const s = soubor(db());
  w.showOpenFilePicker = async () => [s.handle];
  await run('openDatabaseFile()');
  await run(`state.transactions.push({ id: 't2', type: 'expense', amount: 5, category: 'cat-jidlo', date: '2026-01-03' }); saveState()`);
  const po = JSON.parse(s.text);
  assert.equal(po.transactions.length, 2);
  sedi(po);
});
test('povolení přístupu k souboru po startu', async () => {
  const { w, run } = web(); const s = soubor(db()); w.h = s.handle;
  await run('activeFileHandle = h; grantFilePermissionGesture()');
  await run('saveState()');
  sedi(JSON.parse(s.text));
});
test('start s naposledy otevřeným souborem', async () => {
  const { w, run } = web(); const s = soubor(db()); w.h = s.handle;
  run(`retrieveFileHandle = async () => h; safeStorage.setItem(LAST_OPENED_KEY, JSON.stringify({ name: 'zkouska.json', storageType: 'file' }))`);
  await run('checkDatabaseStartup()');
  await run('saveState()');
  const po = JSON.parse(s.text);
  assert.equal(po.transactions[0].id, 't1');
  sedi(po);
});
test('změna souboru z telefonu se převezme včetně nového vozidla', async () => {
  const { w, run } = web(); const s = soubor(db());
  w.showOpenFilePicker = async () => [s.handle];
  await run('openDatabaseFile()');
  const nove = { ...cizi, vehicles: [...cizi.vehicles, { id: 'v2' }] };
  s.text = JSON.stringify(db(nove)); s.zmena = 2;
  await run('checkForExternalFileChanges()');
  await run('saveState()');
  sedi(JSON.parse(s.text), nove);
});
test('soubor nahraný ručně (iPhone, Safari) i jeho znovunačtení z paměti', () => {
  const { w, run, stav } = web(); w.e = { target: { files: [{ name: 'z.json', obsah: JSON.stringify(db()) }] } };
  run('handleIosFilePickerChange(e)');
  sedi(stav());
  run('state.transactions = []; delete state.vehicles; loadState()');
  sedi(stav());
});
test('import zálohy', () => {
  const { w, run, stav } = web(); w.e = { target: { files: [{ name: 'z.json', obsah: JSON.stringify(db()) }] } };
  run(`dbConfig.name = 'a.json'; dbConfig.storageType = 'fallback'; handleImportFile(e)`);
  sedi(stav());
});
test('nová prázdná, ukázková ani jiná databáze nepřevezme cizí sekce', async () => {
  for (const krok of ['initEmptyData()', 'initDemoData()']) {
    const { w, run, stav } = web(); const s = soubor(db());
    w.showOpenFilePicker = async () => [s.handle];
    await run('openDatabaseFile()');
    run(`activeFileHandle = null; dbConfig.storageType = 'fallback'; ${krok}`);
    sedi(stav(), {});
  }
  const { w, run, stav } = web(); const a = soubor(db()), b = soubor(db({}));
  w.showOpenFilePicker = async () => [a.handle]; await run('openDatabaseFile()');
  w.showOpenFilePicker = async () => [b.handle]; await run('openDatabaseFile()');
  sedi(stav(), {});
});
