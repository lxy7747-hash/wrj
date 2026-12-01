import type { EnginePathNode, LocalQualityKpis, LocalReportEvidence, LocalReportExportResult, LocalReportFilter, LocalSwitchEvent, Report, TaskPhase } from '../../contracts/domain-models'
import { MAX_LOCAL_REPORT_TREND_POINTS } from '../../contracts/domain-models'
import { isQualityDatasetProjection } from '../data-exchange/quality-records'
import { isEngineFrameId, isEngineFrameSnapshot } from '../data-exchange/engine-frame-snapshot'
import { isDetectionEvent } from './detection-events'

export const LOCAL_REPORT_TRENDS_ACCEPT = 'application/json; report-trends=1'

/** 共享纯校验，Mock 服务无需导入本机文件索引适配器。 */
export function parseLocalReportFilter(value: unknown): LocalReportFilter | null {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Record<string, unknown>, allowed = ['nodeId', 'linkId', 'stage', 'from', 'to']
  const validText = (key: string) => item[key] === undefined || (typeof item[key] === 'string' && item[key].trim().length > 0 && item[key].length <= 200)
  const validTime = (key: string) => item[key] === undefined || (typeof item[key] === 'number' && Number.isFinite(item[key]) && item[key] >= 0)
  if (Object.keys(item).some(key => !allowed.includes(key)) || !['nodeId', 'linkId', 'stage'].every(validText)
    || !['from', 'to'].every(validTime) || (typeof item.from === 'number' && typeof item.to === 'number' && item.from > item.to)) return null
  return { ...(typeof item.nodeId === 'string' ? { nodeId: item.nodeId } : {}), ...(typeof item.linkId === 'string' ? { linkId: item.linkId } : {}), ...(typeof item.stage === 'string' ? { stage: item.stage } : {}),
    ...(typeof item.from === 'number' ? { from: item.from } : {}), ...(typeof item.to === 'number' ? { to: item.to } : {}) }
}

/** 报告时间/阶段交集与阶段末点归属；质量、引擎段与切换、导出共用同一规则。 */
export interface PhaseRange { start: number; end: number; phase?: TaskPhase; includeEnd: boolean }

/**
 * 阶段按 [startTimeS,endTimeS) 归属；仅当阶段结束等于未裁剪报告的结束时间且没有下一阶段
 * 从此开始时才包含末点。用户独立 from/to 仍与阶段取闭区间交集；末段判定不使用裁剪后的
 * endTimeS，也不减 epsilon。
 *
 * @param evidence 报告来源（含完整 startTimeS/endTimeS，可能已被上游裁剪）。
 * @param filter 用户筛选（阶段与 from/to）。
 * @param phases 冻结任务阶段计划。
 * @param reportEndTimeS 未裁剪报告的结束时间；缺省回退到 evidence.endTimeS。
 */
export function resolvePhaseRange(
  evidence: { startTimeS: number; endTimeS: number },
  filter: LocalReportFilter | undefined,
  phases: TaskPhase[] | undefined,
  reportEndTimeS: number = evidence.endTimeS,
): PhaseRange {
  const phase = filter?.stage === undefined ? undefined : phases?.find(item => item.id === filter.stage)
  if (filter?.stage !== undefined && !phase) throw new Error('报告的任务阶段无效。')
  const start = Math.max(evidence.startTimeS, filter?.from ?? evidence.startTimeS, phase?.startTimeS ?? evidence.startTimeS)
  const end = Math.min(evidence.endTimeS, filter?.to ?? evidence.endTimeS, phase?.endTimeS ?? evidence.endTimeS)
  if (start > end) throw new Error('报告筛选时间范围无效。')
  const includeEnd = phase === undefined || (phase.endTimeS === reportEndTimeS && !(phases ?? []).some(item => item.startTimeS === phase.endTimeS))
  return { start, end, ...(phase ? { phase } : {}), includeEnd }
}

/** 单个时刻是否落在阶段半开区间与用户闭区间交集内。 */
export function withinPhaseRange(range: PhaseRange, time: number): boolean {
  if (time < range.start || time > range.end) return false
  if (range.phase === undefined) return true
  if (time < range.phase.endTimeS) return true
  if (time > range.phase.endTimeS) return false
  return range.includeEnd
}

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
function object(v: unknown, keys: string[]): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key))
}

/** 本机报告不借用 Mock 的运行号、质量指标或时序点；全部子集合在边界闭合校验。 */
export function isLocalReport(value: unknown): value is Report & { localEvidence: LocalReportEvidence } {
  if (!object(value, ['reportId', 'classification', 'generatedTime', 'status', 'localEvidence'])
    || typeof value.reportId !== 'string' || !/^RPT-LOCAL-[a-f0-9]{64}(?:-Q-[a-f0-9]{64})?$/.test(value.reportId)
    || value.classification !== 'LEVEL_II' || value.status !== 'READY'
    || !text(value.generatedTime) || !Number.isFinite(Date.parse(value.generatedTime))) return false
  const e = value.localEvidence as Partial<LocalReportEvidence>
  const evidenceKeys = ['eventFile', 'positionFile', 'startTimeS', 'endTimeS', 'simulationComplete', 'positionCount', 'positionIssueCount', 'waitingForPositionLine', 'eventCount', 'eventWarningCount', 'nodes', 'eventCounts', 'connections', 'deviceEvents']
  const optionalEvidenceKeys = ['messageDetailsComplete', 'messageDetailEventCount', 'relatedNodeIds', 'detectionEvents', 'switchEvents', 'qualityKpis', 'qualityJammingDurationTrend', 'quality', 'qualityConnectivityRates', 'engineFrameArchive', 'engineCsv']
  if (!e || typeof e !== 'object' || Array.isArray(e) || !evidenceKeys.every(key => Object.hasOwn(e, key))
    || !Object.keys(e).every(key => evidenceKeys.includes(key) || optionalEvidenceKeys.includes(key))
    || ![e.eventFile, e.positionFile].every(file => object(file, ['fileName', 'sha256']) && text(file.fileName) && hash(file.sha256))
    || !time(e.startTimeS) || !time(e.endTimeS) || e.startTimeS > e.endTimeS
    || ![e.positionCount, e.positionIssueCount, e.eventCount, e.eventWarningCount].every(count)
    || typeof e.simulationComplete !== 'boolean' || typeof e.waitingForPositionLine !== 'boolean'
    || !Array.isArray(e.nodes) || !e.nodes.length || !Array.isArray(e.eventCounts)
    || !Array.isArray(e.connections) || !Array.isArray(e.deviceEvents)
    || (e.messageDetailsComplete !== undefined && typeof e.messageDetailsComplete !== 'boolean')
    || (e.messageDetailEventCount !== undefined && !count(e.messageDetailEventCount))
    || (e.messageDetailsComplete === false && e.messageDetailEventCount === undefined)
    || (e.relatedNodeIds !== undefined && (!Array.isArray(e.relatedNodeIds) || e.relatedNodeIds.some(id => !text(id))))) return false
  const inRange = (v: unknown) => time(v) && v >= Number(e.startTimeS) && v <= Number(e.endTimeS)
  const ids = new Set<string>()
  let positions = 0
  for (const node of e.nodes) {
    if (!object(node, ['platformId', 'name', 'type', 'side', 'positionCount', 'firstTimeS', 'lastTimeS'])
      || ![node.platformId, node.name, node.type, node.side].every(text) || ids.has(String(node.platformId))
      || !count(node.positionCount) || !inRange(node.firstTimeS) || !inRange(node.lastTimeS)
      || Number(node.firstTimeS) > Number(node.lastTimeS)) return false
    ids.add(String(node.platformId))
    positions += node.positionCount
  }
  if (positions !== e.positionCount) return false
  const related = new Set(e.relatedNodeIds ?? [])
  if ([...related].some(id => ids.has(id))) return false
  const types = new Map<string, number>()
  for (const row of e.eventCounts) {
    if (!object(row, ['type', 'count']) || !text(row.type) || !count(row.count) || row.count === 0 || types.has(row.type)) return false
    types.set(row.type, row.count)
  }
  if ([...types.values()].reduce((sum, n) => sum + n, 0) !== e.eventCount) return false
  const seen = new Set<string>()
  for (const row of e.connections) {
    if (!object(row, ['eventId', 'time', 'scope', 'sourcePlatformId', 'sourceDeviceId', 'targetPlatformId', 'targetDeviceId'])
      || !text(row.eventId) || seen.has(row.eventId) || !inRange(row.time)
      || !['INTERNAL', 'INTER_PLATFORM'].includes(String(row.scope)) || typeof row.scope !== 'string'
      || !(ids.has(String(row.sourcePlatformId)) || related.has(String(row.sourcePlatformId))) || typeof row.sourcePlatformId !== 'string'
      || !(ids.has(String(row.targetPlatformId)) || related.has(String(row.targetPlatformId))) || typeof row.targetPlatformId !== 'string'
      || !text(row.sourceDeviceId) || !text(row.targetDeviceId)) return false
    seen.add(row.eventId)
  }
  for (const row of e.deviceEvents) {
    if (!object(row, ['eventId', 'type', 'time', 'platformId', 'deviceId']) || !text(row.eventId) || seen.has(row.eventId)
      || !text(row.type) || !types.has(row.type) || !inRange(row.time)
      || !text(row.platformId) || !ids.has(row.platformId) || !text(row.deviceId)) return false
    seen.add(row.eventId)
  }
  if (e.detectionEvents !== undefined) {
    if (!Array.isArray(e.detectionEvents)) return false
    for (const row of e.detectionEvents) {
      if (!isDetectionEvent(row, ids) || seen.has(row.eventId) || !types.has(row.type) || !inRange(row.time)) return false
      seen.add(row.eventId)
    }
  }
  if (e.switchEvents !== undefined) {
    if (!Array.isArray(e.switchEvents)) return false
    for (const row of e.switchEvents) {
      if (!isSwitchEvent(row) || seen.has(row.eventId) || !inRange(row.time)) return false
      seen.add(row.eventId)
    }
  }
  if (e.qualityKpis !== undefined && !isQualityKpis(e.qualityKpis)) return false
  if (e.qualityJammingDurationTrend !== undefined
    && (!time(e.qualityKpis?.jammingDurationS) || !isAggregateTrend(e.qualityJammingDurationTrend, e.qualityKpis.jammingDurationS, false))) return false
  if (e.quality !== undefined && (!isQualityDatasetProjection(e.quality) || (value.reportId.includes('-Q-') && !value.reportId.endsWith(`-Q-${e.quality.source.sha256}`)))) return false
  if (e.quality === undefined && value.reportId.includes('-Q-')) return false
  if (e.qualityConnectivityRates !== undefined && (!e.quality || !isQualityConnectivityRates(e.qualityConnectivityRates))) return false
  if (e.engineFrameArchive !== undefined && !isEngineFrameArchive(e.engineFrameArchive)) return false
  if (e.engineCsv !== undefined && !isEngineCsv(e.engineCsv)) return false
  return true
}

/** 校验引擎帧归档摘要对象结构，供报告整体校验与局部附加校验复用。 */
export function isEngineFrameArchive(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const archive = value as Record<string, unknown>
  const aggregate = archive.aggregate as Record<string, unknown> | undefined
  const allowed = ['sourceSha256', 'frameCount', 'firstSimulationTime', 'lastSimulationTime', 'missingFieldNames', 'segmentRows', 'switchRows', 'eventRows', 'detailTruncated', 'retainedDetailRows', 'detailDeferred', 'aggregate']
  if (!Object.keys(archive).every(key => allowed.includes(key)) || !hash(archive.sourceSha256) || !count(archive.frameCount)
    || ![archive.firstSimulationTime, archive.lastSimulationTime].every(value => value === null || time(value))
    || !Array.isArray(archive.missingFieldNames) || archive.missingFieldNames.some(field => !text(field))
    || !Array.isArray(archive.segmentRows) || !Array.isArray(archive.switchRows) || !Array.isArray(archive.eventRows)
    || (archive.detailTruncated !== undefined && typeof archive.detailTruncated !== 'boolean')
    || (archive.retainedDetailRows !== undefined && !count(archive.retainedDetailRows))
    || (archive.detailDeferred !== undefined && typeof archive.detailDeferred !== 'boolean')
    || (aggregate !== undefined && (!aggregate || typeof aggregate !== 'object' || Array.isArray(aggregate) || !Object.keys(aggregate).every(key => ['uniqueSingleSegmentCount', 'switchCount', 'missing', 'averageGxbDb', 'averageBer', 'averageConnectedDurationS', 'jammingDurationS', 'switchCountTrend', 'jammingDurationTrend'].includes(key)) || !count(aggregate.uniqueSingleSegmentCount) || !count(aggregate.switchCount) || !Array.isArray(aggregate.missing) || aggregate.missing.some((item: unknown) => !text(item))
      || (aggregate.averageGxbDb !== undefined && (typeof aggregate.averageGxbDb !== 'number' || !Number.isFinite(aggregate.averageGxbDb))) || (aggregate.averageBer !== undefined && (typeof aggregate.averageBer !== 'number' || !Number.isFinite(aggregate.averageBer) || aggregate.averageBer < 0 || aggregate.averageBer > 1))
      || (aggregate.averageConnectedDurationS !== undefined && (typeof aggregate.averageConnectedDurationS !== 'number' || !Number.isFinite(aggregate.averageConnectedDurationS) || aggregate.averageConnectedDurationS < 0))
      || (aggregate.jammingDurationS !== undefined && !time(aggregate.jammingDurationS))
      || (aggregate.switchCountTrend !== undefined && !isAggregateTrend(aggregate.switchCountTrend, aggregate.switchCount, true))
      || (aggregate.jammingDurationTrend !== undefined && (!time(aggregate.jammingDurationS) || !isAggregateTrend(aggregate.jammingDurationTrend, aggregate.jammingDurationS, false)))))
    || (archive.detailTruncated === true && archive.retainedDetailRows === undefined)) return false
  const row = (item: unknown, field: 'segment' | 'value', kind: 'segment' | 'switch' | 'event') => {
    if (!object(item, ['engineEpoch', 'frameId', 'simulationTime', field]) || !count(item.engineEpoch) || !isEngineFrameId(item.frameId) || !time(item.simulationTime)) return false
    const candidate = { kind: 'ENGINE_FRAME', runId: 'RUN-REPORT-VALIDATION', engineEpoch: item.engineEpoch, frameId: item.frameId, simulationTime: item.simulationTime,
      modelVersion: null, modulation: null, links: kind === 'segment' ? [item[field]] : [], jammers: [], initRouting: null,
      routing: { switches: kind === 'switch' ? [item[field]] : [], alarms: [] }, events: kind === 'event' ? [item[field]] : [] }
    return isEngineFrameSnapshot(candidate)
  }
  return archive.segmentRows.every(item => row(item, 'segment', 'segment')) && archive.switchRows.every(item => row(item, 'value', 'switch')) && archive.eventRows.every(item => row(item, 'value', 'event'))
}

function isAggregateTrend(value: unknown, total: number, integer: boolean): boolean {
  if (!Array.isArray(value) || !value.length || value.length > MAX_LOCAL_REPORT_TREND_POINTS) return false
  let previousTime = 0
  let previousValue = 0
  for (const point of value) {
    const keys = point?.breakBefore === undefined ? ['time', 'value'] : ['time', 'value', 'breakBefore']
    if (!object(point, keys) || !time(point.time) || !time(point.value) || (integer && !count(point.value))
      || (point.breakBefore !== undefined && typeof point.breakBefore !== 'boolean')
      || point.time < previousTime || point.value < previousValue) return false
    previousTime = point.time
    previousValue = point.value
  }
  return integer ? previousValue === total : Math.abs(previousValue - total) <= 1e-9
}
function isEngineCsv(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const csv = value as Record<string, unknown>
  return Object.keys(csv).length === 3 && hash(csv.sourceSha256) && Array.isArray(csv.files) && Array.isArray(csv.missing)
    && csv.files.every(file => !!file && typeof file === 'object' && !Array.isArray(file) && Object.keys(file).every(key => ['fileName', 'rowCount', 'sha256', 'status', 'skippedCount', 'reason'].includes(key)) && typeof (file as Record<string, unknown>).fileName === 'string' && count((file as Record<string, unknown>).rowCount) && hash((file as Record<string, unknown>).sha256) && ['COMPLETE', 'PARTIAL'].includes(String((file as Record<string, unknown>).status)) && count((file as Record<string, unknown>).skippedCount) && ((file as Record<string, unknown>).reason === undefined || text((file as Record<string, unknown>).reason)))
    && csv.missing.every(file => object(file, ['fileName', 'status', 'reason']) && typeof file.fileName === 'string' && file.status === 'SOURCE_MISSING' && text(file.reason))
}

function isQualityConnectivityRates(value: unknown): value is NonNullable<LocalReportEvidence['qualityConnectivityRates']> {
  if (!Array.isArray(value)) return false
  const links = new Set<string>()
  return value.every(row => object(row, ['linkId', 'value']) && text(row.linkId) && !links.has(row.linkId) && links.add(row.linkId)
    && typeof row.value === 'number' && Number.isFinite(row.value) && row.value >= 0 && row.value <= 100)
}

const SWITCH_EVENT_KEYS = ['eventId', 'time', 'demandId', 'ruleId', 'fromDeviceId', 'toDeviceId', 'fromLinkId', 'toLinkId', 'stableChecks']
function isSwitchEvent(value: unknown): value is LocalSwitchEvent {
  if (!object(value, SWITCH_EVENT_KEYS)) return false
  const nullableText = (v: unknown) => v === null || text(v)
  return text(value.eventId) && time(value.time) && text(value.demandId) && nullableText(value.ruleId)
    && text(value.fromDeviceId) && text(value.toDeviceId) && nullableText(value.fromLinkId) && nullableText(value.toLinkId)
    && (value.stableChecks === null || (Number.isSafeInteger(value.stableChecks) && Number(value.stableChecks) >= 0))
}

const KPI_KEYS = ['averageConnectedDurationS', 'averageJsrDb', 'averageBer', 'jammingDurationS'] as const
function isQualityKpis(value: unknown): value is LocalQualityKpis {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  if (!Object.keys(row).every(key => (KPI_KEYS as readonly string[]).includes(key))) return false
  const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  return (row.averageConnectedDurationS === undefined || (finite(row.averageConnectedDurationS) && Number(row.averageConnectedDurationS) >= 0))
    && (row.averageJsrDb === undefined || finite(row.averageJsrDb))
    && (row.averageBer === undefined || (finite(row.averageBer) && Number(row.averageBer) >= 0 && Number(row.averageBer) <= 1))
    && (row.jammingDurationS === undefined || (finite(row.jammingDurationS) && Number(row.jammingDurationS) >= 0))
}

export function isLocalReportExport(value: unknown): value is LocalReportExportResult {
  return object(value, ['reportId', 'generated', 'status', 'format', 'watermark', 'verifiedAt', 'filePath', 'sha256'])
    && typeof value.reportId === 'string' && /^RPT-LOCAL-[a-f0-9]{64}(?:-Q-[a-f0-9]{64})?$/.test(value.reportId)
    && value.generated === true && value.status === 'SUCCESS' && (value.format === 'HTML' || value.format === 'PDF' || value.format === 'CSV')
    && text(value.watermark) && text(value.verifiedAt) && Number.isFinite(Date.parse(value.verifiedAt))
    && text(value.filePath) && hash(value.sha256)
}

/** 报表时间只作分钟/秒显示，不改写接口秒数。 */
export function reportTime(seconds: number): string {
  const rounded = Math.round(seconds * 1000) / 1000
  return `${Math.floor(rounded / 60)}分${Number((rounded % 60).toFixed(3))}秒`
}

export const EVENT_LABELS: Record<string, string> = {
  COMM_TURNED_ON: '通信设备开启', COMM_TURNED_OFF: '通信设备关闭',
  WEAPON_TURNED_ON: '干扰设备开启', WEAPON_TURNED_OFF: '干扰设备关闭',
  WEAPON_MODE_ACTIVATED: '设备模式启用', WEAPON_MODE_DEACTIVATED: '设备模式停用',
  JAMMING_REQUEST_INITIATED: '干扰请求发起', JAMMING_REQUEST_UPDATED: '干扰请求更新', JAMMING_REQUEST_CANCELED: '干扰请求取消',
  MESSAGE_TRANSMITTED: '消息发送记录', MESSAGE_RECEIVED: '消息接收记录', MESSAGE_HOP: '消息转发记录',
  PLATFORM_ADDED: '平台登记', PLATFORM_DELETED: '平台退出', PLATFORM_INITIALIZED: '平台初始化',
  LINK_ADDED_TO_MANAGER: '通信关联登记', SIMULATION_STARTING: '仿真开始', SIMULATION_COMPLETE: '仿真结束', MOVER_TURNED_ON: '运动器开启',
  SENSOR_DETECTION_CHANGED: '侦测状态变化', SENSOR_TRACK_INITIATED: '侦测航迹建立', SENSOR_TRACK_UPDATED: '侦测航迹更新', SENSOR_TRACK_DROPPED: '侦测航迹丢失',
}

const NO_DATA = '暂无数据'

/** 频段以 MHz 展示；源文件未提供时显示“暂无数据”，不补默认值。 */
function detectionBand(min: number | null, max: number | null): string {
  if (min === null && max === null) return NO_DATA
  const mhz = (hz: number | null) => hz === null ? '?' : String(Number((hz / 1e6).toFixed(6)))
  return `${mhz(min)}～${mhz(max)} MHz`
}

const SWITCH_REASON_LABELS: Record<string, string> = {
  beyond_weitch: '超视距切换', bey_switch: '超视距切换', ber_switch: '链路劣化切换',
  alarm_switch: '链路告警切换', into_detect: '进入探测圈', release_detect: '离开探测圈',
  into_jamm: '进入干扰圈', release_jamm: '离开干扰圈',
}
const switchReasonText = (reasons: readonly string[]): string => reasons.map(reason => SWITCH_REASON_LABELS[reason] ?? reason).join('、') || NO_DATA

const SWITCH_PORT_LABELS: Record<string, string> = {
  fiber_link: '光纤',
  c_band_uplink: 'C波段',
  c_band_downlink: 'C波段',
  l_band_uplink: 'L波段',
  l_band_downlink: 'L波段',
  microwave_link: '微波',
  sat_link: '卫星',
  sat_link_a: '卫星',
  sat_link_b: '卫星',
  lazer_link: '激光',
  laser_link: '激光',
}

const REPORT_PORT_DETAIL_LABELS: Readonly<Record<string, string>> = {
  fiber_link: '光纤',
  c_band_uplink: 'C波段上行',
  c_band_downlink: 'C波段下行',
  l_band_uplink: 'L波段上行',
  l_band_downlink: 'L波段下行',
  microwave_link: '微波',
  sat_link: '卫星',
  sat_link_a: '卫星上行',
  sat_link_b: '卫星下行',
  lazer_link: '激光',
  laser_link: '激光',
}

/** 将引擎通信端口标识转为可读中文名称；未知端口保留原文。 */
export function formatReportPortLabel(port: string | null | undefined, withRaw = false): string {
  if (!port) return '未提供'
  const label = REPORT_PORT_DETAIL_LABELS[port]
  if (!label) return port
  return withRaw ? `${label}（${port}）` : label
}

export function switchPathLabel(nodes: readonly EnginePathNode[] | undefined, names: ReadonlyMap<string, string>, fallback: string | null): string {
  if (!nodes?.length) return fallback ?? NO_DATA
  const parts: string[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    parts.push(names.get(node.platformId ?? '') ?? node.platformName ?? node.platformId ?? NO_DATA)
    if (i < nodes.length - 1) {
      const port = node.outPort || nodes[i + 1]!.inPort
      const medium = port ? (SWITCH_PORT_LABELS[port] ?? port) : ''
      parts.push(medium ? ` —[${medium}]→ ` : ' → ')
    }
  }
  return parts.join('')
}

function localReportSwitchCount(evidence: LocalReportEvidence): number | undefined {
  const aggregate = evidence.engineFrameArchive?.aggregate
  if (aggregate && !aggregate.missing.includes('switchCount')) return aggregate.switchCount
  const quality = evidence.quality
  if (quality && (quality.source.switchEventsProvided === true || quality.switchEvents.length > 0)) {
    return quality.switchEvents.filter(row => row.decision === 'ACCEPTED').length
  }
  if (aggregate && !evidence.switchEvents?.length) return undefined
  return evidence.switchEvents?.length
}

export function localReportMetrics(evidence: LocalReportEvidence) {
  const quality = evidence.qualityKpis
  const engine = evidence.engineFrameArchive?.aggregate
  const connected = quality?.averageConnectedDurationS ?? engine?.averageConnectedDurationS
  const switches = localReportSwitchCount(evidence)
  const jsr = quality?.averageJsrDb ?? engine?.averageGxbDb
  const ber = quality?.averageBer ?? engine?.averageBer
  const jamming = quality?.jammingDurationS ?? engine?.jammingDurationS
  const observedEngineSwitches = engine && !engine.missing.includes('switchCount')
  return [
    { key: 'connected', label: '平均连通时长', unit: '秒', value: connected, display: kpi(connected, reportTime) },
    { key: 'switches', label: '切换次数', unit: '次', value: switches,
      display: kpi(switches, value => String(value) + (observedEngineSwitches ? '（引擎实际记录）' : '')) },
    { key: 'jsr', label: '平均干信比', unit: 'dB', value: jsr, display: kpi(jsr, value => `${value.toFixed(2)} dB`) },
    { key: 'ber', label: '平均误码率', unit: '比率', value: ber, display: kpi(ber, value => value.toExponential(2)) },
    { key: 'jamming', label: '干扰持续时长', unit: '秒', value: jamming, display: kpi(jamming, reportTime) },
  ] as const
}

/** 展示和导出使用同一组表格，避免导出重新计算或混入其他报告。 */
export function localReportTables(e: LocalReportEvidence, keepCsvLabels = false): Array<{ title: string; columns: string[]; rows: string[][] }> {
  const names = new Map(e.nodes.map(node => [node.platformId, node.name]))
  const name = (id: string) => `${names.get(id) ?? id}（${id}）`
  const events = new Map(e.eventCounts.map(row => [row.type, row.count]))
  const nativeSwitches = e.engineFrameArchive?.switchRows ?? []
  return [
    { title: '汇总', columns: ['统计项', '结果'], rows: [
      ['统计范围', `${reportTime(e.startTimeS)}～${reportTime(e.endTimeS)}`], ['结束事件', e.simulationComplete ? '已记录' : '未记录（当前快照）'],
      ['登记节点', String(e.nodes.length)], ['有效位置记录', String(e.positionCount)], ['跳过的位置异常记录', String(e.positionIssueCount)],
      ['位置文件尾部未完成行', e.waitingForPositionLine ? '有，未纳入统计' : '无'], ['事件记录', String(e.eventCount)], ['事件解析警告', String(e.eventWarningCount)],
      ['逐消息回放明细', e.messageDetailsComplete === false ? `未装入快照（${e.messageDetailEventCount} 条消息已计入分类统计和来源摘要）` : '完整'],
      ['通信关联登记明细（包含平台内部关联）', (events.get('LINK_ADDED_TO_MANAGER') ?? e.connections.length) > e.connections.length
        ? `${events.get('LINK_ADDED_TO_MANAGER')}（已展示前 ${e.connections.length} 条）`
        : String(e.connections.length)],
      ['消息发送记录', String(events.get('MESSAGE_TRANSMITTED') ?? 0)], ['消息接收记录', String(events.get('MESSAGE_RECEIVED') ?? 0)],
      ['通信设备关闭记录', String(events.get('COMM_TURNED_OFF') ?? 0)], ['干扰请求发起记录', String(events.get('JAMMING_REQUEST_INITIATED') ?? 0)],
      ...localReportMetrics(e).map(metric => [metric.label, metric.display]),
      ...engineAggregateSummary(e, keepCsvLabels),
    ] },
    { title: '节点与位置', columns: ['节点', '类型', '阵营原值', '位置记录数', '首条位置时刻', '末条位置时刻'], rows: e.nodes.map(node => [name(node.platformId), node.type, node.side, String(node.positionCount), node.positionCount ? reportTime(node.firstTimeS) : '无位置记录', node.positionCount ? reportTime(node.lastTimeS) : '无位置记录']) },
    { title: '通信关联登记', columns: ['事件编号', '登记时刻', '范围', '发送端', '发送设备', '接收端', '接收设备'], rows: e.connections.map(row => [row.eventId, reportTime(row.time), row.scope === 'INTERNAL' ? '平台内部' : '跨平台', name(row.sourcePlatformId), row.sourceDeviceId, name(row.targetPlatformId), row.targetDeviceId]) },
    { title: '设备与干扰请求', columns: ['事件编号', '时刻', '事件', '平台', '设备'], rows: e.deviceEvents.map(row => [row.eventId, reportTime(row.time), `${EVENT_LABELS[row.type] ?? row.type}（${row.type}）`, name(row.platformId), row.deviceId]) },
    { title: '事件分类', columns: ['事件', '原始类型', '记录数'], rows: e.eventCounts.map(row => [EVENT_LABELS[row.type] ?? row.type, row.type, String(row.count)]) },
    { title: 'ESM 侦测事件', columns: ['事件编号', '时刻', '事件', '侦测平台', '传感器', '目标', '频段', '概率', '结论'],
      rows: (e.detectionEvents ?? []).map(row => [row.eventId, reportTime(row.time), EVENT_LABELS[row.type] ?? row.type, name(row.platformId), row.sensorId,
        row.targetPlatformId === null ? NO_DATA : name(row.targetPlatformId), detectionBand(row.frequencyMinHz, row.frequencyMaxHz),
        row.probability === null ? NO_DATA : row.probability.toFixed(3), row.detected === null ? NO_DATA : row.detected ? '侦测到目标' : '未侦测到目标']) },
    { title: '链路切换事件', columns: ['事件编号', '时刻', '业务', '切换原因', '原路径', '新路径'],
      rows: e.switchEvents !== undefined && e.switchEvents.length > 0
        ? e.switchEvents.map(row => [row.eventId, reportTime(row.time), row.demandId, row.ruleId ?? NO_DATA,
          row.fromLinkId ?? row.fromDeviceId, row.toLinkId ?? row.toDeviceId])
        // 引擎帧归档的 routing.switches 是实际切换记录；没有运行日志切换事件时不能留空表。
        : nativeSwitches.length ? nativeSwitches.map((row, index) => [
          // 对用户展示稳定序号，不把引擎内部 epoch/frame/序号拼成难读的事件号。
          `切换-${String(index + 1).padStart(3, '0')}`, reportTime(row.simulationTime),
          row.value.direction === 'FORWARD' ? '前向' : '反向',
          switchReasonText([...new Set(row.value.reasons.flatMap(reason => reason.reasons))]),
          switchPathLabel(row.value.oldNodes, names, row.value.oldPathId),
          switchPathLabel(row.value.nodes, names, row.value.pathId),
        ]) : (e.quality?.switchEvents ?? []).filter(row => row.decision === 'ACCEPTED').map(row => [
          row.eventId, reportTime(row.time), row.direction === 'FORWARD' ? '前向' : '反向',
          switchReasonText([row.reason]), row.oldLinkId, row.newLinkId,
        ]) },
    ...(e.quality === undefined ? [] : [
      { title: '质量数据来源', columns: ['项目', '值'], rows: [
        ['来源文件', e.quality.source.fileName], ['来源 SHA-256', e.quality.source.sha256], ['导入时刻', e.quality.source.importedAt],
        ['帧编号来源', e.quality.source.frameIdKind === 'PROVIDED' ? '源文件提供' : '导入顺序生成'], ['期望采样间隔', `${e.quality.expectedStepS} 秒`],
        ['质量样本数', String(e.quality.samples.length)], ['源文件切换事件集合', e.quality.source.switchEventsProvided === true || e.quality.switchEvents.length ? '已提供' : '未提供'], ['源文件切换事件数', e.quality.source.switchEventsProvided === true || e.quality.switchEvents.length ? String(e.quality.switchEvents.length) : NO_DATA],
        ['已接受切换事件数', String(e.quality.switchEvents.filter(row => row.decision === 'ACCEPTED').length)], ['已拒绝切换事件数', String(e.quality.switchEvents.filter(row => row.decision === 'REJECTED').length)],
      ] },
      { title: '链路质量测量', columns: ['时刻', '帧', '链路', '发送节点', '接收节点', '状态', 'GXB', keepCsvLabels ? 'BER' : '误码率', '干扰活动'], rows: e.quality.samples.map(row => [
        reportTime(row.time), String(row.frameId), row.linkId, name(row.sourcePlatform), name(row.destPlatform), row.linkStatus,
        row.jsrDb.toFixed(3), row.ber.toExponential(3), row.interferenceActive === undefined ? NO_DATA : row.interferenceActive ? '是' : '否',
      ]) },
      { title: '质量源文件切换事件', columns: ['事件编号', '时刻', '原链路', '新链路', ...(keepCsvLabels ? ['旧 BER', '新 BER'] : ['原误码率', '新误码率']), '稳定帧', '决策', '原因'], rows: e.quality.switchEvents.map(row => [
        row.eventId, reportTime(row.time), row.oldLinkId, row.newLinkId, row.oldBer.toExponential(3), row.newBer.toExponential(3), String(row.stabilityFrames), row.decision === 'ACCEPTED' ? '接受' : '拒绝', row.reason,
      ]) },
    ]),
  ]
}

function kpi(value: number | undefined, format: (value: number) => string): string {
  return typeof value === 'number' && Number.isFinite(value) ? format(value) : NO_DATA
}

/** Complete-archive engine metrics have their own labels so they are never confused with quality-file KPIs. */
export function engineAggregateSummary(evidence: LocalReportEvidence, keepCsvLabels = false): string[][] {
  const aggregate = evidence.engineFrameArchive?.aggregate
  if (!aggregate) return []
  return [
    ['引擎完整流唯一单段有效样本', `${aggregate.uniqueSingleSegmentCount} 条`],
    ['引擎完整流平均GXB', kpi(aggregate.averageGxbDb, value => `${value.toFixed(2)} dB（引擎实测）`)],
    [keepCsvLabels ? '引擎完整流平均BER' : '引擎完整流平均误码率', kpi(aggregate.averageBer, value => value.toExponential(2))],
    ['引擎路由切换记录', aggregate.missing.includes('switchCount') ? NO_DATA : `${aggregate.switchCount} 条（引擎实际记录，不代表成功率）`],
  ]
}

/** 图表来源说明的补充上下文；仅在调用方确知报告身份与来源摘要时传入。 */
export interface LocalReportChartContext { reportId?: string; runId?: string; resultId?: string; sourceSha256?: string }

/**
 * 图表与导出共用已应用的范围，不读取尚未提交的筛选输入。传入 context 时在既有范围文本后
 * 追加运行/结果标识、来源摘要、节点与链路（全部也写明）及端点语义，旧调用保持原文本。
 */
export function localReportChartRange(evidence: LocalReportEvidence, fileName: string, filter?: LocalReportFilter, context?: LocalReportChartContext): string {
  const selection = [filter?.nodeId && `节点 ${filter.nodeId}`, filter?.linkId && `链路 ${filter.linkId}`, filter?.stage && `阶段 ${filter.stage}`].filter(Boolean)
  const legacy = `${fileName} · ${filter ? '筛选范围' : '完整快照'} · ${reportTime(filter?.from ?? evidence.startTimeS)}～${reportTime(filter?.to ?? evidence.endTimeS)}${selection.length ? ` · ${selection.join(' · ')}` : ''}`
  if (context === undefined) return legacy
  const identity = context.resultId ?? context.runId ?? context.reportId ?? '未提供'
  const scope = `节点 ${filter?.nodeId ?? '全部'} · 链路 ${filter?.linkId ?? '全部'} · 阶段 ${filter?.stage ?? '全部'}`
  return `${legacy} · 结果 ${identity} · 来源 SHA-256 ${context.sourceSha256 ?? '未提供'} · ${scope} · 时间范围含首尾端点`
}
