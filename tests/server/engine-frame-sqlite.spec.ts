// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import latest from '../fixtures/engine-frame/websocket-latest.json'
import alarmSample from '../fixtures/engine-frame/websocket-new/fream_chenge3.json'
import { adaptEngineFrameSnapshot } from '../../src/features/data-exchange/engine-frame-snapshot'
import { latestMapSwitches, resolveRetainedOutageStatuses, type EngineSwitchEntry } from '../../src/features/situation/engine-route-highlights'
const { EngineFrameSqliteStorage } = await import('../../server/local/' + 'engine-frame-sqlite.js')
const { createEngineFrameArchive } = await import('../../server/local/' + 'engine-frame-archive.js')
const { mkdtemp, rm, readFile, writeFile, readdir } = await import('node:fs/' + 'promises')
const { tmpdir } = await import('node:' + 'os')
const { join } = await import('node:' + 'path')
const { DatabaseSync } = await import('node:' + 'sqlite')
const { createMockServer } = await import('../../server/' + 'app.js')
const { once } = await import('node:' + 'events')
const { default: request } = await import('super' + 'test')
const { readMockFrames } = await import('../../scripts/websocketData/' + 'read-frames.mjs')
const { createHash } = await import('node:' + 'crypto')
const { execFile } = await import('node:' + 'child_process')
const { promisify } = await import('node:' + 'util')
const { execPath } = await import('node:' + 'process')
const roots: string[] = [], databases: InstanceType<typeof EngineFrameSqliteStorage>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const db of databases.splice(0)) db.close(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }) })
const scope = { taskId: 'TASK-001', runId: 'RUN-HISTORY', scenarioId: 'SCN-A', revision: 1, startedAt: '2026-11-10T00:00:00Z' }
const frame = (id: number, runId = scope.runId, engineEpoch = 0) => ({ ...adaptEngineFrameSnapshot({ ...latest[0], frame_id: id }).data!, runId, engineEpoch })
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'wrj-engine-db-')); roots.push(root)
  const path = join(root, 'engine-history.db'), database = new EngineFrameSqliteStorage(path); databases.push(database)
  const archive = createEngineFrameArchive(join(root, 'frames'), () => scope.startedAt, { database })
  return { root, path, database, archive }
}

it.each([false, true])('旧整数帧库升级保留载荷、摘要与事件并备份，外键异常时回滚=%s', async corrupt => {
  const root = await mkdtemp(join(tmpdir(), 'wrj-engine-legacy-')); roots.push(root)
  const path = join(root, 'engine-history.db'), old = new DatabaseSync(path)
  old.exec(`CREATE TABLE engine_runs (
    run_id TEXT PRIMARY KEY, scenario_id TEXT NOT NULL, scope_json TEXT NOT NULL,
    bindings_json TEXT NOT NULL, source_sha256 TEXT, frame_count INTEGER
  ) STRICT;
  CREATE TABLE engine_frames (
    sequence INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES engine_runs(run_id),
    engine_epoch INTEGER NOT NULL, frame_id INTEGER NOT NULL, simulation_time REAL NOT NULL,
    payload TEXT NOT NULL, digest TEXT NOT NULL, UNIQUE(run_id, engine_epoch, frame_id)
  ) STRICT;
  CREATE TABLE engine_items (
    frame_sequence INTEGER NOT NULL REFERENCES engine_frames(sequence), kind TEXT NOT NULL,
    item_index INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(frame_sequence, kind, item_index)
  ) STRICT;`)
  const initial = frame(0)
  initial.routing.alarms = [{ pathId: null, linkId: null, message: '保留旧告警' }]
  const payload = JSON.stringify(initial), digest = createHash('sha256').update(payload).digest('hex')
  old.prepare('INSERT INTO engine_runs VALUES(?,?,?,?,NULL,NULL)').run(scope.runId, scope.scenarioId,
    JSON.stringify([scope.taskId, scope.runId, scope.scenarioId, scope.revision, scope.startedAt]), '{}')
  old.prepare('INSERT INTO engine_frames VALUES(17,?,0,0,0,?,?)').run(scope.runId, payload, digest)
  old.prepare('INSERT INTO engine_items VALUES(17,?,?,?)').run('alarm', 0, JSON.stringify(initial.routing.alarms[0]))
  if (corrupt) old.exec("PRAGMA foreign_keys=OFF; INSERT INTO engine_items VALUES(999,'alarm',0,'{}')")
  old.close()
  if (corrupt) expect(() => new EngineFrameSqliteStorage(path)).toThrow('外键校验失败')
  else {
    const database = new EngineFrameSqliteStorage(path); databases.push(database)
    const first = frame(0.25), second = frame(12.75)
    first.routing.alarms = [{ pathId: null, linkId: null, message: '亚秒告警' }]
    await database.append(scope, first); await database.append(scope, second); await database.append(scope, second)
    const source = [initial, first, second].map(value => `${JSON.stringify(value)}\n`).join('')
    await database.complete(scope, createHash('sha256').update(source).digest('hex'), 3)
    expect(await database.replay(scope, 0.5)).toMatchObject({ frameCount: 3, nextFrameTime: 12.75,
      engineFrame: { frameId: 0.25, simulationTime: 0.25 },
      engineAlarms: [{ frameId: 0, alarm: { message: '保留旧告警' } }, { frameId: 0.25, alarm: { message: '亚秒告警' } }],
    })
    database.close(); databases.splice(databases.indexOf(database), 1)
    const reopened = new EngineFrameSqliteStorage(path); databases.push(reopened)
    expect(await reopened.replay(scope, 12.75)).toMatchObject({ frameCount: 3, engineFrame: { frameId: 12.75 } })
  }
  const backups = (await readdir(root)).filter((name: string) => name.includes('.before-fractional-frames-'))
  expect(backups).toHaveLength(1)
  for (const [file, type] of [[path, corrupt ? 'INTEGER' : 'REAL'], [join(root, backups[0]!), 'INTEGER']]) {
    const inspect = new DatabaseSync(file!, { readOnly: true })
    try {
      expect(inspect.prepare('PRAGMA table_info(engine_frames)').all().find((row: { name: string }) => row.name === 'frame_id')!.type).toBe(type)
      expect(inspect.prepare('SELECT sequence,payload,digest FROM engine_frames WHERE sequence=17').get()).toMatchObject({ sequence: 17, payload, digest })
      expect(inspect.prepare('SELECT payload FROM engine_items WHERE frame_sequence=17').get()!.payload).toBe(JSON.stringify(initial.routing.alarms[0]))
      expect(inspect.prepare('PRAGMA foreign_key_check').all()).toHaveLength(corrupt ? 1 : 0)
    } finally { inspect.close() }
  }
})

it('一个数据库隔离同场景多次运行、不同场景和引擎轮次，重开后按时间读取真实帧', async () => {
  const { archive, database, path } = await setup()
  for (const [runId, scenarioId] of [['RUN-HISTORY', 'SCN-A'], ['RUN-SECOND', 'SCN-A'], ['RUN-OTHER', 'SCN-B']]) {
    const session = await archive.begin({ ...scope, runId: runId!, scenarioId: scenarioId! })
    await session.append(frame(5, runId)); await session.append(frame(10, runId)); await session.append(frame(10, runId))
    await session.append(frame(0, runId, 1)); await session.close()
  }
  expect(await archive.replay(scope.runId, scope, 4)).toMatchObject({ engineFrame: null, nextFrameTime: 5, frameCount: 3 })
  expect(await archive.replay(scope.runId, scope, 7)).toMatchObject({ engineFrame: { runId: scope.runId, frameId: 5 }, nextFrameTime: 10 })
  expect(await archive.replay(scope.runId, scope, 10, 1)).toMatchObject({ engineFrame: { engineEpoch: 1, frameId: 0 } })
  await expect(archive.replay(scope.runId, { ...scope, scenarioId: 'SCN-B' }, 5)).rejects.toThrow('不一致')
  database.close(); databases.splice(databases.indexOf(database), 1)
  const reopened = new EngineFrameSqliteStorage(path); databases.push(reopened)
  const replay = await reopened.replay(scope, 10)
  expect(replay.engineFrame!.links[1]!.quality.ber).toBe(latest[0]!.link_calc.links[1]!.quality.ber)
  expect(replay.epochs).toEqual([{ engineEpoch: 0, frameCount: 2, firstTime: 5, lastTime: 10 }, { engineEpoch: 1, frameCount: 1, firstTime: 0, lastTime: 0 }])
})

it('直接定位、后续普通帧和倒放均按事件帧证据标注，只保留游标以前最近一次切换', async () => {
  const { database } = await setup()
  await database.begin(scope, {})
  const digest = createHash('sha256')
  const routeNodes = (port: string) => [
    { platformId: 'A', platformName: 'A', outPort: port, inPort: null },
    { platformId: 'B', platformName: 'B', outPort: null, inPort: port },
  ]
  const write = async (time: number, port: string, id: string, oldPort?: string, epoch = 0) => {
    const value = frame(time, scope.runId, epoch)
    value.simulationTime = time
    value.links = [{ ...value.links[0]!, linkId: id, linkIds: [id], sourcePlatformId: 'A', targetPlatformId: 'B', sourcePort: port, targetPort: port }]
    value.routing.switches = oldPort ? [{
      pathId: id, oldPathId: oldPort, direction: 'FORWARD', sourceName: 'A', targetName: 'B',
      sourcePlatformId: 'A', targetPlatformId: 'B', transTypes: [], reasons: [], oldNodes: routeNodes(oldPort), nodes: routeNodes(port),
    }] : []
    digest.update(JSON.stringify(value) + '\n')
    await database.append(scope, value)
  }
  await write(1, 'one', 'L1')
  await write(2, 'two', 'L2', 'one')
  await write(3, 'one', 'DIFFERENT-AT-THREE')
  await write(4, 'three', 'L3', 'two')
  await write(1, 'one', 'OTHER-EPOCH', undefined, 1)
  await database.complete(scope, digest.digest('hex'), 5)
  const map = async (time: number, epoch = 0) => {
    const history = await database.replay(scope, time, epoch)
    return Object.fromEntries(latestMapSwitches(history.engineFrame, history.engineSwitches.at(-1)))
  }
  expect(await map(3)).toEqual({ L1: 'BEFORE', L2: 'AFTER' })
  expect(await map(4)).toEqual({ L2: 'BEFORE', L3: 'AFTER' })
  expect(await map(1)).toEqual({})
  expect(await map(2)).toEqual({ L1: 'BEFORE', L2: 'AFTER' })
  expect(await map(3, 1)).toEqual({})
})

it('回放保留各条旧链路的中断，区分同帧切换，回退时不带入未来事件', async () => {
  const { archive, database } = await setup()
  const session = await archive.begin(scope)
  const targets = ['A', 'B', 'C', 'D']
  const nodes = (target: string, port: string) => [
    { platformId: 'S', platformName: 'S', inPort: null, outPort: port },
    { platformId: target, platformName: target, inPort: port, outPort: null },
  ]
  for (const time of [0, 1, 2, 3, 4]) {
    const value = frame(time)
    const segment = value.links[0]!
    value.links = targets.map(target => {
      const port = time >= (target === 'A' ? 1 : 2) ? 'new' : 'old'
      const id = target + '-' + port
      return { ...segment, linkId: id, linkIds: [id], sourcePlatformId: 'S', targetPlatformId: target, sourcePort: port, targetPort: port }
    })
    const switchingTargets = time === 1 ? ['A'] : time === 2 ? ['B', 'C', 'D'] : []
    value.routing.switches = switchingTargets.map(target => ({
      pathId: target + '-new', oldPathId: target + '-old', direction: 'FORWARD',
      sourceName: 'S', sourcePlatformId: 'S', targetName: target, targetPlatformId: target,
      transTypes: [], oldNodes: nodes(target, 'old'), nodes: nodes(target, 'new'),
      reasons: target === 'D' ? [] : [{ linkId: null, reasons: ['ber_switch'] }],
    }))
    await session.append(value)
  }
  await session.close()
  const outages = async (time: number) => {
    const history = await database.replay(scope, time)
    return Object.fromEntries(resolveRetainedOutageStatuses(history.engineFrame, history.engineSwitches))
  }
  const all = { 'A-old': 'DOWN', 'B-old': 'DOWN', 'C-old': 'DOWN' }
  expect(await outages(3)).toEqual(all)
  expect(await outages(4)).toEqual(all)
  expect(await outages(1)).toEqual({ 'A-old': 'DOWN' })
  expect(await outages(0)).toEqual({})
  expect(await outages(2)).toEqual(all)
  const historyAt4 = await database.replay(scope, 4)
  const switchA = historyAt4.engineSwitches.find((item: EngineSwitchEntry) => item.route.targetPlatformId === 'A')
  expect(switchA?.beforeSnapshots?.['A-old']?.frameId).toBe(0)
  expect(switchA?.beforeSnapshots?.['A-old']?.segments[0]?.linkId).toBe('A-old')
  const switchB = historyAt4.engineSwitches.find((item: EngineSwitchEntry) => item.route.targetPlatformId === 'B')
  expect(switchB?.beforeSnapshots?.['B-old']?.frameId).toBe(1)
  expect(switchB?.beforeSnapshots?.['B-old']?.segments[0]?.linkId).toBe('B-old')
})

it.each(['append', 'complete'] as const)('数据库 %s 失败保留文件与待写帧，停止重试后只存一份', async method => {
  const { archive, database } = await setup()
  const session = await archive.begin(scope)
  const fault = vi.spyOn(database, method).mockRejectedValue(new Error('模拟数据库写入失败'))
  await session.append(frame(5))
  await expect(session.close()).rejects.toThrow('数据库写入失败')
  fault.mockRestore()
  await session.close(); await session.close()
  expect(session.failure()).toBeNull()
  expect(await archive.replay(scope.runId, scope, 5)).toMatchObject({ frameCount: 1, engineFrame: { frameId: 5 } })
  expect(await archive.load(scope.runId)).toMatchObject({ frameCount: 1 })
})

it('完整 TXT 的 1081 帧可停止保存、重复收尾并从数据库回放干扰和末帧', async () => {
  const { archive, path } = await setup(), session = await archive.begin(scope), digest = createHash('sha256')
  for (const raw of readMockFrames()) {
    const value = { ...adaptEngineFrameSnapshot(raw).data!, runId: scope.runId }
    await session.append(value); digest.update(`${JSON.stringify(value)}\n`)
  }
  // 独立进程强制 GC，重现 Node 22.14 在大归档遍历期间回收临时 Statement 的问题。
  await promisify(execFile)(execPath, ['--expose-gc', '--import', 'tsx', '--input-type=module', '-e', `
    import { Hash } from 'node:crypto';
    import { EngineFrameSqliteStorage } from './server/local/engine-frame-sqlite.ts';
    const database = new EngineFrameSqliteStorage(${JSON.stringify(path)});
    const update = Hash.prototype.update; let calls = 0;
    Hash.prototype.update = function(...args) { if (++calls % 50 === 0) global.gc(); return Reflect.apply(update, this, args); };
    try { await database.complete(${JSON.stringify(scope)}, ${JSON.stringify(digest.digest('hex'))}, 1081); }
    finally { database.close(); }
  `])
  await session.close(); await session.close()
  const end = (await archive.replay(scope.runId, scope, 5400))!
  expect(end).toMatchObject({ frameCount: 1081, engineFrame: { frameId: 5400 }, historyTruncated: false })
  expect(end.engineEvents).toHaveLength(125)
  expect(end.engineSwitches).toHaveLength(8)
  expect((await archive.replay(scope.runId, scope, 1820))!.engineFrame!.jammers[0]).toMatchObject({ powerW: 200, rangeM: 18520 })
  expect((await archive.load(scope.runId))!.segmentRows).toHaveLength(5730)
}, 30000)

it('数据库锁占用时写入失败可以重试，不把未保存帧标成已完成', async () => {
  const { archive, path } = await setup(), session = await archive.begin(scope)
  const locked = new DatabaseSync(path); locked.exec('BEGIN IMMEDIATE')
  try { await session.append(frame(5)); expect(session.failure()).not.toBeNull() }
  finally { locked.exec('ROLLBACK'); locked.close() }
  await session.close()
  expect(await archive.replay(scope.runId, scope, 5)).toMatchObject({ frameCount: 1 })
})

it('旧 JSONL 首次回放按完整摘要导入，重复读取不重复入库且源文件不变', async () => {
  const { root, archive } = await setup()
  const legacy = createEngineFrameArchive(join(root, 'frames'), () => scope.startedAt)
  const session = await legacy.begin(scope)
  const first = { ...adaptEngineFrameSnapshot({ ...alarmSample, frame_id: 5 }).data!, runId: scope.runId }
  await session.append(first); await session.append(frame(10)); await session.close()
  const summary = (await legacy.load(scope.runId))!, file = (await legacy.getFile(scope.runId, summary.sourceSha256))!
  const original = await readFile(file, 'utf8')
  expect(await archive.replay(scope.runId, scope, 4)).toMatchObject({ engineFrame: null, engineEvents: [], engineSwitches: [], engineAlarms: [] })
  const forward = (await archive.replay(scope.runId, scope, 10))!
  expect(forward.engineEvents.map((v: any) => v.event)).toEqual(first.events)
  expect(forward.engineSwitches.map((v: any) => v.route)).toEqual(first.routing.switches)
  expect(forward.engineAlarms.map((v: any) => v.alarm)).toEqual(first.routing.alarms)
  expect(await archive.replay(scope.runId, scope, 0)).toMatchObject({ engineFrame: null, engineEvents: [], engineSwitches: [], engineAlarms: [] })
  expect((await archive.replay(scope.runId, scope, 10))!.frameCount).toBe(2)
  expect(await readFile(file, 'utf8')).toBe(original)
})

it('旧归档校验失败整批回滚，修复源文件后可重新导入', async () => {
  const { root, archive, path } = await setup()
  const legacy = createEngineFrameArchive(join(root, 'frames'), () => scope.startedAt), session = await legacy.begin(scope)
  await session.append(frame(5)); await session.close()
  const summary = (await legacy.load(scope.runId))!, file = (await legacy.getFile(scope.runId, summary.sourceSha256))!
  const original = await readFile(file, 'utf8')
  await writeFile(file, `${JSON.stringify(frame(10))}\n`)
  await expect(archive.replay(scope.runId, scope, 10)).rejects.toThrow('摘要')
  const inspect = new DatabaseSync(path)
  try { expect(inspect.prepare('SELECT COUNT(*) AS n FROM engine_frames').get().n).toBe(0) } finally { inspect.close() }
  await writeFile(file, original)
  expect(await archive.replay(scope.runId, scope, 5)).toMatchObject({ frameCount: 1 })
})

it('超出页面上限的告警仅截取展示，数据库和完整帧保留全部记录', async () => {
  const { archive } = await setup(), session = await archive.begin(scope)
  const value = frame(5)
  value.routing.alarms = Array.from({ length: 205 }, (_, index) => ({ pathId: null, linkId: null, message: `告警 ${index}` }))
  await session.append(value); await session.close()
  const replay = (await archive.replay(scope.runId, scope, 5))!
  expect(replay.historyTruncated).toBe(true)
  expect(replay.engineAlarms).toHaveLength(200)
  expect(replay.engineAlarms[0]!.alarm.message).toBe('告警 5')
  expect(replay.engineAlarms.at(-1)!.alarm.message).toBe('告警 204')
  expect(replay.engineFrame!.routing.alarms).toHaveLength(205)
  expect((await archive.replay(scope.runId, scope, 0))!.engineAlarms).toEqual([])
})

it('回放 API 只读取授权结果所属运行，拒绝替换场景或运行参数', async () => {
  const { archive } = await setup(), session = await archive.begin(scope)
  await session.append(frame(5)); await session.close()
  const resultId = 'RESULT-11111111-1111-4111-8111-111111111111'
  const app = createMockServer({ port: 0, engineFrameArchive: archive,
    missionResults: { get: async (id: string) => id === resultId ? { record: { ...scope, resultId } } : null } as any })
  try {
    if (!app.httpServer.listening) await once(app.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${app.httpServer.address().port}`), route = `/api/v1/mission-results/${resultId}/engine-replay`
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }
    await api.get(`${route}?time=5`).set('Origin', headers.Origin).expect(403)
    expect((await api.get(`${route}?time=5`).set(headers).expect(200)).body.data).toMatchObject({ runId: scope.runId, scenarioId: scope.scenarioId, engineFrame: { frameId: 5 } })
    for (const query of ['time=-1', 'time=no', 'time=5&epoch=-1', 'time=5&runId=RUN-OTHER', 'time=5&scenarioId=SCN-B']) await api.get(`${route}?${query}`).set(headers).expect(400)
  } finally { await app.close() }
})

it('回放接口在 t=0 即返回整轮运行的关键事件时间轴索引（侦测、受扰、告警、切换）', async () => {
  const { archive } = await setup(), session = await archive.begin(scope)
  const detectFrame = frame(10)
  detectFrame.events = [
    { type: 'esm_info', pathId: '', uavNames: ['mission_uav_03'], jammerNames: ['jammer_station_01'], uavIds: [], jammerIds: [] },
    { type: 'into_jamm', pathId: '', uavNames: ['mission_uav_03'], jammerNames: ['jammer_station_01'], uavIds: [], jammerIds: [] },
  ]
  const switchFrame = { ...adaptEngineFrameSnapshot({ ...alarmSample, frame_id: 20 }).data!, runId: scope.runId }
  switchFrame.routing.alarms = [{ pathId: 'P1', linkId: 'L1', message: '微波受扰中断' }]
  await session.append(detectFrame)
  await session.append(switchFrame)
  await session.close()

  const atZero = (await archive.replay(scope.runId, scope, 0))!
  expect(atZero.engineFrame).toBeNull()
  expect(atZero.timelineMarkers).toEqual([
    expect.objectContaining({ kind: 'DETECTION', time: 10, label: '目标侦测', detail: '地面干扰站 1 → 无人节点 3' }),
    expect.objectContaining({ kind: 'JAMMING', time: 10, label: '进入干扰', detail: '地面干扰站 1 → 无人节点 3' }),
    expect.objectContaining({ kind: 'SWITCH', time: 20, label: '链路切换', detail: '切至 微波/数传（无人节点 2）' }),
    expect.objectContaining({ kind: 'ALARM', time: 20, label: '受扰告警', detail: '微波受扰中断' }),
  ])
})
