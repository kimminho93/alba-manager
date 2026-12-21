/* tests/test_versions.js — 버전이 다른 기기가 같은 구글 시트를 쓸 때 기록이 꼬이지 않는지
 *   node tests/test_versions.js [반복 횟수=40]
 *   node tests/test_versions.js 40 --old <배포된 버전의 폴더>   ← 배포 전 필수: 지금 배포된 버전과 섞어 쓰기
 *     (예: git archive origin/main web src | tar -x -C <임시 폴더>)
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');
const src = fs.readFileSync(path.join(__dirname, 'test_cloud.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = src.indexOf("(async () => {\n  console.log('=== [4]");
const H = new Function('require', 'process', 'console', src.slice(0, cut) + '\nreturn { makeGoogle, makeDevice };')(createRequire(path.join(__dirname, 'x.js')), process, console);
const ROUNDS = Math.max(1, Number(process.argv[2]) || 40);
const oldAt = process.argv.indexOf('--old');
const OLD = oldAt > 0 ? path.resolve(process.argv[oldAt + 1]) : '';

const loadEngine = file => { const c = { console, crypto: require('crypto').webcrypto }; c.window = c; c.globalThis = c; vm.createContext(c); vm.runInContext(fs.readFileSync(file, 'utf8'), c); return c.AlbaEngine; };
const E = loadEngine(path.join(__dirname, '..', 'web', 'engine.js'));
const newCreate = require('../web/gsync.js');
const PM = '2026-11';
const cp = x => JSON.parse(JSON.stringify(x));
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function canon(x) {
  if (x === undefined || x === null) return 'null';
  if (Array.isArray(x)) return '[' + x.map(canon).join(',') + ']';
  if (typeof x === 'object') return '{' + Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
  return JSON.stringify(x);
}
let passed = 0;
async function test(name, fn) {
  try { const r = await fn(); console.log('  ✓ ' + name + (r ? ' · ' + r : '')); passed++; }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.stack || e)); process.exit(1); }
}
const settle = async () => { for (let i = 0; i < 25; i++) await new Promise(r => setImmediate(r)); };
async function tick(d) { for (let r = 0; r < 3; r++) { const L = d.timers.splice(0); for (const t of L) { if (t.ms <= 3000) await t.f(); else d.timers.push(t); } await settle(); } }
async function sync(devs, n) { for (let i = 0; i < (n || 3); i++) for (const d of devs) { d.clock.t += 31000; await d.cloud.refresh(); await tick(d); } }
const seedData = engine => ({ archive: [], presets: [], store: {}, settings: engine.sanitizeSettings({}), workers: cp(engine.normalizeWorkers([0, 1].map(i => ({ id: 'w' + i, code: 'ABCDEFG' + 'HJ'[i], name: '직원' + i, wage: 10000, months: { [PM]: { wage: 10000, dailyShifts: engine.emptyShifts(PM) } } })))) });
/* 앱이 하는 정리: strip=true면 모르는 칸(zone)을 지우는 옛 버전 흉내 */
const norm = (engine, strip) => d => { d.workers = cp(engine.normalizeWorkers(d.workers)); if (strip) d.workers.forEach(w => Object.values(w.months).forEach(m => m.dailyShifts.forEach(s => { delete s.zone; }))); return d; };
const mk = (g, o) => H.makeDevice(g, Object.assign({ tokenSec: 3600000 }, o));
/* 같은 기기가 새로고침됨: 저장소·기록·시계는 그대로, 버전만 바뀜 */
function reopen(g, d, o) { const n = mk(g, Object.assign({ store: d.store }, o)); n.data = cp(d.data); n.clock.t = d.clock.t; return n; }
const day = (d, i, n) => d.data.workers.find(w => w.id === 'w' + i).months[PM].dailyShifts[n - 1];
const setDay = (d, i, n, s) => { d.data.workers.find(w => w.id === 'w' + i).months[PM].dailyShifts[n - 1] = s; d.cloud.markDirty(); };
const sheetData = g => JSON.parse(g.rows('sheet1', '데이터').slice(2).map(r => (r && r[0]) || '').join(''));
const V1 = { format: 1, normalize: norm(E, true), build: '202601010000' }, V2 = { format: 2, normalize: norm(E, false), build: '202602020000' };

(async () => {
  console.log('=== [8] 버전이 섞인 기기 테스트 ===');

  await test('옛 버전은 새 형식 시트를 읽지도 쓰지도 않고, 새 버전이 되면 밀린 기록을 합쳐 저장', async () => {
    const g = H.makeGoogle(), a = mk(g, V1);
    a.data = seedData(E);
    await a.cloud.connect();
    let b = mk(g, V1); await b.cloud.connect();
    b = reopen(g, b, V2); await b.cloud.resume(); await sync([b], 2);
    assert.strictEqual(String(g.rows('sheet1', '데이터')[1][1]), '2');
    setDay(b, 0, 3, { off: false, start: '10:00', end: '14:00', breakMinutes: 0, zone: '홀' }); await sync([b], 2);
    const before = canon(sheetData(g)), n = g.writes.length;
    setDay(a, 1, 4, { off: false, start: '09:00', end: '12:00', breakMinutes: 0 });
    await sync([a], 4); assert.strictEqual(await a.cloud.saveNow(), false); await a.cloud.resume(); await a.cloud.loadFromSheet(); await a.cloud.connect();
    assert.strictEqual(a.cloud.getStatus().kind, 'outdated'); assert.ok(a.cloud.isOutdated());
    await assert.rejects(a.cloud.appendPunch([['x']])); assert.strictEqual(await a.cloud.purgePunchLog(null), false); assert.strictEqual(await a.cloud.designate('A'), false);
    assert.strictEqual(g.writes.length, n); assert.strictEqual(canon(sheetData(g)), before);
    assert.strictEqual(day(a, 1, 4).end, '12:00');                     // 기기에는 그대로
    const a2 = reopen(g, a, V2); assert.ok(!a2.cloud.isOutdated()); await a2.cloud.resume(); await sync([a2, b]);
    for (const x of [a2.data, b.data, sheetData(g)]) { const d = { data: x }; assert.strictEqual(day(d, 0, 3).zone, '홀'); assert.strictEqual(day(d, 1, 4).end, '12:00'); }
    assert.strictEqual(a2.cloud.getStatus().kind, 'saved');
  });

  await test('앱을 껐다 켜도 계속 멈춰 있고, 시트 번호가 맞아지면 저절로 풀림', async () => {
    const g = H.makeGoogle(), a = mk(g, V1); a.data = seedData(E); await a.cloud.connect();
    g.rows('sheet1', '데이터')[1][1] = '7'; await sync([a], 1);
    const r = reopen(g, a, V1); assert.ok(r.cloud.isOutdated());
    g.rows('sheet1', '데이터')[1][1] = '1'; await r.cloud.resume(); await sync([r], 1);
    assert.ok(!r.cloud.isOutdated()); assert.strictEqual(r.cloud.getStatus().kind, 'saved');
    for (const v of ['', 'abc', '-3', '99999', null]) { g.rows('sheet1', '데이터')[1][1] = v; await sync([r], 2); assert.ok(!r.cloud.isOutdated(), String(v)); }   // 엉뚱한 값에는 멈추지 않음
  });

  await test("처음 연동에서 '이 기기 기록으로'를 골라도 옛 버전은 덮어쓰지 못함", async () => {
    const g = H.makeGoogle(), b = mk(g, V2); b.data = seedData(E); await b.cloud.connect();
    const before = canon(sheetData(g)), a = mk(g, V1); a.data = seedData(E); a.data.workers[0].name = '다른'; a.confirmAnswer = false;
    assert.strictEqual(await a.cloud.connect(), false); assert.strictEqual(canon(sheetData(g)), before);
  });

  await test('출퇴근 기기가 옛 버전이면 새 버전 폰의 요청은 기다렸다가, 태블릿이 바뀐 뒤 그대로 반영', async () => {
    const g = H.makeGoogle(); let t = mk(g, V1), p = mk(g, V1); t.data = seedData(E); await t.cloud.connect(); await t.cloud.designate('태블릿'); await p.cloud.connect();
    p = reopen(g, p, V2); await p.cloud.resume();
    setDay(p, 0, 5, { off: false, start: '10:00', end: '15:00', breakMinutes: 0, zone: '주방' }); await sync([p, t], 4);
    assert.strictEqual(p.cloud.pendingRequests().length, 1); assert.strictEqual(day(t, 0, 5).off, true);
    t = reopen(g, t, V2); await t.cloud.resume(); await sync([t, p], 5);
    assert.strictEqual(p.cloud.pendingRequests().length, 0);
    for (const x of [t.data, p.data, sheetData(g)]) assert.strictEqual(day({ data: x }, 0, 5).zone, '주방');
  });

  await test('기기별 버전: 기기마다 한 줄, 새로고침하면 그 줄의 버전만 바뀜, 출퇴근 기기 지정은 그대로', async () => {
    const g = H.makeGoogle(); let a = mk(g, Object.assign({ guess: '윈도우 PC' }, V1)), b = mk(g, V1); a.data = seedData(E);
    await a.cloud.connect(); await a.cloud.designate('태블릿'); await b.cloud.connect(); await sync([a, b], 2);
    assert.strictEqual((await a.cloud.deviceList()).length, 2);
    b = reopen(g, b, V2); await b.cloud.resume(); const L = await b.cloud.deviceList();
    assert.strictEqual(L.length, 2); assert.strictEqual(L.find(x => x.me).build, V2.build); assert.strictEqual(L.find(x => !x.me).build, V1.build);
    assert.strictEqual(g.rows('sheet1', '기기')[0][1], '태블릿'); assert.strictEqual(a.cloud.role(), 'writer'); assert.strictEqual(b.cloud.role(), 'requester');
  });

  await test('모르는 칸은 지우지 않고, 아는 칸의 틀린 값과 위험한 이름은 버림', async () => {
    const d = seedData(E); const w = d.workers[0]; w.nick = { a: 1 }; w.months[PM].memo = '메모'; w.months[PM].dailyShifts[2] = { off: false, start: '09:00', end: '10:00', breakMinutes: 0, zone: '홀', parts: 'x', meals: 3 };
    const raw = JSON.parse(JSON.stringify([w]).replace('"nick"', '"__proto__":{"bad":1},"constructor":1,"toString":1,"nick"'));
    const o = E.normalizeWorkers(raw)[0], s = o.months[PM].dailyShifts[2];
    assert.strictEqual(canon(o.nick), canon({ a: 1 })); assert.strictEqual(o.months[PM].memo, '메모'); assert.strictEqual(s.zone, '홀'); assert.ok(!('parts' in s) && !('meals' in s));
    assert.ok(!Object.prototype.hasOwnProperty.call(o, 'constructor') && !Object.prototype.hasOwnProperty.call(o, 'toString') && o.bad === undefined);
    const rec = cp(o.months[PM]); rec.dailyShifts[2] = { off: false, start: '09:00', end: '11:00', breakMinutes: 0 }; o.months[PM].dailyShifts[3].zone = '주방'; delete rec.memo;
    E.setRecord(o, PM, rec); assert.strictEqual(o.months[PM].memo, '메모'); assert.strictEqual(o.months[PM].dailyShifts[3].zone, '주방'); assert.ok(!('zone' in o.months[PM].dailyShifts[2]));   // 고친 날은 새로 적은 것만
    assert.strictEqual(E.sanitizeSettings({ minWage: 10320, future: 5 }).future, 5); assert.ok(!('punchUnitX' in E.sanitizeSettings({})));
    const big = E.normalizeWorkers([Object.assign(cp(w), { huge: 'x'.repeat(200000) })])[0]; assert.ok(!('huge' in big));
  });

  await test('무작위: 옛 버전으로 쓰던 기기들이 제각각 바뀌는 동안에도 모든 기록이 남음', async () => {
    let edits = 0;
    for (let r = 0; r < ROUNDS; r++) {
      const R = rng(7000 + r), g = H.makeGoogle(), k = n => Math.floor(R() * n), T = {}, devs = [0, 1, 2].map(() => mk(g, V1)), ver = [1, 1, 1];
      devs[0].data = seedData(E); await devs[0].cloud.connect(); if (r % 2) await devs[0].cloud.designate('매장'); await devs[1].cloud.connect(); await devs[2].cloud.connect();
      for (let q = 0; q < 24; q++) {
        const x = k(3), c = k(6);
        if (c === 0 && ver[x] === 1 && q > 3) { await tick(devs[x]);   // 앱은 10초 이상 아무도 안 만졌을 때만 새로고침함
          devs[x] = reopen(g, devs[x], V2); ver[x] = 2; await devs[x].cloud.resume(); }
        else if (c < 5) {   // 기기마다 자기 날짜만 고침 → 하나도 빠지면 안 됨
          const i = k(2), n = 1 + x * 10 + k(8), s = { off: false, start: '09:00', end: 10 + k(8) + ':00', breakMinutes: 0 }; if (ver[x] === 2) s.zone = 'z' + q;
          setDay(devs[x], i, n, s); T[i + '/' + n] = s; edits++; if (k(2)) await tick(devs[x]);
        }
        if (k(2)) await sync([devs[k(3)]], 1);
      }
      for (const x of [0, 1, 2]) if (ver[x] === 1) { await tick(devs[x]); devs[x] = reopen(g, devs[x], V2); await devs[x].cloud.resume(); }
      await sync(devs, 8);
      for (const [name, x] of [['기기1', devs[0].data], ['기기2', devs[1].data], ['기기3', devs[2].data], ['시트', sheetData(g)]]) for (const key in T) { const [i, n] = key.split('/').map(Number); assert.strictEqual(canon(day({ data: x }, i, n)), canon(T[key]), r + '판 ' + name + ' ' + key); }
      const w = g.writes.filter(t => t === '데이터').length; await sync(devs, 3); assert.strictEqual(g.writes.filter(t => t === '데이터').length, w, r + '판: 가만히 있는데 계속 저장함');
    }
    return ROUNDS + '회 · 수정 ' + edits + '건';
  });

  await test('지정 해제 직후 멈춘 동안 적은 기록도 새 버전에서 그대로 남음', async () => {
    const g = H.makeGoogle(); let t = mk(g, V1), p = mk(g, V1), z = mk(g, V1); t.data = seedData(E); await t.cloud.connect(); await t.cloud.designate('매장'); await p.cloud.connect(); await z.cloud.connect();
    setDay(p, 0, 1, { off: false, start: '09:00', end: '11:00', breakMinutes: 0 }); await tick(p); await t.cloud.undesignate();
    p.data.workers[1].name = '직원1'; const f = g.fetch; let n = 0;
    g.fetch = async (u, o) => { if (/A1%3AB300|A1:B300/.test(u) && n++ === 0) { g.rows('sheet1', '데이터')[1][1] = '2'; } return f(u, o); };   // 정리하려는 순간 다른 기기가 번호를 올림
    p.clock.t += 31000; await p.cloud.refresh(); g.fetch = f; assert.ok(p.cloud.isOutdated()); assert.strictEqual(p.cloud.role(), 'none');
    for (const d of [5, 6, 7]) { setDay(p, 1, d, { off: false, start: '09:00', end: '18:00', breakMinutes: 60 }); await tick(p); }
    p = reopen(g, p, V2); await p.cloud.resume(); await sync([p], 4);
    for (const x of [p.data, sheetData(g)]) { assert.strictEqual(day({ data: x }, 0, 1).end, '11:00'); for (const d of [5, 6, 7]) assert.strictEqual(day({ data: x }, 1, d).end, '18:00'); }
  });

  await test('무작위: 출퇴근 기기를 바꾸고 해제하는 중에 버전이 섞여도 모든 기록이 남음', async () => {
    let edits = 0, roles = 0;
    for (let r = 0; r < ROUNDS; r++) {
      const R = rng(31000 + r), g = H.makeGoogle(), k = n => Math.floor(R() * n), T = {}, devs = [0, 1, 2].map(() => mk(g, V1)), ver = [1, 1, 1];
      devs[0].data = seedData(E); for (const d of devs) await d.cloud.connect();
      for (let q = 0; q < 30; q++) {
        const x = k(3), c = k(8);
        if (c === 0 && ver[x] === 1 && q > 4) { await tick(devs[x]); devs[x] = reopen(g, devs[x], V2); ver[x] = 2; await devs[x].cloud.resume(); }
        else if (c === 1) { roles++; await devs[x].cloud.designate('매장' + x); }
        else if (c === 2) { roles++; await devs[x].cloud.undesignate(); }
        else { const i = k(2), n = 1 + x * 10 + k(8), s = { off: false, start: '09:00', end: 10 + k(8) + ':00', breakMinutes: 0 }; if (ver[x] === 2) s.zone = 'z' + q; setDay(devs[x], i, n, s); T[i + '/' + n] = s; edits++; if (k(2)) await tick(devs[x]); }
        if (k(2)) await sync([devs[k(3)]], 1);
      }
      for (const x of [0, 1, 2]) if (ver[x] === 1) { await tick(devs[x]); devs[x] = reopen(g, devs[x], V2); await devs[x].cloud.resume(); }
      await sync(devs, 10);
      for (const [name, x] of [['기기1', devs[0].data], ['기기2', devs[1].data], ['기기3', devs[2].data], ['시트', sheetData(g)]]) for (const key in T) { const [i, n] = key.split('/').map(Number); assert.strictEqual(canon(day({ data: x }, i, n)), canon(T[key]), r + '판 ' + name + ' ' + key); }
    }
    return ROUNDS + '회 · 역할 변경 ' + roles + '번 · 수정 ' + edits + '건';
  });

  if (OLD) {
    const oldE = loadEngine(path.join(OLD, 'web', 'engine.js')), m = { exports: {} };
    new Function('module', 'exports', 'require', fs.readFileSync(path.join(OLD, 'web', 'gsync.js'), 'utf8'))(m, m.exports, require);
    const oldO = { create: m.exports, normalize: norm(oldE, false) }, newO = { create: newCreate, normalize: norm(E, false), build: '202602020000' };
    for (const des of [0, 1, 2]) await test('배포된 버전 + 새 버전, ' + ['둘 다 직접 저장', '옛 기기가 출퇴근 기기', '새 기기가 출퇴근 기기'][des], async () => {
      let n = 0, punches = 0;
      for (let r = 0; r < ROUNDS; r++) {
        const R = rng(9000 + r), k = z => Math.floor(R() * z), g = H.makeGoogle(); let a = mk(g, oldO), b = mk(g, oldO); a.data = seedData(oldE); await a.cloud.connect(); if (des) await (des === 1 ? a : b).cloud[des === 1 ? 'designate' : 'connect']('매장');
        if (des === 2) await b.cloud.designate('매장'); else await b.cloud.connect();
        await sync([a, b], 2); b = reopen(g, b, newO); await b.cloud.resume(); await sync([a, b], 2);
        const T = {}, writer = des === 1 ? a : b;
        for (let q = 0; q < 14; q++) {
          const useB = k(2), d = useB ? b : a, eng = useB ? E : oldE, i = k(2);
          if (k(2)) { const key = i + '/' + ((useB ? 11 : 1) + k(9)), s = { off: false, start: '09:00', end: 10 + k(9) + ':00', breakMinutes: 0 }; const [, x] = key.split('/').map(Number); setDay(d, i, x, s); T[key] = s; n++; }
          else {   // 하루 두 번 나눠 출퇴근
            const pd = des ? writer : d, pe = pd === b ? E : oldE, x = 21 + k(9), key = i + '/' + x; if (T[key]) continue;
            for (const h of [9, 12, 14, 17]) { pe.applyPunch(pd.data.workers.find(w => w.id === 'w' + i), new Date(2026, 10, x, h, 0)); pd.cloud.markDirty(); await tick(pd); await sync([a, b], 2); }
            T[key] = { off: false, start: '09:00', end: '17:00', breakMinutes: 120 }; punches += 4;
          }
          await sync([a, b], 2);
        }
        await sync([a, b], 4); const a2 = reopen(g, a, newO); await a2.cloud.resume(); await sync([a2, b], 4);
        for (const [name, x] of [['바뀐 기기', a2.data], ['새 기기', b.data], ['시트', sheetData(g)]]) for (const key in T) { const [i, z] = key.split('/').map(Number), s = day({ data: x }, i, z); for (const f of ['off', 'start', 'end', 'breakMinutes']) assert.strictEqual(s[f], T[key][f], r + '판 ' + name + ' ' + key + ' ' + f); }
      }
      return ROUNDS + '회 · 직접 입력 ' + n + '건 · 출퇴근 ' + punches + '건';
    });
  }
  console.log('\n총 ' + passed + '개 버전 섞기 테스트 통과!');
})();
