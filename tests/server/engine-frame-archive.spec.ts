// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import sample from '../fixtures/engine-frame/params_check.json'
import newSample from '../fixtures/engine-frame/websocket-new/fream_chenge2.json'
import { LOCAL_REPORT } from '../fixtures/local-report'
import { LOCAL_REPORT_TRENDS_ACCEPT } from '../../src/features/reports/local-report'
import { adaptEngineFrameSnapshot } from '../../src/features/data-exchange/engine-frame-snapshot'
const { mkdtemp, rm, mkdir, readdir, open } = await import('node:' + 'fs/promises')
const { readFile, writeFile } = await import('node:' + 'fs/promises')
const { tmpdir } = await import('node:' + 'os')
const { join } = await import('node:' + 'path')
const { createEngineFrameArchive } = await import('../../server/local/' + 'engine-frame-archive.js')
const { createMockServer } = await import('../../server/' + 'app.js')
const { default: request } = await import('super' + 'test')
const { once } = await import('node:' + 'events')

const roots: string[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))) })

function frame(frameId: number) {
  const parsed = adaptEngineFrameSnapshot({ ...sample, frame_id: frameId, sim_time_s: undefined })
  if (!parsed.data) throw new Error('fixture invalid')
  return { ...parsed.data, runId: 'RUN-ARCHIVE', engineEpoch: 0 }
}

describe('引擎帧可靠归档', () => {
  it.each([['current.json', 2], ['csv/current.json', 2], ['csv/current.json', 0]] as const)('发布 %s 失败保留 %s 帧，再次关闭可完成保存且不重复', async (pointer, count) => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-retry-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-10T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-10T00:00:00Z' }
    const session = await archive.begin(scope)
    for (let i = 1; i <= count; i++) await session.append(frame(i * 5))
    const blocked = join(root, scope.runId, pointer)
    await mkdir(blocked)
    await expect(session.close()).rejects.toThrow()
    const files = await readdir(join(root, scope.runId))
    const raw = files.find((name: string) => name.endsWith('.jsonl') || name.endsWith('.pending'))!
    expect((await readFile(join(root, scope.runId, raw), 'utf8')).trim().split('\n').filter(Boolean)).toHaveLength(count)
    await rm(blocked, { recursive: true })
    await Promise.all([session.close(), session.close()])
    expect(session.failure()).toBeNull()
    expect(await archive.load(scope.runId)).toMatchObject({ frameCount: count, firstSimulationTime: count ? 5 : null, lastSimulationTime: count ? 10 : null })
    expect(await archive.finalizeCsv(scope.runId, scope, {})).not.toBeNull()
  })

  it('半帧写盘失败保留待写帧，停止重试覆盖半行并验证完整摘要', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-retry-')); roots.push(root)
    const probe = await open(join(root, 'probe'), 'wx'), prototype = Object.getPrototypeOf(probe)
    await probe.close()
    const original = prototype.write
    let calls = 0
    const write = vi.spyOn(prototype, 'write').mockImplementation(async function (this: any, ...args: any[]) {
      if (calls++ === 0) return original.call(this, args[0], args[1], 17, args[3])
      throw new Error('模拟磁盘暂不可用')
    })
    const archive = createEngineFrameArchive(root, () => '2026-11-10T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-10T00:00:00Z' })
    await session.append(frame(5))
    await expect(session.close()).rejects.toThrow('模拟磁盘暂不可用')
    write.mockRestore()
    await session.close()
    const saved = (await archive.load('RUN-ARCHIVE'))!
    expect(saved.frameCount).toBe(1)
    expect(JSON.parse((await readFile((await archive.getFile('RUN-ARCHIVE', saved.sourceSha256))!, 'utf8')).trim())).toEqual(frame(5))
  })

  it('刷盘失败保留文件句柄和全部帧，恢复后重复停止不重复记录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-sync-')); roots.push(root)
    const probe = await open(join(root, 'probe'), 'wx'), prototype = Object.getPrototypeOf(probe)
    await probe.close()
    const archive = createEngineFrameArchive(root, () => '2026-11-10T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-10T00:00:00Z' })
    await session.append(frame(5))
    const sync = vi.spyOn(prototype, 'sync').mockRejectedValue(new Error('模拟刷盘失败'))
    await expect(session.close()).rejects.toThrow('模拟刷盘失败')
    sync.mockRestore()
    await session.close(); await session.close()
    expect(await archive.load('RUN-ARCHIVE')).toMatchObject({ frameCount: 1 })
  })

  it('连续 CSV 写入失败后从完整 JSONL 重建，保留每一行且不重复', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-csv-retry-')); roots.push(root)
    const probe = await open(join(root, 'probe'), 'wx'), prototype = Object.getPrototypeOf(probe)
    await probe.close()
    const original = prototype.write
    const write = vi.spyOn(prototype, 'write').mockImplementation(async function (this: any, ...args: any[]) {
      if (args[0].toString().startsWith('TASK-001,1.1,')) throw new Error('模拟 CSV 写盘失败')
      return original.apply(this, args)
    })
    const archive = createEngineFrameArchive(root, () => '2026-11-10T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-10T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const received = frame(5), link = received.links[0]!
    Object.assign(link, { linkIds: ['L-1'], sourcePlatformId: 'A', targetPlatformId: 'B', status: 'UP' })
    Object.assign(link.quality, { gxbDb: 2, ber: 0.01, rxPowerDbm: -80 })
    await session.append(received)
    expect(session.failure()?.message).toContain('CSV 写盘失败')
    await expect(session.close()).rejects.toThrow('CSV 写盘失败')
    write.mockRestore()
    await session.close()
    expect(await archive.load(scope.runId)).toMatchObject({ frameCount: 1 })
    const csv = (await archive.finalizeCsv(scope.runId, scope, {}))!
    expect(csv.files.find((file: { fileName: string }) => file.fileName === 'link_state.csv')).toMatchObject({ rowCount: 1 })
    expect(await archive.getCsvFile(scope.runId, csv.sourceSha256, 'link_state.csv')).toBeTruthy()
  })

  it('新协议秒值、新增原始指标往返归档不丢失，不伪造缺测 CSV', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-09T00:00:00Z')
    const received = { ...adaptEngineFrameSnapshot(newSample).data!, runId: 'RUN-ARCHIVE' }
    received.links[0]!.linkIds = ['L-1']
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-09T00:00:00Z' },
      { 'L-1': { type: 'MICROWAVE', sourcePlatformId: received.links[0]!.sourcePlatformId!, targetPlatformId: received.links[0]!.targetPlatformId! } })
    session.append(received); await session.close()
    const summary = (await archive.load('RUN-ARCHIVE', undefined, { start: 375, end: 376 }))!
    expect(summary.segmentRows).toHaveLength(5)
    expect(summary.segmentRows[0]).toMatchObject({ simulationTime: 375, segment: {
      losses: { rainDb: newSample.link_calc.links[0]!.losses.atten_rain_db, totalDb: newSample.link_calc.links[0]!.losses.total_composite_db },
      quality: { delay: newSample.link_calc.links[0]!.quality.delay, rxPowerDbm: null }, inputTrace: { frequencyGHz: 8.2 } } })
    const path = (await archive.getFile('RUN-ARCHIVE', summary.sourceSha256))!
    const restored = JSON.parse((await readFile(path, 'utf8')).trim())
    expect(restored).toEqual(received)
    const csv = await archive.finalizeCsv('RUN-ARCHIVE', { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-09T00:00:00Z' }, {})
    expect(csv?.files).toEqual(expect.arrayContaining([expect.objectContaining({ fileName: 'link_state.csv', rowCount: received.links.length, skippedCount: 0 }), expect.objectContaining({ fileName: 'link_loss.csv', rowCount: received.links.length, skippedCount: 0 })]))
    expect(csv?.missing.map((item: { fileName: string }) => item.fileName)).toEqual(expect.arrayContaining(['link_quality.csv']))
  })
  it('按轮次和帧号去重，结束后发布带来源摘要的可验证真实段记录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    session.append(frame(1)); session.append(frame(1)); session.append(frame(2))
    await Promise.all([session.close(), session.close()])
    const stored = await archive.load('RUN-ARCHIVE')
    expect(stored?.frameCount).toBe(2)
    expect(stored?.segmentRows).toHaveLength(frame(1).links.length * 2)
    expect(stored?.segmentRows[0]).toMatchObject({ engineEpoch: 0, frameId: 1, simulationTime: 1 })
    expect(stored?.missingFieldNames).toContain('snrDb')
    expect(stored?.sourceSha256).toMatch(/^[a-f0-9]{64}$/)
  })
  it('拒绝错误运行归属并把失败暴露给结束路径', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    session.append({ ...frame(1), runId: 'RUN-OTHER' })
    expect(session.failure()?.message).toContain('作用域')
    await expect(session.close()).rejects.toThrow('作用域')
    expect(await archive.load('RUN-ARCHIVE')).toBeNull()
  })
  it('兼容缺少冻结绑定的历史清单：仍可展示和下载原始归档，但不猜测单段汇总', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    session.append(frame(1)); await session.close()
    const pointerPath = join(root, 'RUN-ARCHIVE', 'current.json')
    const legacy = JSON.parse(await readFile(pointerPath, 'utf8')) as Record<string, unknown>
    delete legacy.linkBindings; await writeFile(pointerPath, JSON.stringify(legacy), 'utf8')
    const loaded = await archive.load('RUN-ARCHIVE', scope)
    expect(loaded?.frameCount).toBe(1)
    expect(await archive.getFile('RUN-ARCHIVE', loaded!.sourceSha256)).toMatch(/\.jsonl$/)
    await expect(archive.aggregate('RUN-ARCHIVE', scope, {})).resolves.toMatchObject({ uniqueSingleSegmentCount: 0 })
  })
  it('明细超过上限时保留可下载完整 JSONL，尾段时间筛选在上限前生效', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const firstFrame = frame(1)
    const rowsPerFrame = firstFrame.links.length + firstFrame.routing.switches.length + firstFrame.events.length
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z', { maxReportRows: rowsPerFrame })
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' })
    session.append(frame(1)); session.append(frame(2)); await session.close()
    const full = await archive.load('RUN-ARCHIVE')
    expect(full?.detailTruncated).toBe(true)
    expect(full?.retainedDetailRows).toBe(rowsPerFrame)
    const tail = await archive.load('RUN-ARCHIVE', undefined, { start: 2, end: 2 })
    expect(tail?.detailTruncated).toBeUndefined()
    expect(tail?.segmentRows.every((row: { simulationTime: number }) => row.simulationTime === 2)).toBe(true)
    expect(await archive.getFile('RUN-ARCHIVE', full!.sourceSha256)).toMatch(/\.jsonl$/)
  })
  it('只允许报告读取权限按结果编号和来源摘要下载完整引擎 JSONL', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' })
    session.append(frame(1)); await session.close()
    const summary = (await archive.load('RUN-ARCHIVE'))!
    const resultId = 'RESULT-11111111-1111-4111-8111-111111111111'
    const server = createMockServer({ port: 0, engineFrameArchive: archive, missionResults: { get: async (id: string) => id === resultId ? { record: { resultId, runId: 'RUN-ARCHIVE' } } : null, list: async () => [] } as any })
    try {
      if (!server.httpServer.listening) await once(server.httpServer, 'listening')
      const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
      await api.get(`/api/v1/mission-results/${resultId}/engine-frames/${summary.sourceSha256}`).set('Origin', 'http://127.0.0.1:5173').expect(403)
      const ok = await api.get(`/api/v1/mission-results/${resultId}/engine-frames/${summary.sourceSha256}`).set({ Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }).expect(200)
      expect(ok.headers['access-control-expose-headers']).toContain('Content-Disposition')
      expect(ok.headers['content-disposition']).toContain(`${summary.sourceSha256}.jsonl`)
      expect(ok.body.toString('utf8')).toContain('ENGINE_FRAME')
      await api.get(`/api/v1/mission-results/${resultId}/engine-frames/${'b'.repeat(64)}`).set({ Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }).expect(404)
    } finally { await server.close() }
  })
  it('按文件独立生成状态和损耗 CSV，质量/切换/事件缺字段明确标记而非用 SNR 阻塞全部', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const session = await archive.begin({ taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const received = frame(1); received.links[0]!.linkIds = ['L-1']; received.links[0]!.sourcePlatformId = 'A'; received.links[0]!.targetPlatformId = 'B'; received.links[0]!.status = 'UP'; received.links[0]!.quality.gxbDb = 2; received.links[0]!.quality.ber = 0.01; received.links[0]!.quality.rxPowerDbm = -80
    received.links[0]!.losses = { freeSpaceDb: 1, seaMultipathDb: 2, atmosphericDb: 3, cloudRainDb: 4, jammingDb: 5, totalDb: 15, rainDb: null, cloudDb: null }
    session.append(received); await session.close()
    const evidence = await archive.finalizeCsv('RUN-ARCHIVE', { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    expect(evidence?.files.map((file: { fileName: string }) => file.fileName)).toEqual(expect.arrayContaining(['link_state.csv', 'link_loss.csv']))
    expect(evidence?.missing.map((file: { fileName: string }) => file.fileName)).toEqual(expect.arrayContaining(['link_quality.csv', 'events.csv']))
    expect(await archive.getCsvFile('RUN-ARCHIVE', evidence!.sourceSha256, 'link_state.csv')).toMatch(/link_state\.csv$/)
    expect(await archive.aggregate('RUN-ARCHIVE', { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })).toMatchObject({ uniqueSingleSegmentCount: 1, averageGxbDb: 2, averageBer: 0.01, missing: ['connectivityDurationS', 'interferenceDurationS'] })
  })
  it('逐帧连续追加时保留 dBW 到 dBm 的明确换算，并将混合有效/缺项帧标为部分覆盖', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const valid = frame(1); valid.links[0]!.linkIds = ['L-1']; valid.links[0]!.sourcePlatformId = 'A'; valid.links[0]!.targetPlatformId = 'B'; valid.links[0]!.status = 'UP'
    valid.links[0]!.quality = { ...valid.links[0]!.quality, gxbDb: 2, ber: 0.01, rxPowerDbm: null, rxPowerDbw: -110 }
    valid.links[0]!.losses = { freeSpaceDb: 1, seaMultipathDb: 2, atmosphericDb: 3, cloudRainDb: 4, jammingDb: 5, totalDb: 15 }
    const incomplete = structuredClone(valid); incomplete.frameId = 2; incomplete.simulationTime = 2; incomplete.links[0]!.quality.gxbDb = null
    session.append(valid); session.append(incomplete); await session.close()
    const evidence = await archive.finalizeCsv('RUN-ARCHIVE', scope, {})
    const state = evidence!.files.find((file: { fileName: string }) => file.fileName === 'link_state.csv')!
    expect(state).toMatchObject({ status: 'PARTIAL', rowCount: 2, skippedCount: 0 })
    const path = await archive.getCsvFile('RUN-ARCHIVE', evidence!.sourceSha256, 'link_state.csv')
    expect(await readFile(path!, 'utf8')).toContain(',-80\r\n')
  })
  it('下载前流式校验已发布 CSV 的摘要和行数，截断文件不被当作完整证据', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const received = frame(1); received.links[0]!.linkIds = ['L-1']; received.links[0]!.sourcePlatformId = 'A'; received.links[0]!.targetPlatformId = 'B'; received.links[0]!.status = 'UP'; received.links[0]!.quality = { ...received.links[0]!.quality, gxbDb: 2, ber: 0.01, rxPowerDbm: -80 }; received.links[0]!.losses = { freeSpaceDb: 1, seaMultipathDb: 2, atmosphericDb: 3, cloudRainDb: 4, jammingDb: 5, totalDb: 15 }
    session.append(received); await session.close()
    const evidence = (await archive.finalizeCsv('RUN-ARCHIVE', scope, {}))!
    const path = (await archive.getCsvFile('RUN-ARCHIVE', evidence.sourceSha256, 'link_state.csv'))!
    await writeFile(path, 'task_id,SchemaVersion,Time,SourcePlatform,DestPlatform,LinkType,LinkStatus,GXB,BER,ReceivedPower\r\n', 'utf8')
    expect(await archive.getCsvFile('RUN-ARCHIVE', evidence.sourceSha256, 'link_state.csv')).toBeNull()
  })
  it('按连续引擎帧计算平均连通时长和干扰持续时长，单帧不推算', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const first = frame(5), second = frame(10)
    for (const item of [first, second]) {
      Object.assign(item.links[0]!, { linkIds: ['L-1'], sourcePlatformId: 'A', targetPlatformId: 'B', status: 'UP' })
      item.jammers.forEach(jammer => { jammer.deviceStatus = 'ON' })
    }
    session.append(first); session.append(second); await session.close()
    await expect(archive.aggregate('RUN-ARCHIVE', scope, {}, { start: 5, end: 10 })).resolves.toMatchObject({
      averageConnectedDurationS: 5, jammingDurationS: 5, missing: [],
    })
    await expect(archive.aggregate('RUN-ARCHIVE', scope, {}, { start: 5, end: 5 })).resolves.toMatchObject({
      missing: ['connectivityDurationS', 'interferenceDurationS'],
    })
    await expect(archive.loadWithAggregate!(scope.runId, scope, { start: 6, end: 9 })).resolves.toMatchObject({
      summary: { segmentRows: [] },
      aggregate: {
        averageConnectedDurationS: 3, jammingDurationS: 3,
        jammingDurationTrend: [{ time: 6, value: 0 }, { time: 9, value: 3 }], missing: ['switchCount'],
      },
    })
  })

  it('节点和链路时长只用所选范围的归档证据，区分明确为零与未记录', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, {
      'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', relayPlatformId: 'B', targetPlatformId: 'C' },
      'L-2': { type: 'MICROWAVE', sourcePlatformId: 'D', targetPlatformId: 'E' },
    })
    for (const time of [5, 10]) {
      const item = frame(time)
      const segment = item.links[0]!
      const jammer = item.jammers[0]!
      const noTrace = { ...segment.inputTrace, jammers: [] }
      item.links = [
        { ...segment, linkId: 'SEG-1', linkIds: ['L-1'], sourcePlatformId: 'A', targetPlatformId: 'B', status: 'UP',
          inputTrace: { ...noTrace, jammers: [{ platformId: 'A', jammerName: null, distanceM: null, eirpDbw: null, lossDb: null }] } },
        { ...segment, linkId: 'SEG-2', linkIds: ['L-1'], sourcePlatformId: 'B', targetPlatformId: 'C', status: 'DOWN', inputTrace: noTrace },
        { ...segment, linkId: 'SEG-3', linkIds: ['L-2'], sourcePlatformId: 'D', targetPlatformId: 'E', status: 'UP', inputTrace: noTrace },
      ]
      item.jammers = [
        { ...jammer, platformId: 'A', deviceStatus: 'OFF' },
        { ...jammer, platformId: 'Z', deviceStatus: 'ON' },
      ]
      await session.append(item)
    }
    await session.close()

    const timeRange = { start: 5, end: 10 }
    await expect(archive.aggregate(scope.runId, scope, {}, timeRange)).resolves.toMatchObject({
      averageConnectedDurationS: 2.5, jammingDurationS: 5, missing: [],
    })
    await expect(archive.loadWithAggregate!(scope.runId, scope, { ...timeRange, nodeId: 'A' })).resolves.toMatchObject({
      aggregate: { averageConnectedDurationS: 0, jammingDurationS: 0, missing: [] },
    })
    await expect(archive.aggregate(scope.runId, scope, {}, { ...timeRange, linkId: 'L-1' })).resolves.toMatchObject({
      averageConnectedDurationS: 0, jammingDurationS: 0, missing: [],
    })
    const unassociated = await archive.aggregate(scope.runId, scope, {}, { ...timeRange, linkId: 'L-2' })
    expect(unassociated).toMatchObject({ averageConnectedDurationS: 5, missing: ['interferenceDurationS'] })
    expect(unassociated).not.toHaveProperty('jammingDurationS')
    const noMatch = await archive.aggregate(scope.runId, scope, {}, { ...timeRange, nodeId: 'F' })
    expect(noMatch).toMatchObject({ missing: ['connectivityDurationS', 'interferenceDurationS', 'switchCount'] })
    expect(noMatch).not.toHaveProperty('averageConnectedDurationS')
    expect(noMatch).not.toHaveProperty('jammingDurationS')
    const jammerOnly = await archive.aggregate(scope.runId, scope, {}, { ...timeRange, nodeId: 'Z' })
    expect(jammerOnly).toMatchObject({ jammingDurationS: 5, missing: ['connectivityDurationS', 'switchCount'] })
    expect(jammerOnly).not.toHaveProperty('switchCountTrend')
    await expect(archive.aggregate(scope.runId, scope, {}, { ...timeRange, nodeId: 'B' })).resolves.toMatchObject({
      averageConnectedDurationS: 0, jammingDurationS: 0, switchCount: 0, missing: [],
    })
  })

  it('累计曲线使用实际归档时刻，保持缺测断点并与当前范围统计一致', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-trends-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope)
    const selectedSwitch = {
      pathId: 'P-A', direction: 'FORWARD' as const, sourceName: null, targetName: null,
      sourcePlatformId: 'A', targetPlatformId: 'B', transTypes: [], nodes: [], oldPathId: null, oldNodes: [],
      reasons: [{ linkId: 'L-A', reasons: [] }],
    }
    for (const [time, status] of [[5, 'ON'], [10, 'OFF'], [15, null], [20, 'ON'], [30, 'OFF'], [35, 'ON'], [40, 'OFF'], [45, 'OFF'], [50, 'OFF']] as const) {
      const item = frame(time)
      item.links = []
      item.jammers = [{ ...item.jammers[0]!, platformId: 'A', deviceStatus: status }]
      item.routing.switches = time === 10
        ? [selectedSwitch, { ...selectedSwitch, pathId: 'P-B', sourcePlatformId: 'C', reasons: [{ linkId: 'L-B', reasons: [] }] }]
        : time === 35 ? [selectedSwitch] : []
      await session.append(item)
    }
    await session.close()

    await expect(archive.aggregate(scope.runId, scope, {}, { start: 5, end: 40, nodeId: 'A' })).resolves.toMatchObject({
      switchCount: 2, jammingDurationS: 10,
      switchCountTrend: [{ time: 5, value: 0 }, { time: 10, value: 1 }, { time: 35, value: 2 }, { time: 40, value: 2 }],
      jammingDurationTrend: [
        { time: 5, value: 0 }, { time: 10, value: 5 }, { time: 15, value: 5 },
        { time: 30, value: 5, breakBefore: true }, { time: 35, value: 5 }, { time: 40, value: 10 },
      ],
    })
    await expect(archive.aggregate(scope.runId, scope, {}, { start: 5, end: 40 })).resolves.toMatchObject({
      switchCount: 3,
      switchCountTrend: [{ time: 5, value: 0 }, { time: 10, value: 2 }, { time: 35, value: 3 }, { time: 40, value: 3 }],
    })
    const single = await archive.aggregate(scope.runId, scope, {}, { start: 5, end: 10, includeEnd: false })
    expect(single?.switchCountTrend).toEqual([{ time: 5, value: 0 }])
    expect(single?.jammingDurationTrend).toEqual([{ time: 5, value: 0 }, { time: 10, value: 5 }])
    const unknown = await archive.aggregate(scope.runId, scope, {}, { start: 15, end: 20 })
    expect(unknown?.missing).toContain('interferenceDurationS')
    expect(unknown).not.toHaveProperty('jammingDurationS')
    expect(unknown).not.toHaveProperty('jammingDurationTrend')
    await expect(archive.aggregate(scope.runId, scope, {}, { start: 40, end: 50 })).resolves.toMatchObject({
      switchCountTrend: [{ time: 40, value: 0 }, { time: 50, value: 0 }],
      jammingDurationS: 0, jammingDurationTrend: [{ time: 40, value: 0 }, { time: 50, value: 0 }],
    })
    const empty = await archive.aggregate(scope.runId, scope, {}, { start: 51, end: 60 })
    expect(empty).not.toHaveProperty('switchCountTrend')
    expect(empty).not.toHaveProperty('jammingDurationTrend')
  })

  it('引擎轮次变化时，即使时刻和帧号相邻也不累计跨轮间隔', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-epoch-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope)
    await session.append(frame(5))
    await session.append({ ...frame(10), engineEpoch: 1 })
    await session.close()
    const result = await archive.aggregate(scope.runId, scope, {}, { start: 5, end: 10 })
    expect(result?.missing).toEqual(['connectivityDurationS', 'interferenceDurationS'])
    expect(result).not.toHaveProperty('jammingDurationTrend')
  })

  it('多段或链路错误不冒充唯一逻辑链路，并按完整归档的筛选范围计算汇总', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z', { maxReportRows: 1 })
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const first = frame(1); first.links[0]!.linkIds = ['L-1']; first.links[0]!.sourcePlatformId = 'A'; first.links[0]!.targetPlatformId = 'B'; first.links[0]!.status = 'UP'; first.links[0]!.quality = { ...first.links[0]!.quality, gxbDb: 1, ber: 0.1, rxPowerDbm: -80 }
    const duplicate = structuredClone(first.links[0]!); duplicate.linkId = 'SEG-OTHER'; first.links.push(duplicate)
    const second = frame(2); second.links[0]!.linkIds = ['L-1']; second.links[0]!.sourcePlatformId = 'A'; second.links[0]!.targetPlatformId = 'B'; second.links[0]!.status = 'UP'; second.links[0]!.quality = { ...second.links[0]!.quality, gxbDb: 3, ber: 0.03, rxPowerDbm: -70 }
    session.append(first); session.append(second); await session.close()
    const evidence = await archive.finalizeCsv('RUN-ARCHIVE', scope, {})
    expect(evidence!.files.find((file: { fileName: string }) => file.fileName === 'link_state.csv')).toMatchObject({ status: 'PARTIAL', rowCount: 3 })
    await expect(archive.aggregate('RUN-ARCHIVE', scope, {}, { start: 1, end: 1, linkId: 'L-1' })).resolves.toMatchObject({ uniqueSingleSegmentCount: 0 })
    await expect(archive.aggregate('RUN-ARCHIVE', scope, {}, { start: 2, end: 2, linkId: 'L-1' })).resolves.toMatchObject({ uniqueSingleSegmentCount: 1, averageGxbDb: 3, averageBer: 0.03 })
  })
  it('结果读取挂接冻结归档的聚合与连续 CSV，并仅向报告读取权限开放 CSV 下载', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-archive-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const received = frame(1); received.links[0]!.linkIds = ['L-1']; received.links[0]!.sourcePlatformId = 'A'; received.links[0]!.targetPlatformId = 'B'; received.links[0]!.status = 'UP'; received.links[0]!.quality.gxbDb = 2; received.links[0]!.quality.ber = 0.01; received.links[0]!.quality.rxPowerDbm = -80
    received.links[0]!.losses = { freeSpaceDb: 1, seaMultipathDb: 2, atmosphericDb: 3, cloudRainDb: 4, jammingDb: 5, totalDb: 15 }
    session.append(received); await session.close()
    const resultId = 'RESULT-11111111-1111-4111-8111-111111111111'
    const snapshot = { record: { resultId, ...scope, scenarioName: '引擎归档验证', completedAt: '2026-11-07T00:01:00Z' }, report: structuredClone(LOCAL_REPORT) }
    const server = createMockServer({ port: 0, engineFrameArchive: archive, missionResults: { get: async (id: string) => id === resultId ? snapshot : null, list: async () => [] } as any })
    try {
      if (!server.httpServer.listening) await once(server.httpServer, 'listening')
      const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
      const result = await api.get(`/api/v1/mission-results/${resultId}`).set({ Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }).expect(200)
      expect(result.body.data.report.localEvidence.engineFrameArchive.aggregate).toMatchObject({ uniqueSingleSegmentCount: 1, averageGxbDb: 2, averageBer: 0.01 })
      expect(result.body.data.report.localEvidence.engineCsv.files).toEqual(expect.arrayContaining([expect.objectContaining({ fileName: 'link_state.csv', status: 'COMPLETE', skippedCount: 0 })]))
      await api.get(`/api/v1/mission-results/${resultId}/engine-csv/link_state.csv`).set('Origin', 'http://127.0.0.1:5173').expect(403)
      const csv = await api.get(`/api/v1/mission-results/${resultId}/engine-csv/link_state.csv`).set({ Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }).expect(200)
      expect(csv.headers['access-control-expose-headers']).toContain('Content-Disposition')
      expect(csv.headers['content-disposition']).toContain('link_state.csv')
      expect(csv.text).toContain('task_id')
      await api.get(`/api/v1/mission-results/${resultId}/engine-csv/other.csv`).set({ Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }).expect(400)
    } finally { await server.close() }
  })

  it('单遍 loadWithAggregate 与分步结果一致并预热原生统计；超 500 段在报告视图延迟返回，includeEngineSegments=1 可按需取回', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-defer-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-07T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-07T00:00:00Z' }
    const session = await archive.begin(scope, { 'L-1': { type: 'MICROWAVE', sourcePlatformId: 'A', targetPlatformId: 'B' } })
    const template = frame(1)
    const extraLinks = Array.from({ length: 6 }, (_, idx) => ({ ...structuredClone(template.links[0]!), linkId: `SEG-${idx}` }))
    for (let i = 1; i <= 100; i += 1) {
      const f = frame(i)
      f.links = structuredClone(extraLinks)
      f.jammers = [{ ...f.jammers[0]!, deviceStatus: 'OFF' }]
      if (i === 1) {
        f.links[0]!.linkIds = ['L-1']; f.links[0]!.sourcePlatformId = 'A'; f.links[0]!.targetPlatformId = 'B'
        f.links[0]!.quality.gxbDb = 4; f.links[0]!.quality.ber = 0.02
      }
      await session.append(f)
    }
    await session.close()
    const summaryOnly = await archive.load(scope.runId, scope)
    const aggregateOnly = await archive.aggregate(scope.runId, scope, {})
    const combined = (await archive.loadWithAggregate!(scope.runId, scope))!
    expect(combined.summary).toEqual(summaryOnly)
    expect(combined.aggregate).toEqual(aggregateOnly)
    expect(await archive.queryCounts(scope.runId, scope)).toMatchObject({ segments: 600 })
    expect((await archive.querySeriesCatalog(scope.runId, scope))!.length).toBeGreaterThan(0)

    const resultId = 'RESULT-11111111-1111-4111-8111-111111111111'
    const baseReport = structuredClone(LOCAL_REPORT)
    baseReport.localEvidence!.startTimeS = 0; baseReport.localEvidence!.endTimeS = 200
    const snapshot = { record: { resultId, ...scope, scenarioName: '延迟段测试', completedAt: '2026-11-07T00:05:00Z' }, report: baseReport }
    const filterStub = async () => ({ report: structuredClone(baseReport), filter: {}, timeline: [], timelineTotal: 0, stages: [], links: [] })
    const server = createMockServer({ port: 0, engineFrameArchive: archive,
      missionResults: { get: async (id: string) => id === resultId ? snapshot : null, list: async () => [], filter: filterStub } as any })
    try {
      if (!server.httpServer.listening) await once(server.httpServer, 'listening')
      const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
      const authHeaders = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }
      const deferred = await api.get(`/api/v1/mission-results/${resultId}`).set({ ...authHeaders, 'X-Mission-Result-View': 'report' }).expect(200)
      expect(deferred.body.data.report.localEvidence.engineFrameArchive.detailDeferred).toBe(true)
      expect(deferred.body.data.report.localEvidence.engineFrameArchive.segmentRows).toEqual([])
      const { switchCountTrend, jammingDurationTrend, ...legacyAggregate } = aggregateOnly!
      expect(switchCountTrend?.length).toBeGreaterThan(0)
      expect(jammingDurationTrend?.length).toBeGreaterThan(0)
      expect(deferred.body.data.report.localEvidence.engineFrameArchive.aggregate).toEqual(legacyAggregate)
      const optedIn = await api.get('/api/v1/mission-results/' + resultId)
        .set({ ...authHeaders, 'X-Mission-Result-View': 'report', Accept: LOCAL_REPORT_TRENDS_ACCEPT }).expect(200)
      expect(optedIn.body.data.report.localEvidence.engineFrameArchive.aggregate).toEqual(aggregateOnly)
      const filtered = await api.get(`/api/v1/reports/${baseReport.reportId}/filter?resultId=${resultId}`).set(authHeaders).expect(200)
      expect(filtered.body.data.report.localEvidence.engineFrameArchive.detailDeferred).toBe(true)
      expect(filtered.body.data.report.localEvidence.engineFrameArchive.segmentRows).toEqual([])
      expect(filtered.body.data.report.localEvidence.engineFrameArchive.aggregate).toEqual(legacyAggregate)
      const optedInFilter = await api.get('/api/v1/reports/' + baseReport.reportId + '/filter?resultId=' + resultId)
        .set({ ...authHeaders, Accept: LOCAL_REPORT_TRENDS_ACCEPT }).expect(200)
      expect(optedInFilter.body.data.report.localEvidence.engineFrameArchive.aggregate).toEqual(aggregateOnly)
      const fullSegments = await api.get(`/api/v1/reports/${baseReport.reportId}/filter?resultId=${resultId}&includeEngineSegments=1`).set(authHeaders).expect(200)
      expect(fullSegments.body.data.report.localEvidence.engineFrameArchive.detailDeferred).toBeUndefined()
      expect(fullSegments.body.data.report.localEvidence.engineFrameArchive.segmentRows).toHaveLength(600)
      await api.get(`/api/v1/reports/${baseReport.reportId}/filter?resultId=${resultId}&includeEngineSegments=2`).set(authHeaders).expect(422)
    } finally { await server.close() }
  })

  it('过滤 GXB -999 哨兵值、纳入卫星中继段，空 jammers 数组补全干扰曲线，跨体制切换不腰斩连通时长', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wrj-engine-report-consistency-')); roots.push(root)
    const archive = createEngineFrameArchive(root, () => '2026-11-30T00:00:00Z')
    const scope = { taskId: 'TASK-001', runId: 'RUN-ARCHIVE', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-11-30T00:00:00Z' }
    const bindings = {
      'c-1': { type: 'DATALINK' as const, sourcePlatformId: 'R1', targetPlatformId: 'U2' },
      'sat-1': { type: 'SAT' as const, sourcePlatformId: 'REAR', relayPlatformId: 'SAT', targetPlatformId: 'U2' },
    }
    const session = await archive.begin(scope, bindings)
    const base = frame(0).links[0]!
    const jamBase = frame(0).jammers[0]!
    // t=0..1: C-band UP (gxb=-999 无干扰哨兵值, ber=0); jammers=[]
    // t=2..3: 切到 SAT UP (gxb=20 / 30, ber=0.02 / 0.04); t=2 干扰开启, t=3 干扰结束 jammers=[]
    const samples: Array<[number, 'c-1' | 'sat-1', number, number, boolean]> = [
      [0, 'c-1', -999, 0, false],
      [1, 'c-1', -999, 0, false],
      [2, 'sat-1', 20, 0.02, true],
      [3, 'sat-1', 30, 0.04, false],
    ]
    for (const [t, lid, gxbDb, ber, jammed] of samples) {
      const item = frame(t)
      item.frameId = t
      item.links = [{
        ...base,
        linkId: `SEG-${lid}`,
        linkIds: [lid],
        sourcePlatformId: lid === 'c-1' ? 'R1' : 'REAR',
        targetPlatformId: lid === 'c-1' ? 'U2' : 'SAT',
        status: 'UP',
        error: null,
        quality: { ...base.quality, gxbDb, ber },
      }]
      item.jammers = jammed ? [{ ...jamBase, platformId: 'J1', deviceStatus: 'ON' }] : []
      await session.append(item)
    }
    await session.close()
    const agg = await archive.aggregate(scope.runId, scope, {}, { start: 0, end: 3 })
    expect(agg).toMatchObject({
      averageConnectedDurationS: 3,
      averageGxbDb: 25,
      averageBer: 0.015,
      jammingDurationS: 1,
      jammingDurationTrend: [
        { time: 0, value: 0 },
        { time: 2, value: 0 },
        { time: 3, value: 1 },
      ],
      missing: [],
    })
  })
})
