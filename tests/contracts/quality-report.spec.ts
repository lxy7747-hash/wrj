// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { LocalReportEvidence, QualityDataset, Report } from '../../src/contracts/domain-models'
import { isLocalReport, localReportChartRange, localReportTables } from '../../src/features/reports/local-report'
import { attachQualityReport, qualityReportView } from '../../src/features/reports/quality-report'
import { isQualityDataset, isQualityDatasetProjection } from '../../src/features/data-exchange/quality-records'

const evidence: LocalReportEvidence = {
  eventFile: { fileName: 'events.csv', sha256: 'a'.repeat(64) }, positionFile: { fileName: 'positions.csv', sha256: 'b'.repeat(64) },
  startTimeS: 0, endTimeS: 50, simulationComplete: true, positionCount: 1, positionIssueCount: 0, waitingForPositionLine: false,
  eventCount: 1, eventWarningCount: 0, nodes: [{ platformId: 'A', name: '甲', type: 'UAV', side: 'blue', positionCount: 1, firstTimeS: 0, lastTimeS: 0 }, { platformId: 'B', name: '乙', type: 'UAV', side: 'blue', positionCount: 0, firstTimeS: 0, lastTimeS: 0 }],
  eventCounts: [{ type: 'SIMULATION_COMPLETE', count: 1 }], connections: [], deviceEvents: [],
}
const sample = (frameId: number, time: number, linkStatus: 'UP' | 'DOWN', jsrDb: number, ber: number, interferenceActive?: boolean) => ({
  time, sourcePlatform: 'A', destPlatform: 'B', linkType: 'MICROWAVE' as const, frequency: 8000, bandwidth: 20, distance: 1000,
  txPower: 10, txAntennaGain: 1, rxAntennaGain: 1, pathLoss: 100, jammingPower: -90, receivedPower: -70, snr: 12,
  modulation: 'QPSK' as const, ber, linkStatus, berThreshold: 0.01, dataRate: 10, jsrDb, linkId: 'L-1', frameId,
  ...(interferenceActive === undefined ? {} : { interferenceActive }),
})
const dataset = (includeInterference = true): QualityDataset => ({
  schemaVersion: '1.0', scope: { taskId: 'TASK-1', runId: 'RUN-1', scenarioId: 'SCN-1', revision: 1, startedAt: '2026-01-01T00:00:00.000Z' },
  source: { kind: 'FILE_IMPORT', fileName: 'quality.csv', sha256: 'c'.repeat(64), importedAt: '2026-01-01T00:01:00.000Z', frameIdKind: 'PROVIDED' }, expectedStepS: 10,
  samples: [sample(0, 0, 'UP', 10, 0.1, includeInterference ? true : undefined), sample(1, 10, 'UP', 20, 0.2, includeInterference ? true : undefined), sample(3, 30, 'UP', 30, 0.3, includeInterference ? true : undefined), sample(4, 40, 'DOWN', 40, 0.4, includeInterference ? false : undefined)], switchEvents: [],
})
const switchEvent = (eventId: string, decision: 'ACCEPTED' | 'REJECTED') => ({ eventId, frameId: 'F-0' as const, time: 0, type: 'LINK_SWITCH' as const, direction: 'FORWARD' as const,
  oldLinkId: 'L-1', newLinkId: 'L-2', oldBer: 0.1, newBer: 0.2, stabilityFrames: 2, minimumStableFrames: 2, hysteresisSatisfied: true, cooldownRemainingS: 0,
  decision, reason: decision === 'ACCEPTED' ? 'QUALITY_IMPROVED' : 'HYSTERESIS_NOT_MET', dedupeKey: `switch-${eventId}` })
const report = (): Report => ({ reportId: `RPT-LOCAL-${'d'.repeat(64)}`, classification: 'LEVEL_II', generatedTime: '2026-01-01T00:02:00.000Z', status: 'READY', localEvidence: evidence })

describe('导入质量报告投影', () => {
  it('按时间裁剪连续观测，跳过帧和采样间隔缺口均不外推', () => {
    const view = qualityReportView(dataset(), evidence, { from: 5, to: 25 })
    expect(view.samples.map(item => item.frameId)).toEqual([1])
    expect(view.kpis).toEqual({ averageConnectedDurationS: 5, averageJsrDb: 20, averageBer: 0.2, jammingDurationS: 5 })
  })

  it('干信比缺测哨兵不参与平均，并独立保留同帧 BER', () => {
    const source = dataset()
    source.samples = [sample(0, 0, 'UP', -999, 0), sample(1, 10, 'UP', 20, 0.2)]
    expect(qualityReportView(source, evidence).kpis).toMatchObject({ averageJsrDb: 20, averageBer: 0.1 })
    source.samples.pop()
    const kpis = qualityReportView(source, evidence).kpis
    expect(kpis).not.toHaveProperty('averageJsrDb')
    expect(kpis.averageBer).toBe(0)
  })

  it('使用同一组裁剪后的观测区间计算累计干扰时长，跨缺测区间断线', () => {
    const filter = { from: 5, to: 35 }
    const source = dataset()
    source.samples = source.samples.flatMap(row => [row, { ...row, linkId: 'L-2' }])
    const trend = [{ time: 5, value: 0 }, { time: 10, value: 5 }, { time: 30, value: 5, breakBefore: true }, { time: 35, value: 10 }]
    const view = qualityReportView(source, evidence, filter)
    expect(view.kpis.jammingDurationS).toBe(10)
    expect(view.jammingDurationTrend).toEqual(trend)
    const attached = attachQualityReport(report(), source, filter, undefined, undefined, undefined, true)
    expect(attached.localEvidence?.quality?.samples.map(row => row.time)).toEqual([10, 10, 30, 30])
    expect(attached.localEvidence?.qualityJammingDurationTrend).toEqual(trend)
    expect(attachQualityReport(attached, source, filter).localEvidence).not.toHaveProperty('qualityJammingDurationTrend')
    const unknown = attachQualityReport(attached, dataset(false), filter, undefined, undefined, undefined, true)
    expect(unknown.localEvidence).not.toHaveProperty('qualityJammingDurationTrend')
    expect(unknown.localEvidence?.qualityKpis).not.toHaveProperty('jammingDurationS')

    const quiet = dataset()
    quiet.samples = quiet.samples.map(row => ({ ...row, interferenceActive: false }))
    const explicitZero = qualityReportView(quiet, evidence, filter)
    expect(explicitZero.kpis.jammingDurationS).toBe(0)
    expect(explicitZero.jammingDurationTrend).toEqual(trend.map(point => ({ ...point, value: 0 })))
  })

  it('只对来源明确给出的干扰活动状态计算时长，缺失时保持缺测', () => {
    const view = qualityReportView(dataset(false), evidence)
    expect(view.kpis.jammingDurationS).toBeUndefined()
    expect(view.kpis.averageConnectedDurationS).toBe(10)
  })

  it('按左侧离散帧状态累计到下一连续帧：状态切换、裁剪和全断链均不外推', () => {
    const source = dataset()
    source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 10, 0.1, true), sample(1, 1, 'UP', 20, 0.2, false), sample(2, 2, 'DOWN', 30, 0.3, false)]
    const full = qualityReportView(source, evidence)
    expect(full.kpis).toMatchObject({ averageConnectedDurationS: 2, jammingDurationS: 1 })
    expect(qualityReportView(source, evidence, { from: 0.5, to: 1.5 }).kpis).toMatchObject({ averageConnectedDurationS: 1, jammingDurationS: 0.5 })
    source.samples = [sample(0, 0, 'DOWN', 10, 0.1), sample(1, 1, 'DOWN', 20, 0.2)]
    const down = qualityReportView(source, evidence)
    expect(down.kpis.averageConnectedDurationS).toBe(0)
    expect(down.kpis.jammingDurationS).toBeUndefined()
  })

  it('不让范围外的干扰标记为选中范围的未知区间确认零时长', () => {
    const source = dataset()
    source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 10, 0.1), sample(1, 1, 'UP', 20, 0.2), sample(2, 10, 'UP', 30, 0.3, true), sample(3, 11, 'UP', 40, 0.4, true)]
    expect(qualityReportView(source, evidence, { from: 0, to: 1 }).kpis.jammingDurationS).toBeUndefined()
  })

  it('同一筛选范围中只要存在未标记的有效区间，干扰时长即保持缺测', () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 10, 0.1, false), sample(1, 1, 'UP', 20, 0.2), sample(2, 2, 'UP', 30, 0.3, true), sample(3, 3, 'UP', 40, 0.4, false)]
    expect(qualityReportView(source, evidence).kpis.jammingDurationS).toBeUndefined()
  })

  it('按链路分组曲线，筛选后的图表与测量表使用同一范围', () => {
    const source = dataset()
    source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 10, 0.1), sample(1, 1, 'UP', 20, 0.2),
      { ...sample(2, 5, 'UP', 30, 0.3), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      { ...sample(3, 6, 'UP', 40, 0.4), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' }]
    const view = qualityReportView(source, evidence, { from: 0, to: 5 })
    expect(view.series.map(series => [series.linkId, series.gxbCurve.length])).toEqual([['L-1', 2], ['L-2', 1]])
    const attached = attachQualityReport(report(), source, { from: 0, to: 5 })
    expect(localReportTables(attached.localEvidence!).find(table => table.title === '链路质量测量')?.rows).toHaveLength(3)
  })

  it('只将源文件明确接受的切换事件计为切换次数，并导出决策与原因', async () => {
    const source = dataset()
    source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 10, 0.1), { ...sample(0, 0, 'UP', 20, 0.2), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      sample(1, 1, 'UP', 11, 0.1), { ...sample(1, 1, 'UP', 21, 0.2), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' }]
    source.switchEvents = [switchEvent('SW-ACCEPT', 'ACCEPTED'), switchEvent('SW-REJECT', 'REJECTED')]
    const attached = attachQualityReport(report(), source)
    const summary = new Map(localReportTables(attached.localEvidence!)[0]!.rows.map(([label, value]) => [label, value]))
    expect(summary.get('切换次数')).toBe('1')
    const switches = localReportTables(attached.localEvidence!).find(table => table.title === '质量源文件切换事件')!
    expect(switches.rows.map(row => row.slice(-2))).toEqual([['接受', 'QUALITY_IMPROVED'], ['拒绝', 'HYSTERESIS_NOT_MET']])
    const singleLink = attachQualityReport(report(), source, { linkId: 'L-1' })
    expect(singleLink.localEvidence?.quality?.samples.every(item => item.linkId === 'L-1')).toBe(true)
    expect(singleLink.localEvidence?.quality?.switchEvents.some(item => item.decision === 'ACCEPTED')).toBe(true)
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises')
    const { tmpdir } = await import('node:' + 'os')
    const { join } = await import('node:' + 'path')
    const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-switch-'))
    try { expect(await readFile((await exportLocalReport(directory, attached, 'CSV', 'operator')).filePath, 'utf8')).toContain('HYSTERESIS_NOT_MET') } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('区分未提供的切换事件集合和明确提供的空集合', () => {
    const absent = attachQualityReport(report(), dataset())
    const explicit = dataset(); explicit.source.switchEventsProvided = true
    const provided = attachQualityReport(report(), explicit)
    const summary = (value: Report) => new Map(localReportTables(value.localEvidence!)[0]!.rows.map(([label, result]) => [label, result]))
    expect(summary(absent).get('切换次数')).toBe('暂无数据')
    expect(summary(provided).get('切换次数')).toBe('0')
  })

  it('质量报告编号绑定来源摘要，且雷达数据只使用连续有效观测区间', async () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [
      { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-1' }, { ...sample(0, 0, 'DOWN', 10, 0.1), linkId: 'L-2' }, { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-3' },
      { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-1' }, { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-2' }, { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-3' },
      { ...sample(3, 3, 'UP', 10, 0.1), linkId: 'L-3' },
    ]
    const attached = attachQualityReport(report(), source)
    expect(attached.reportId).toBe(`RPT-LOCAL-${'d'.repeat(64)}-Q-${'c'.repeat(64)}`)
    expect(qualityReportView(source, evidence).connectivityRates).toEqual([{ linkId: 'L-1', value: 100 }, { linkId: 'L-2', value: 0 }, { linkId: 'L-3', value: 100 }])
    const changed = structuredClone(source); changed.source.sha256 = 'e'.repeat(64)
    expect(attachQualityReport(report(), changed).reportId).not.toBe(attached.reportId)
    const tampered = structuredClone(attached); tampered.localEvidence!.quality!.source.sha256 = 'e'.repeat(64)
    expect(isLocalReport(tampered)).toBe(false)
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises'); const { tmpdir } = await import('node:' + 'os'); const { join } = await import('node:' + 'path'); const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-radar-'))
    try {
      const html = await readFile((await exportLocalReport(directory, attached, 'HTML', 'operator')).filePath, 'utf8')
      expect(html).toContain('aria-label="评估指标得分雷达图"')
      expect(html).toContain(source.source.sha256)
      expect(html).not.toContain('各链路有效观测区间连通率')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('非采样边界筛选保留裁剪后的连通率证据，但测量表绝不泄漏范围外样本', async () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [
      { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-1' }, { ...sample(0, 0, 'DOWN', 10, 0.1), linkId: 'L-2' }, { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-3' },
      { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-1' }, { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-2' }, { ...sample(1, 1, 'UP', 10, 0.1), linkId: 'L-3' },
    ]
    const attached = attachQualityReport(report(), source, { from: 0.5, to: 1.5 })
    expect(attached.localEvidence?.quality?.samples).toHaveLength(3)
    expect(attached.localEvidence?.qualityConnectivityRates).toEqual([{ linkId: 'L-1', value: 100 }, { linkId: 'L-2', value: 0 }, { linkId: 'L-3', value: 100 }])
    expect(qualityReportView(attached.localEvidence!.quality!, attached.localEvidence!).connectivityRates).toEqual([])
    expect(localReportTables(attached.localEvidence!).find(table => table.title === '链路质量测量')?.rows).toHaveLength(3)
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises'); const { tmpdir } = await import('node:' + 'os'); const { join } = await import('node:' + 'path'); const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-boundary-'))
    try { expect(await readFile((await exportLocalReport(directory, attached, 'HTML', 'operator')).filePath, 'utf8')).toContain('雷达图') } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('附加筛选后的真实样本、来源摘要和指标，不把无匹配测量改写为零', () => {
    const attached = attachQualityReport(report(), dataset(), { from: 5, to: 25 })
    expect(attached.localEvidence?.quality?.source.sha256).toBe('c'.repeat(64))
    expect(attached.localEvidence?.quality?.samples).toHaveLength(1)
    expect(attached.localEvidence?.qualityKpis).toMatchObject({ averageConnectedDurationS: 5, jammingDurationS: 5 })
    const source = localReportTables(attached.localEvidence!).find(table => table.title === '质量数据来源')
    expect(source?.rows).toContainEqual(['来源 SHA-256', 'c'.repeat(64)])
    const empty = attachQualityReport(report(), dataset(), { from: 11, to: 20 })
    expect(empty.localEvidence?.quality?.source.sha256).toBe('c'.repeat(64))
    expect(empty.localEvidence?.quality?.samples).toEqual([])
    expect(empty.localEvidence?.qualityKpis?.averageBer).toBeUndefined()
  })

  it('已在运行索引校验的链路没有导入质量覆盖时保留来源和缺测状态', () => {
    const attached = attachQualityReport(report(), dataset(), { linkId: 'L-REPORT-ONLY' })
    const result = attached.localEvidence!
    expect(result.quality?.source.sha256).toBe('c'.repeat(64))
    expect(result.quality?.samples).toEqual([])
    expect(result.qualityKpis).toEqual({})
    expect(result.qualityConnectivityRates).toEqual([])
    const summary = new Map(localReportTables(result)[0]!.rows.map(([label, value]) => [label, value]))
    for (const metric of ['平均连通时长', '切换次数', '平均干信比', '平均误码率', '干扰持续时长']) {
      expect(summary.get(metric)).toBe('暂无数据')
    }
  })

  it('节点和时间筛选保留原始运行内的实测对端，即使本范围没有对端关联事件', () => {
    const trimmed = { ...evidence, nodes: [evidence.nodes[0]!] }
    const attached = attachQualityReport({ ...report(), localEvidence: trimmed }, dataset(),
      { nodeId: 'A', from: 5, to: 15 }, undefined, evidence.endTimeS, evidence)
    const result = attached.localEvidence!
    expect(result.nodes).toEqual(trimmed.nodes)
    expect(result.relatedNodeIds).toEqual(['B'])
    expect(result.quality?.samples.map(row => [row.time, row.sourcePlatform, row.destPlatform])).toEqual([[10, 'A', 'B']])
    expect(qualityReportView(result.quality!, result).samples).toHaveLength(1)
    expect(result.qualityKpis?.averageConnectedDurationS).toBe(5)
  })

  it('不允许原运行范围外的节点记录给选中的时间区间填充指标', () => {
    expect(() => qualityReportView(dataset(), evidence, { nodeId: 'NON-RUN-NODE' })).toThrow('报告质量数据的节点筛选无效。')
    const outside = dataset()
    outside.samples = outside.samples.map(row => ({ ...row, destPlatform: 'NON-RUN-NODE' }))
    const clipped = qualityReportView(outside, evidence, { nodeId: 'A', from: 1, to: 9 })
    expect(clipped.samples).toEqual([])
    expect(clipped.kpis).toEqual({})
    expect(clipped.connectivityRates).toEqual([])
    expect(() => qualityReportView(outside, evidence, { nodeId: 'A', from: 0, to: 9 })).toThrow('质量数据引用了当前报告范围外的节点。')
  })

  it('HTML 展示筛选后的质量指标曲线，CSV 保留同一范围内的测量明细', async () => {
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises')
    const { tmpdir } = await import('node:' + 'os')
    const { join } = await import('node:' + 'path')
    const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-report-'))
    try {
      const source = dataset()
      const filter = { from: 5, to: 25 }
      const attached = attachQualityReport(report(), source, filter)
      const html = await exportLocalReport(directory, attached, 'HTML', 'operator', undefined, [], filter)
      const csv = await exportLocalReport(directory, attached, 'CSV', 'operator', undefined, [], filter)
      const summary = await readFile(html.filePath, 'utf8')
      expect(summary).toContain('干信比随时间变化')
      expect(summary).toContain('<title>0分10秒: 20 dB</title>')
      expect(summary).toContain(source.source.sha256)
      expect(summary).not.toContain('链路质量测量')
      const details = await readFile(csv.filePath, 'utf8')
      expect(details).toContain('质量数据来源')
      expect(details).toContain(source.source.sha256)
      expect(details).toContain('"0分10秒","1","L-1","甲（A）","乙（B）","UP","20.000","2.000e-1","是"')
      expect(details).not.toContain('"0分30秒","3","L-1"')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('拒绝来源摘要或测量结构被篡改的质量证据', () => {
    const attached = attachQualityReport(report(), dataset())
    const tampered = structuredClone(attached)
    tampered.localEvidence!.quality!.source.sha256 = 'not-a-hash'
    expect(isLocalReport(tampered)).toBe(false)
  })

  it('阶段按 [start,end) 归属：边界时刻只属于后一阶段，最后阶段仅在等于报告结束时含末点', () => {
    const phases = [{ id: 'A', name: '前段', startTimeS: 0, endTimeS: 10 }, { id: 'B', name: '后段', startTimeS: 10, endTimeS: 20 }]
    const boundary = { ...evidence, endTimeS: 20 }
    const source = dataset(); source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 1, 0.1), sample(1, 9, 'UP', 2, 0.1), sample(2, 10, 'UP', 3, 0.1), sample(3, 19, 'UP', 4, 0.1), sample(4, 20, 'UP', 5, 0.1)]
    const a = qualityReportView(source, boundary, { stage: 'A' }, phases)
    const b = qualityReportView(source, boundary, { stage: 'B' }, phases)
    const all = qualityReportView(source, boundary)
    // 10 秒只归 B；20 秒仅因 B 末点等于报告结束且无后续阶段才开始而被包含。
    expect(a.samples.map(item => item.time)).toEqual([0, 9])
    expect(b.samples.map(item => item.time)).toEqual([10, 19, 20])
    expect(a.samples.length + b.samples.length).toBe(all.samples.length)
    // 用户独立 from/to 仍为闭区间，与阶段取交集。
    expect(qualityReportView(source, boundary, { stage: 'B', from: 19, to: 20 }, phases).samples.map(item => item.time)).toEqual([19, 20])
  })

  it('最后阶段结束早于报告结束时不含末点，不能用裁剪后终点误判', () => {
    const phases = [{ id: 'A', name: '前段', startTimeS: 0, endTimeS: 10 }, { id: 'B', name: '后段', startTimeS: 10, endTimeS: 20 }]
    const source = dataset(); source.expectedStepS = 1
    source.samples = [sample(0, 0, 'UP', 1, 0.1), sample(1, 10, 'UP', 2, 0.1), sample(2, 19, 'UP', 3, 0.1), sample(3, 20, 'UP', 4, 0.1)]
    // 报告实际结束 25 秒，B 的 20 秒末点不属于任何阶段。
    const b = qualityReportView(source, { ...evidence, endTimeS: 25 }, { stage: 'B' }, phases)
    expect(b.samples.map(item => item.time)).toEqual([10, 19])
  })

  it('每链路 SNR 曲线使用质量源实际 snr（dB），保持时间排序与缺帧断线', async () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [
      { ...sample(0, 0, 'UP', 10, 0.1), snr: 0, linkId: 'L-1' },
      { ...sample(0, 0, 'UP', 10, 0.1), snr: 11, linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      { ...sample(1, 1, 'UP', 20, 0.2), snr: -3, linkId: 'L-1' },
      { ...sample(1, 1, 'UP', 10, 0.1), snr: 12, linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      { ...sample(3, 3, 'UP', 30, 0.3), snr: 5, linkId: 'L-1' },
    ]
    const view = qualityReportView(source, evidence)
    const l1 = view.series.find(series => series.linkId === 'L-1')!
    expect(l1.snrCurve.map(point => point.value)).toEqual([0, -3, 5])
    expect(l1.snrCurve.map(point => point.time)).toEqual([0, 1, 3])
    expect(l1.snrCurve[0]!.breakBefore).toBeUndefined()
    expect(l1.snrCurve[2]!.breakBefore).toBe(true)
    expect(view.series.find(series => series.linkId === 'L-2')!.snrCurve.map(point => point.value)).toEqual([11, 12])
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises'); const { tmpdir } = await import('node:' + 'os'); const { join } = await import('node:' + 'path')
    const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-snr-'))
    try {
      const attached = attachQualityReport(report(), source)
      const html = await readFile((await exportLocalReport(directory, attached, 'HTML', 'operator')).filePath, 'utf8')
      expect(html).toContain(source.source.sha256)
      expect(html).not.toContain('SNR 随时间变化')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('无质量证据时不生成 SNR 伪造数据，空样本显示空曲线', () => {
    const empty = attachQualityReport(report(), dataset(), { from: 11, to: 20 })
    const view = qualityReportView(empty.localEvidence!.quality!, empty.localEvidence!)
    expect(view.samples).toEqual([])
    expect(view.series).toEqual([])
  })

  it('图表范围说明补充结果标识、来源摘要、全部节点链路阶段与端点语义，未传上下文保持旧文本', () => {
    const text = localReportChartRange(evidence, 'quality.csv', undefined, { resultId: 'RESULT-1', sourceSha256: 'c'.repeat(64) })
    expect(text).toContain('quality.csv · 完整快照')
    expect(text).toContain('结果 RESULT-1')
    expect(text).toContain(`来源 SHA-256 ${'c'.repeat(64)}`)
    expect(text).toContain('节点 全部 · 链路 全部 · 阶段 全部')
    expect(text).toContain('时间范围含首尾端点')
    expect(localReportChartRange(evidence, 'quality.csv')).toBe('quality.csv · 完整快照 · 0分0秒～0分50秒')
  })

  it('链路筛选后仍保证合法全局帧序：不因投影排序被拒，样本/数值不变且不修改入参', () => {
    const link = (frameId: number, time: number, linkId: string, jsrDb: number, sourcePlatform: string, destPlatform: string) =>
      ({ ...sample(frameId, time, 'UP', jsrDb, 0.1), linkId, sourcePlatform, destPlatform })
    const source = dataset(); source.expectedStepS = 1
    source.samples = [link(0, 0, 'L-1', 10, 'A', 'B'), link(1, 1, 'L-2', 20, 'B', 'A'), link(0, 0, 'L-2', 30, 'B', 'A')]
    const before = structuredClone(source)
    // 原始数据合法：允许已出现帧后续补充另一条链路
    expect(isQualityDataset(source)).toBe(true)
    const view = qualityReportView(source, evidence, { linkId: 'L-2' })
    expect(view.samples.map(item => [item.linkId, item.frameId])).toEqual([['L-2', 0], ['L-2', 1]])
    expect(view.samples.map(item => item.jsrDb)).toEqual([30, 20])
    expect(isQualityDatasetProjection({ ...source, samples: view.samples })).toBe(true)
    expect(source).toEqual(before)
    const attached = attachQualityReport(report(), source, { linkId: 'L-2' })
    expect(attached.localEvidence!.quality!.samples.map(item => item.frameId)).toEqual([0, 1])
    expect(attached.localEvidence!.quality!.samples.map(item => item.jsrDb)).toEqual([30, 20])
  })

  it('能产生同类子集的节点筛选同样恢复合法全局帧序', () => {
    const evidenceABC: LocalReportEvidence = { ...evidence, nodes: [...evidence.nodes, { platformId: 'C', name: '丙', type: 'UAV', side: 'blue', positionCount: 1, firstTimeS: 0, lastTimeS: 0 }] }
    const source = dataset(); source.expectedStepS = 1
    source.samples = [
      { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-1', sourcePlatform: 'A', destPlatform: 'B' },
      { ...sample(1, 1, 'UP', 20, 0.1), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'C' },
      { ...sample(0, 0, 'UP', 30, 0.1), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'C' },
    ]
    expect(isQualityDataset(source)).toBe(true)
    const view = qualityReportView(source, evidenceABC, { nodeId: 'C' })
    expect(view.samples.map(item => [item.linkId, item.frameId])).toEqual([['L-2', 0], ['L-2', 1]])
    expect(isQualityDatasetProjection({ ...source, samples: view.samples })).toBe(true)
    expect(source.samples.map(item => item.frameId)).toEqual([0, 1, 0])
  })

  it('原稀疏多链路反例 [0,1,2,3] 仍然有效', () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [
      { ...sample(0, 0, 'UP', 0, 0.1), linkId: 'L-1' }, { ...sample(1, 1, 'UP', -3, 0.1), linkId: 'L-1' },
      { ...sample(2, 2, 'UP', 11, 0.1), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      { ...sample(3, 3, 'UP', 5, 0.1), linkId: 'L-1' },
    ]
    expect(isQualityDataset(source)).toBe(true)
    const attached = attachQualityReport(report(), source)
    expect(attached.localEvidence!.quality!.samples.map(item => item.frameId)).toEqual([0, 1, 2, 3])
    expect(attached.localEvidence!.quality!.samples.map(item => item.linkId)).toEqual(['L-1', 'L-1', 'L-2', 'L-1'])
  })

  it('不放宽入口校验：非法原始帧序不会被排序后当作合法输入接受', () => {
    const source = dataset(); source.expectedStepS = 1
    source.samples = [{ ...sample(1, 1, 'UP', 10, 0.1), frameId: 1, time: 1 }, { ...sample(0, 0, 'UP', 20, 0.1), frameId: 0, time: 0 }]
    expect(isQualityDataset(source)).toBe(false)
    expect(() => attachQualityReport(report(), source)).toThrow('原始质量数据格式无效。')
  })

  it('筛选后的反转子集经真实导出生成 HTML 与 PDF，曲线与范围一致', async () => {
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises')
    const { tmpdir } = await import('node:' + 'os')
    const { join } = await import('node:' + 'path')
    const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-reversal-'))
    try {
      const source = dataset(); source.expectedStepS = 1
      source.samples = [
        { ...sample(0, 0, 'UP', 10, 0.1), linkId: 'L-1', sourcePlatform: 'A', destPlatform: 'B' },
        { ...sample(1, 1, 'UP', 20, 0.1), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
        { ...sample(0, 0, 'UP', 30, 0.1), linkId: 'L-2', sourcePlatform: 'B', destPlatform: 'A' },
      ]
      const attached = attachQualityReport(report(), source, { linkId: 'L-2' })
      expect(attached.localEvidence!.quality!.samples.map(item => item.frameId)).toEqual([0, 1])
      const html = await exportLocalReport(directory, attached, 'HTML', 'operator')
      const pdf = await exportLocalReport(directory, attached, 'PDF', 'operator')
      const htmlText = await readFile(html.filePath, 'utf8')
      const start = htmlText.indexOf('<h2>干信比随时间变化</h2>')
      expect(start).toBeGreaterThanOrEqual(0)
      const next = htmlText.indexOf('<h2>', start + 1)
      const gxb = htmlText.slice(start, next < 0 ? undefined : next)
      // 曲线数值与顺序对应筛选后反转子集 [f0=30, f1=20]
      expect(gxb).toContain('<title>0分0秒: 30 dB</title>')
      expect(gxb).toContain('<title>0分1秒: 20 dB</title>')
      expect(gxb.indexOf('0分0秒: 30 dB')).toBeLessThan(gxb.indexOf('0分1秒: 20 dB'))
      // 坐标范围与单位
      expect(gxb).toContain('横轴：0～50 秒；纵轴：20～30 dB')
      // 无缺帧断点：单条连线
      expect((gxb.match(/<polyline/g) ?? []).length).toBe(1)
      expect((await readFile(pdf.filePath)).subarray(0, 5).toString()).toBe('%PDF-')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('A3 导出 HTML 内容保留零值/负值与缺帧断点：曲线顺序、范围、断线正确', async () => {
    const { mkdtemp, readFile, rm } = await import('node:' + 'fs/promises')
    const { tmpdir } = await import('node:' + 'os')
    const { join } = await import('node:' + 'path')
    const { exportLocalReport } = await import('../../server/local/' + 'report-file.js')
    const directory = await mkdtemp(join(tmpdir(), 'wrj-quality-content-'))
    try {
      const source = dataset(); source.expectedStepS = 1
      source.samples = [
        { ...sample(0, 0, 'UP', 0, 0.1), frameId: 0, time: 0 },
        { ...sample(1, 1, 'UP', -5, 0.1), frameId: 1, time: 1 },
        { ...sample(3, 3, 'UP', 7, 0.1), frameId: 3, time: 3 }, // 帧 1→3 缺帧：断点
      ]
      const attached = attachQualityReport(report(), source)
      const gxbSeries = attached.localEvidence!.quality!.samples
      expect(gxbSeries.map(item => item.frameId)).toEqual([0, 1, 3])
      const html = await exportLocalReport(directory, attached, 'HTML', 'operator')
      const htmlText = await readFile(html.filePath, 'utf8')
      const start = htmlText.indexOf('<h2>干信比随时间变化</h2>')
      expect(start).toBeGreaterThanOrEqual(0)
      const next = htmlText.indexOf('<h2>', start + 1)
      const gxb = htmlText.slice(start, next < 0 ? undefined : next)
      // 零值、负值、末点数值均保留且顺序正确
      expect(gxb).toContain('<title>0分0秒: 0 dB</title>')
      expect(gxb).toContain('<title>0分1秒: -5 dB</title>')
      expect(gxb).toContain('<title>0分3秒: 7 dB</title>')
      expect(gxb.indexOf('0分0秒: 0 dB')).toBeLessThan(gxb.indexOf('0分1秒: -5 dB'))
      expect(gxb.indexOf('0分1秒: -5 dB')).toBeLessThan(gxb.indexOf('0分3秒: 7 dB'))
      expect(gxb).toContain('横轴：0～50 秒；纵轴：-5～7 dB')
      // 缺帧不跨线：两段折线
      expect((gxb.match(/<polyline/g) ?? []).length).toBe(2)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
