// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { LOCAL_REPORT } from '../fixtures/local-report'
import type { EngineFrameSnapshot } from '../../src/contracts/domain-models'

const { mkdir, mkdtemp, readdir, rm, writeFile } = await import('node:' + 'fs/promises')
const { tmpdir } = await import('node:' + 'os')
const { join } = await import('node:' + 'path')
const { once } = await import('node:' + 'events')
const { default: request } = await import('super' + 'test')
const { createMockServer } = await import('../../server/' + 'app.js')
const { LocalMissionResults } = await import('../../server/local/' + 'mission-results.js')
const { createEngineFrameArchive } = await import('../../server/local/' + 'engine-frame-archive.js')
const { EngineFrameSqliteStorage } = await import('../../server/local/' + 'engine-frame-sqlite.js')
const { AuthSqliteStorage } = await import('../../server/local/' + 'auth-sqlite.js')
const { AccessControlSqliteStorage } = await import('../../server/local/' + 'access-control-sqlite.js')

const tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

function makeResultId(suffix: string): string {
  return `RESULT-00000000-0000-4000-8000-${suffix.padStart(12, '0')}`
}

async function seedResultFiles(resultsDir: string, resultId: string, runId: string, completedAt: string) {
  const record = {
    resultId,
    scenarioId: 'SCN-001',
    scenarioName: `测试场景-${resultId.slice(-4)}`,
    revision: 1,
    startedAt: '2026-11-30T00:00:00.000Z',
    completedAt,
    runId,
    taskId: 'TASK-001',
  }
  const snapshot = {
    record,
    replay: {
      eventFile: LOCAL_REPORT.localEvidence.eventFile,
      positionFile: LOCAL_REPORT.localEvidence.positionFile,
      initial: {
        nodes: LOCAL_REPORT.localEvidence.nodes,
        connections: LOCAL_REPORT.localEvidence.connections,
        communicationSystems: [],
      },
      durationS: 10,
      points: [],
      events: [],
    },
    report: structuredClone(LOCAL_REPORT),
  }
  await writeFile(join(resultsDir, `${resultId}.json`), JSON.stringify(snapshot), 'utf8')
  await writeFile(join(resultsDir, `${resultId}.record.json`), JSON.stringify(record), 'utf8')
  await writeFile(join(resultsDir, `${resultId}.report-view.json`), JSON.stringify({ record, report: snapshot.report }), 'utf8')
  await writeFile(join(resultsDir, `${resultId}.report-index.json`), JSON.stringify({ version: 2, resultId }), 'utf8')
  await writeFile(join(resultsDir, `${resultId}.report-index.ndjson`), '', 'utf8')
  return record
}

function makeFrame(runId: string): EngineFrameSnapshot {
  return {
    kind: 'ENGINE_FRAME',
    runId,
    engineEpoch: 0,
    frameId: 0,
    simulationTime: 0,
    modelVersion: '1.0',
    modulation: 'QPSK',
    wallTimeMs: 0,
    links: [],
    jammers: [],
    pathQuality: [],
    initRouting: [],
    routing: { switches: [], alarms: [] },
    events: [],
  }
}

describe('运行结果删除与清理 API', () => {
  it('只读报告角色可以查看结果，不能删除或清空，结果文件保持不变', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-results-rbac-'))
    tempRoots.push(root)
    const password = 'Only-test-password-2026'
    const auth = new AuthSqliteStorage(join(root, 'auth.db'), password)
    const access = new AccessControlSqliteStorage(join(root, 'access.db'))
    auth.save({ userId: 'USR-RESULTS-READ', username: 'results-reader', role: 'OPERATOR', status: 'ACTIVE' }, password)
    expect(access.save({
      version: 2,
      profiles: [{ profileId: 'RESULTS-READ', name: '只读报告', baseRole: 'OPERATOR', permissions: ['BUSINESS_READ'], menuPaths: ['/reports'] }],
      assignments: [{ userId: 'USR-RESULTS-READ', profileId: 'RESULTS-READ' }],
    }, 1)).toBe(true)
    const resultsDir = join(root, 'results')
    await mkdir(resultsDir)
    const id = makeResultId('4')
    const record = await seedResultFiles(resultsDir, id, 'RUN-READ', '2026-11-30T01:00:00.000Z')
    const before = (await readdir(resultsDir)).sort()
    const results = new LocalMissionResults(resultsDir)
    const server = createMockServer({ port: 0, authStorage: auth, accessControlStorage: access, missionResults: results })
    try {
      if (!server.httpServer.listening) await once(server.httpServer, 'listening')
      const api = request(server.httpServer)
      const origin = { Origin: 'http://127.0.0.1:5173' }
      const login = await api.post('/api/v1/auth/login').set(origin).send({ username: 'results-reader', passwordFixture: password }).expect(200)
      const headers = { ...origin, Cookie: login.headers['set-cookie'][0].split(';')[0] }
      expect((await api.get('/api/v1/mission-results').set(headers).expect(200)).body.data).toEqual([record])
      await api.delete('/api/v1/mission-results/' + id).set(headers).expect(403)
      await api.post('/api/v1/mission-results/cleanup').set(headers).send({ clearAll: true }).expect(403)
      expect(await results.list()).toEqual([record])
      expect((await readdir(resultsDir)).sort()).toEqual(before)
    } finally {
      await server.close()
      auth.close()
      access.close()
    }
  })

  it('支持单条删除与批量清空，同步清理关联的引擎帧目录与 SQLite 历史记录，保留仍被引用的 runId', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-results-cleanup-'))
    tempRoots.push(root)
    const resultsDir = join(root, 'results')
    const framesDir = join(root, 'engine-frames')
    const db = new EngineFrameSqliteStorage(join(root, 'engine-frames.db'))
    const archive = createEngineFrameArchive(framesDir, () => '2026-11-30T00:00:00Z', { database: db })
    const results = new LocalMissionResults(resultsDir)

    // 确保目录存在并写入 3 条结果（前两条共享 RUN-SHARED，第三条独占 RUN-SINGLE）
    await results.list()
    await mkdir(resultsDir, { recursive: true })
    const id1 = makeResultId('1')
    const id2 = makeResultId('2')
    const id3 = makeResultId('3')
    await seedResultFiles(resultsDir, id1, 'RUN-SHARED', '2026-11-30T01:00:00.000Z')
    await seedResultFiles(resultsDir, id2, 'RUN-SHARED', '2026-11-30T02:00:00.000Z')
    await seedResultFiles(resultsDir, id3, 'RUN-SINGLE', '2026-11-30T03:00:00.000Z')

    for (const runId of ['RUN-SHARED', 'RUN-SINGLE']) {
      const scope = { taskId: 'TASK-001', runId, scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-30T00:00:00.000Z' }
      const session = await archive.begin(scope)
      await session.append(makeFrame(runId))
      await session.close()
    }

    const server = createMockServer({ port: 0, missionResults: results, engineFrameArchive: archive })
    try {
      if (!server.httpServer.listening) await once(server.httpServer, 'listening')
      const addr = server.httpServer.address()
      const api = request(`http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`)
      const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }

      // 1. 删除 id1：共享的 RUN-SHARED 不应被误删
      const del1 = await api.delete(`/api/v1/mission-results/${id1}`).set(headers).expect(200)
      expect(del1.body.data).toEqual({ deletedIds: [id1], deletedCount: 1 })
      expect(await readdir(framesDir)).toEqual(expect.arrayContaining(['RUN-SHARED', 'RUN-SINGLE']))

      // 2. 删除不存在的结果返回 404，非法 ID 返回 400
      await api.delete(`/api/v1/mission-results/${id1}`).set(headers).expect(404)
      await api.delete('/api/v1/mission-results/INVALID-ID').set(headers).expect(400)

      // 3. 批量删除 id3：独占的 RUN-SINGLE 目录与 SQLite 记录同步清理
      const del3 = await api.post('/api/v1/mission-results/cleanup').set(headers).send({ resultIds: [id3] }).expect(200)
      expect(del3.body.data).toEqual({ deletedIds: [id3], deletedCount: 1, skippedActiveIds: [] })
      expect(await readdir(framesDir)).toEqual(['RUN-SHARED'])
      expect(await archive.load('RUN-SINGLE')).toBeNull()

      // 4. 清空全部（剩余 id2）：RUN-SHARED 也释放并清理
      const clearAll = await api.post('/api/v1/mission-results/cleanup').set(headers).send({ clearAll: true }).expect(200)
      expect(clearAll.body.data).toEqual({ deletedIds: [id2], deletedCount: 1, skippedActiveIds: [] })
      expect(await results.list()).toEqual([])
      expect(await readdir(resultsDir)).toEqual([])
      expect(await readdir(framesDir)).toEqual([])

      // 5. 非法请求体返回 422
      await api.post('/api/v1/mission-results/cleanup').set(headers).send({ resultIds: [] }).expect(422)
    } finally {
      await server.close()
      db.close()
    }
  })
})
