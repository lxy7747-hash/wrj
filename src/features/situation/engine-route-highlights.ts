import type { EngineCandidatePathDecision, EngineFrameSnapshot, EngineJammer, EngineLinkSegment, EnginePathNode, EngineRoute, EngineRouteSwitch, UiLinkStatus } from '../../contracts/domain-models'

export type EngineRouteResolution = {
  linkIds: string[]
  totalHops: number
  resolvedHops: number
}

export type EngineSwitchHighlights = {
  before: EngineRouteResolution
  after: EngineRouteResolution
  /** 切出当帧观测到的旧路径逐跳状态（键为 `${sourcePlatformId}->${targetPlatformId}`），用于多跳中继链保留红线时避免把正常馈电段染红。 */
  beforeHopStatuses?: Record<string, UiLinkStatus>
}

export const ROUTE_EVIDENCE_FRAME_LIMIT = 200
/** 受扰/劣化切出的旧链路在界面上标红驻留的帧数上限，超过后自动消失。 */
export const OUTAGE_LINK_RETENTION_FRAMES = 15
/** @deprecated 兼容既有导出名；实际按帧数差（OUTAGE_LINK_RETENTION_FRAMES）驻留。 */
export const OUTAGE_LINK_RETENTION_SECONDS = OUTAGE_LINK_RETENTION_FRAMES
export type ConfiguredLinkSwitchState = 'BEFORE' | 'AFTER' | 'BOTH'

/** 切出旧链路在切换前（或切换当帧）冻结的完整段级指标快照。 */
export interface EngineLinkPreSwitchSnapshot {
  frameId: number
  simulationTime: number
  segments: EngineLinkSegment[]
  modelVersion?: string | null
  modulation?: string | null
}

const UNDETECTED_STATUSES = new Set(['OFF', 'NOT_DETECTED', 'UNDETECTED', 'NO_TARGET', 'NONE', 'IDLE'])

function isJammerDetecting(jammer: EngineJammer): boolean {
  return jammer.detectStatus === 'DETECTED'
    || jammer.detections.length > 0
    || (Boolean(jammer.detectStatus) && !UNDETECTED_STATUSES.has(jammer.detectStatus!))
}

function isJammerActivelySuppressing(jammer: EngineJammer): boolean {
  const hasJamOn = jammer.actions.some(action => {
    const code = action.action?.toUpperCase()
    return code === 'JAM_ON' || code === 'START'
  })
  if (hasJamOn) return true
  const hasJamOff = jammer.actions.some(action => {
    const code = action.action?.toUpperCase()
    return code === 'JAM_OFF' || code === 'STOP'
  })
  if (hasJamOff || jammer.deviceStatus !== 'ON') return false
  return !isJammerDetecting(jammer)
}

/** 判断当前引擎帧是否仍处于活跃干扰期（活跃压制、链路存在干扰损耗或路由告警）。 */
export function hasActiveFrameInterference(frame: EngineFrameSnapshot | null | undefined): boolean {
  if (!frame) return false
  if (frame.routing.alarms.length > 0) return true
  if (frame.links.some(segment => (typeof segment.losses.jammingDb === 'number' && Number.isFinite(segment.losses.jammingDb) && segment.losses.jammingDb > 0)
    || ((segment.status === 'DEGRADED' || segment.status === 'DOWN') && segment.inputTrace.jammers.length > 0))) {
    return true
  }
  if (frame.jammers.some(isJammerActivelySuppressing)) return true
  return frame.events.some(event => event.type?.trim().toLowerCase() === 'into_jamm')
}
export interface EngineSwitchEntry {
  frameId: number
  simulationTime: number
  route: EngineRouteSwitch
  resolution?: EngineSwitchHighlights
  /** 切换发生当帧与该路由相关的链路段快照，用于跨帧保留触发阈值实测值。 */
  frameLinks?: readonly EngineLinkSegment[]
  /** 按旧链路 ID 冻结的切换前完整段级指标快照，供停用驻留期点击查看切换前状态数值。 */
  beforeSnapshots?: Record<string, EngineLinkPreSwitchSnapshot>
  /** 同帧匹配的候选路径比选明细（来自 candi_paths）。 */
  candidateDecision?: EngineCandidatePathDecision
}

/** 按路径 ID 或方向 + 无人机平台名匹配同帧 candi_paths 候选比选明细。 */
export function matchCandidateDecisionForSwitch(
  candiPaths: readonly EngineCandidatePathDecision[] | undefined,
  route: Pick<EngineRouteSwitch, 'pathId' | 'direction' | 'sourcePlatformId' | 'targetPlatformId'>,
): EngineCandidatePathDecision | undefined {
  if (!candiPaths?.length) return undefined
  const bySelected = candiPaths.find(item =>
    item.direction === route.direction
    && Boolean(item.newSelected)
    && item.newSelected === route.pathId,
  )
  if (bySelected) return bySelected
  const uavId = route.direction === 'REVERSE' ? route.sourcePlatformId : route.targetPlatformId
  const normalize = (value: string | null | undefined) => value?.replace(/[^a-z0-9]/gi, '').toLowerCase() ?? ''
  const targetNorm = normalize(uavId)
  if (!targetNorm) return undefined
  return candiPaths.find(item => item.direction === route.direction && normalize(item.uavName) === targetNorm)
}

/** 稳定标识一条切换记录，供面板选中高亮与地图联动对照。 */
export function engineSwitchKey(entry: Pick<EngineSwitchEntry, 'frameId' | 'simulationTime' | 'route'>): string {
  return `${entry.frameId}:${entry.simulationTime}:${entry.route.direction}:${entry.route.pathId}:${entry.route.oldPathId ?? ''}`
}

/** 有事件帧的解析结果时沿用至下次切换；旧响应只允许在事件当帧解析。 */
export function latestMapSwitches(frame: EngineFrameSnapshot | null, latest?: EngineSwitchEntry): Map<string, ConfiguredLinkSwitchState> {
  const states = new Map<string, ConfiguredLinkSwitchState>()
  if (!frame || !latest || latest.frameId > frame.frameId || latest.simulationTime > frame.simulationTime) return states
  const resolved = latest.resolution ?? (latest.frameId === frame.frameId
    ? resolveEngineSwitchHighlights(frame, latest.route.oldNodes, latest.route.nodes) : undefined)
  if (!resolved) return states
  for (const id of resolved.before.linkIds) states.set(id, 'BEFORE')
  for (const id of resolved.after.linkIds) states.set(id, states.has(id) ? 'BOTH' : 'AFTER')
  return states
}

/** 将单帧内的链路段按关联链路 ID 分组，生成可冻结的段级快照索引。 */
export function collectFrameSegmentsByLinkId(frame: EngineFrameSnapshot): Map<string, EngineLinkPreSwitchSnapshot> {
  const grouped = new Map<string, EngineLinkSegment[]>()
  for (const segment of frame.links) {
    const ids = new Set<string>(segment.linkIds.filter(id => Boolean(id)))
    if (segment.linkId) ids.add(segment.linkId)
    for (const id of ids) {
      const list = grouped.get(id)
      if (list) list.push(segment)
      else grouped.set(id, [segment])
    }
  }
  const snapshots = new Map<string, EngineLinkPreSwitchSnapshot>()
  for (const [id, segments] of grouped) {
    snapshots.set(id, {
      frameId: frame.frameId,
      simulationTime: frame.simulationTime,
      segments: segments.map(segment => structuredClone(segment)),
      ...(frame.modelVersion !== undefined ? { modelVersion: frame.modelVersion } : {}),
      ...(frame.modulation !== undefined ? { modulation: frame.modulation } : {}),
    })
  }
  return snapshots
}

/** 为切出旧链路构建冻结的切换前快照：优先取切换当帧的旧段，若当帧已不再上报则回退至切换前最近一帧。 */
export function buildSwitchBeforeSnapshots(
  beforeLinkIds: readonly string[],
  eventFrame: EngineFrameSnapshot | null | undefined,
  priorSnapshots?: ReadonlyMap<string, EngineLinkPreSwitchSnapshot>,
): Record<string, EngineLinkPreSwitchSnapshot> | undefined {
  if (!beforeLinkIds.length) return undefined
  const current = eventFrame ? collectFrameSegmentsByLinkId(eventFrame) : undefined
  const result: Record<string, EngineLinkPreSwitchSnapshot> = {}
  for (const linkId of beforeLinkIds) {
    const candidate = current?.get(linkId) ?? priorSnapshots?.get(linkId)
    if (!candidate?.segments.length) continue
    result[linkId] = {
      frameId: candidate.frameId,
      simulationTime: candidate.simulationTime,
      segments: candidate.segments.map(segment => structuredClone(segment)),
      ...(candidate.modelVersion !== undefined ? { modelVersion: candidate.modelVersion } : {}),
      ...(candidate.modulation !== undefined ? { modulation: candidate.modulation } : {}),
    }
  }
  return Object.keys(result).length > 0 ? result : undefined
}

/** 汇总地图的切换状态标注：选中历史切换时展示该条记录，否则融合最近一次切换与 15 帧内全部驻留标红旧链路。 */
export function resolveMapSwitchStates(
  frame: EngineFrameSnapshot | null | undefined,
  switches: readonly EngineSwitchEntry[],
  selectedSwitch?: EngineSwitchEntry | null,
): Map<string, ConfiguredLinkSwitchState> {
  if (!frame) return new Map()
  if (selectedSwitch) return latestMapSwitches(frame, selectedSwitch)
  const latest = switches.at(-1)
  const states = latestMapSwitches(frame, latest)
  if (latest && frame.frameId - latest.frameId > OUTAGE_LINK_RETENTION_FRAMES) {
    for (const [id, state] of states) {
      if (state === 'BEFORE') states.delete(id)
    }
  }
  for (const id of resolveRetainedOutageStatuses(frame, switches).keys()) {
    if (!states.has(id)) states.set(id, 'BEFORE')
  }
  return states
}

type RetainedOutageRecord = {
  linkIds: string[]
  status: 'DOWN' | 'DEGRADED'
  frameId: number
  simulationTime: number
  hopStatuses?: Record<string, UiLinkStatus>
  beforeSnapshots?: Record<string, EngineLinkPreSwitchSnapshot>
}

export interface RetainedOutageDetail {
  status: 'DOWN' | 'DEGRADED'
  frameId: number
  simulationTime: number
  snapshot?: EngineLinkPreSwitchSnapshot
}

function collectRetainedOutages(
  frame: EngineFrameSnapshot | null | undefined,
  switches: readonly EngineSwitchEntry[],
): RetainedOutageRecord[] {
  if (!frame || !switches.length) return []

  const byFlow = new Map<string, RetainedOutageRecord>()

  for (const entry of switches) {
    if (entry.frameId > frame.frameId || entry.simulationTime > frame.simulationTime) continue
    const resolved = entry.resolution ?? (entry.frameId === frame.frameId
      ? resolveEngineSwitchHighlights(frame, entry.route.oldNodes, entry.route.nodes)
      : undefined)
    if (!resolved) continue

    const flowKey = `${entry.route.direction}:${entry.route.sourcePlatformId ?? entry.route.sourceName ?? ''}:${entry.route.targetPlatformId ?? entry.route.targetName ?? ''}`
    const afterSet = new Set(resolved.after.linkIds)
    if (afterSet.size > 0) {
      for (const [key, value] of byFlow) {
        const remaining = value.linkIds.filter(id => !afterSet.has(id))
        if (remaining.length === 0) byFlow.delete(key)
        else if (remaining.length !== value.linkIds.length) byFlow.set(key, { ...value, linkIds: remaining })
      }
    }

    const reasons = entry.route.reasons.flatMap(item => item.reasons)
    const isRangeHandoff = reasons.some(code => code === 'bey_switch' || code === 'beyond_weitch')
    const outageStatus: 'DOWN' | 'DEGRADED' | null = isRangeHandoff
      ? null
      : reasons.includes('ber_switch')
        ? 'DOWN'
        : reasons.includes('alarm_switch')
          ? 'DEGRADED'
          : null

    const brokenBefore = resolved.before.linkIds.filter(id => !afterSet.has(id))
    if (outageStatus && brokenBefore.length > 0) {
      byFlow.set(flowKey, {
        linkIds: brokenBefore,
        status: outageStatus,
        frameId: entry.frameId,
        simulationTime: entry.simulationTime,
        hopStatuses: resolved.beforeHopStatuses,
        beforeSnapshots: entry.beforeSnapshots,
      })
    } else {
      byFlow.delete(flowKey)
    }
  }

  return [...byFlow.values()].filter(({ frameId }) => (
    frame.frameId >= frameId && frame.frameId - frameId <= OUTAGE_LINK_RETENTION_FRAMES
  ))
}

/**
 * 引擎因受扰/误码超限（ber_switch / alarm_switch，排除纯超视距交接 bey_switch）切出旧链路后，
 * 后续帧 frame.links 只上报新激活路径，旧链路会从当前帧中消失。
 * 按（方向 + 源/目标平台）保留最近一次因质量/干扰切出的旧链路异常状态（DOWN / DEGRADED）：
 * - 严格按帧数差驻留 OUTAGE_LINK_RETENTION_FRAMES（15 帧）后自动消失，不受场景内其他干扰持续活跃影响；
 * - 若期间该链路被后续切换重新启用，立即清除其标红驻留状态。
 */
export function resolveRetainedOutageStatuses(
  frame: EngineFrameSnapshot | null | undefined,
  switches: readonly EngineSwitchEntry[],
): Map<string, 'DOWN' | 'DEGRADED'> {
  const result = new Map<string, 'DOWN' | 'DEGRADED'>()
  for (const { linkIds, status } of collectRetainedOutages(frame, switches)) {
    for (const id of linkIds) {
      const existing = result.get(id)
      if (!existing || status === 'DOWN') result.set(id, status)
    }
  }
  return result
}

/** 提取 15 帧驻留期内各标红旧链路的状态与切换前完整指标快照，供点击弹窗直接回显切换前数值。 */
export function resolveRetainedOutageDetails(
  frame: EngineFrameSnapshot | null | undefined,
  switches: readonly EngineSwitchEntry[],
): Map<string, RetainedOutageDetail> {
  const result = new Map<string, RetainedOutageDetail>()
  for (const record of collectRetainedOutages(frame, switches)) {
    for (const id of record.linkIds) {
      const snapshot = record.beforeSnapshots?.[id]
      const existing = result.get(id)
      if (!existing || record.frameId > existing.frameId || (record.frameId === existing.frameId && record.status === 'DOWN')) {
        result.set(id, {
          status: record.status,
          frameId: record.frameId,
          simulationTime: record.simulationTime,
          ...(snapshot ? { snapshot } : existing?.snapshot ? { snapshot: existing.snapshot } : {}),
        })
      } else if (!existing.snapshot && snapshot) {
        result.set(id, { ...existing, snapshot })
      }
    }
  }
  return result
}

/** 提取各保留异常链路在切出当帧记录的逐跳状态，供多跳链路在旧段退出当前帧后继续精确分跳着色。 */
export function resolveRetainedOutageHopStatuses(
  frame: EngineFrameSnapshot | null | undefined,
  switches: readonly EngineSwitchEntry[],
): Map<string, Record<string, UiLinkStatus>> {
  const result = new Map<string, Record<string, UiLinkStatus>>()
  const rank = (value: UiLinkStatus): number => value === 'DOWN' ? 3 : value === 'DEGRADED' ? 2 : 1
  for (const { linkIds, hopStatuses } of collectRetainedOutages(frame, switches)) {
    if (!hopStatuses) continue
    for (const id of linkIds) {
      const merged = result.get(id) ?? {}
      for (const [hopKey, hopStatus] of Object.entries(hopStatuses)) {
        const existing = merged[hopKey]
        if (!existing || rank(hopStatus) > rank(existing)) merged[hopKey] = hopStatus
      }
      result.set(id, merged)
    }
  }
  return result
}

/** 当前源只含一帧时仍按用户给出的闭区间筛选；反向区间明确为空。 */
export function includesEngineSimulationTime(simulationTime: number, start?: number, end?: number): boolean {
  if (!Number.isFinite(simulationTime)) return false
  if (start !== undefined && end !== undefined && start > end) return false
  return (start === undefined || simulationTime >= start) && (end === undefined || simulationTime <= end)
}

/**
 * 将路由相邻节点与本帧设备段严格按平台及端口匹配。
 * 只有一条设备段且其仅关联一条场景链路时才返回场景链路 ID；缺失或歧义都不猜测。
 */
export function resolveEngineRouteLinks(frame: EngineFrameSnapshot | null | undefined, nodes: EnginePathNode[]): EngineRouteResolution {
  return resolveRouteFromEvidence(nodes, frame ? buildFrameRouteEvidence(frame) : new Map())
}

/** 同一切换事件的前后路径独立解析，不把未解析的段补成场景链路。 */
export function resolveEngineSwitchHighlights(frame: EngineFrameSnapshot | null | undefined, oldNodes: EnginePathNode[], newNodes: EnginePathNode[]): EngineSwitchHighlights {
  return resolveSwitchFromPriorFrames(frame, oldNodes, newNodes, [])
}

/**
 * 单帧的一个跳段证据：键由端点平台与端口确定，值是该跳唯一对应的场景链路，
 * `null` 表示该跳存在设备段但关联多条链路（歧义），缺省表示该帧没有这段。
 */
export type EngineRouteHopEvidence = ReadonlyMap<string, string | null>

export interface EngineRouteEvidenceFrame {
  runId?: string
  engineEpoch?: number
  frameId: number
  simulationTime?: number
  hops: EngineRouteHopEvidence
}

/** 由相邻节点生成跳键；任一端点或端口缺失时返回 undefined，禁止仅按平台名推断。 */
export function engineHopKey(source: EnginePathNode, target: EnginePathNode): string | undefined {
  if (!source.platformId || !source.outPort || !target.platformId || !target.inPort) return undefined
  return JSON.stringify([source.platformId, source.outPort, target.platformId, target.inPort])
}

/** 从一帧设备段构造跳段证据图：同跳唯一设备段且仅关联一条链路才记为唯一映射。 */
export function buildFrameRouteEvidence(frame: EngineFrameSnapshot): EngineRouteHopEvidence {
  const groups = new Map<string, EngineLinkSegment[]>()
  for (const segment of frame.links) {
    if (!segment.sourcePlatformId || !segment.sourcePort || !segment.targetPlatformId || !segment.targetPort) continue
    const key = JSON.stringify([segment.sourcePlatformId, segment.sourcePort, segment.targetPlatformId, segment.targetPort])
    groups.set(key, [...(groups.get(key) ?? []), segment])
  }
  const evidence = new Map<string, string | null>()
  for (const [key, segments] of groups) {
    evidence.set(key, segments.length === 1 && segments[0]!.linkIds.length === 1 ? segments[0]!.linkIds[0]! : null)
  }
  return evidence
}

function resolveRouteFromEvidence(nodes: EnginePathNode[], evidence: EngineRouteHopEvidence): EngineRouteResolution {
  const totalHops = Math.max(nodes.length - 1, 0)
  const linkIds: string[] = []
  let resolvedHops = 0
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const key = engineHopKey(nodes[index]!, nodes[index + 1]!)
    if (key === undefined) continue
    const value = evidence.get(key)
    if (value === undefined || value === null) continue
    if (!linkIds.includes(value)) linkIds.push(value)
    resolvedHops += 1
  }
  return { linkIds, totalHops, resolvedHops }
}

export function resolveRouteHopStatusesFromSegments(
  segments: readonly EngineLinkSegment[] | null | undefined,
  nodes: readonly EnginePathNode[],
): Record<string, UiLinkStatus> | undefined {
  if (!segments?.length || nodes.length < 2) return undefined
  const result: Record<string, UiLinkStatus> = {}
  for (let i = 1; i < nodes.length; i += 1) {
    const source = nodes[i - 1]!
    const target = nodes[i]!
    if (!source.platformId || !target.platformId) continue
    const candidates = source.outPort && target.inPort
      ? segments.filter(seg =>
          seg.sourcePlatformId === source.platformId
          && seg.targetPlatformId === target.platformId
          && seg.sourcePort === source.outPort
          && seg.targetPort === target.inPort,
        )
      : segments.filter(seg =>
          seg.sourcePlatformId === source.platformId
          && seg.targetPlatformId === target.platformId,
        )
    const statuses = candidates
      .filter(seg => !seg.error && (seg.status === 'UP' || seg.status === 'DEGRADED' || seg.status === 'DOWN'))
      .map(seg => seg.status as UiLinkStatus)
    if (!statuses.length) continue
    result[`${source.platformId}->${target.platformId}`] = statuses.includes('DOWN')
      ? 'DOWN'
      : statuses.includes('DEGRADED')
        ? 'DEGRADED'
        : 'UP'
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function resolveRouteHopStatuses(
  eventFrame: EngineFrameSnapshot | null | undefined,
  nodes: readonly EnginePathNode[],
): Record<string, UiLinkStatus> | undefined {
  return resolveRouteHopStatusesFromSegments(eventFrame?.links, nodes)
}

/** 历史证据由近及远，找到所需跳段即停止。显式歧义（null）同样终止该跳的回查。 */
export function resolveSwitchFromPriorFrames(
  eventFrame: EngineFrameSnapshot | null | undefined, oldNodes: EnginePathNode[], newNodes: EnginePathNode[],
  previous: Iterable<EngineRouteHopEvidence>,
): EngineSwitchHighlights {
  const evidence = new Map(eventFrame ? buildFrameRouteEvidence(eventFrame) : [])
  const missing = new Set<string>()
  for (const nodes of [oldNodes, newNodes]) {
    for (let i = 1; i < nodes.length; i++) {
      const key = engineHopKey(nodes[i - 1]!, nodes[i]!)
      if (key !== undefined && !evidence.has(key)) missing.add(key)
    }
  }
  if (eventFrame && missing.size) {
    for (const hops of previous) {
      for (const key of missing) {
        const value = hops.get(key)
        if (value === undefined) continue
        evidence.set(key, value)
        missing.delete(key)
      }
      if (!missing.size) break
    }
  }
  const beforeHopStatuses = resolveRouteHopStatuses(eventFrame, oldNodes)
  return {
    before: resolveRouteFromEvidence(oldNodes, evidence),
    after: resolveRouteFromEvidence(newNodes, evidence),
    ...(beforeHopStatuses ? { beforeHopStatuses } : {}),
  }
}

export function resolveEngineSwitchHighlightsWithEvidence(
  eventFrame: EngineFrameSnapshot | null | undefined,
  oldNodes: EnginePathNode[],
  newNodes: EnginePathNode[],
  priorEvidence: readonly EngineRouteEvidenceFrame[] = [],
): EngineSwitchHighlights {
  function* newestFirst() {
    for (let i = priorEvidence.length - 1; i >= 0; i--) yield priorEvidence[i]!.hops
  }
  return resolveSwitchFromPriorFrames(eventFrame, oldNodes, newNodes, newestFirst())
}

export function resolveEngineRouteLinksWithEvidence(
  eventFrame: EngineFrameSnapshot | null | undefined, nodes: EnginePathNode[], priorEvidence: readonly EngineRouteEvidenceFrame[] = [],
): EngineRouteResolution {
  return resolveEngineSwitchHighlightsWithEvidence(eventFrame, nodes, [], priorEvidence).before
}

export interface ActiveEngineRoute {
  key: string
  /** 当前最新生效的路由（若从未切换则等于初始热链）。 */
  currentRoute: EngineRoute
  /** 仿真初始热链（仅凭切换记录推导出且无对应 initRouting 时为 null）。 */
  initialRoute: EngineRoute | null
  /** 无 initRouting 时保留首次切换前的旧跳点作为初始路径参考。 */
  fallbackInitialNodes: EnginePathNode[]
  /** 累计切换次数。 */
  switchCount: number
  /** 最近一次切换的仿真时刻（秒）。 */
  lastSwitchTime: number | null
  /** 最近一次对应的切换条目，供地图高亮联动。 */
  lastSwitchEntry: EngineSwitchEntry | null
}

function hasOverlappingTransTypes(a: readonly string[], b: readonly string[]): boolean {
  if (!a.length || !b.length) return true
  const setA = new Set(a.filter(Boolean))
  return b.some(item => setA.has(item))
}

/**
 * 将引擎的初始热链与历史切换记录按时间顺序叠加，推导每条业务当前的生效路由。
 * 匹配优先级：1) oldPathId 命中当前 pathId（支持连续多次链式切换）；2) pathId 命中（去重同帧）；
 * 3) 同方向、同起止节点且承载业务有交集；4) 未命中初始热链时由切换记录补齐。
 */
export function deriveActiveEngineRoutes(
  initRouting: readonly EngineRoute[] | null | undefined,
  switches: readonly EngineSwitchEntry[],
): ActiveEngineRoute[] {
  const entries: ActiveEngineRoute[] = (initRouting ?? []).map((route, index) => ({
    key: route.pathId || `init:${index}:${route.direction}:${route.sourcePlatformId ?? ''}->${route.targetPlatformId ?? ''}`,
    currentRoute: route,
    initialRoute: route,
    fallbackInitialNodes: [],
    switchCount: 0,
    lastSwitchTime: null,
    lastSwitchEntry: null,
  }))

  const chronological = switches
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.simulationTime - b.entry.simulationTime)
      || (a.entry.frameId - b.entry.frameId)
      || (a.index - b.index))
    .map(item => item.entry)

  for (const sw of chronological) {
    const route = sw.route
    let target = route.oldPathId
      ? entries.find(item => item.currentRoute.pathId === route.oldPathId)
      : undefined
    if (!target && route.pathId) {
      target = entries.find(item => item.currentRoute.pathId === route.pathId)
    }
    if (!target && route.sourcePlatformId && route.targetPlatformId) {
      target = entries.find(item =>
        item.currentRoute.direction === route.direction
        && item.currentRoute.sourcePlatformId === route.sourcePlatformId
        && item.currentRoute.targetPlatformId === route.targetPlatformId
        && hasOverlappingTransTypes(item.currentRoute.transTypes, route.transTypes),
      )
    }

    if (target) {
      const sameEvent = target.lastSwitchEntry
        && target.lastSwitchEntry.frameId === sw.frameId
        && target.currentRoute.pathId === route.pathId
      target.currentRoute = {
        ...route,
        transTypes: route.transTypes.length ? route.transTypes : target.currentRoute.transTypes,
      }
      if (!sameEvent) {
        target.switchCount += 1
        target.lastSwitchTime = sw.simulationTime
        target.lastSwitchEntry = sw
      }
    } else {
      entries.push({
        key: route.pathId || engineSwitchKey(sw),
        currentRoute: route,
        initialRoute: null,
        fallbackInitialNodes: route.oldNodes,
        switchCount: 1,
        lastSwitchTime: sw.simulationTime,
        lastSwitchEntry: sw,
      })
    }
  }

  // 已发生切换的路由排在前面（按最近切换时刻倒序），未切换的初始热链按原顺序排在后面。
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const aSwitched = a.entry.switchCount > 0 ? 1 : 0
      const bSwitched = b.entry.switchCount > 0 ? 1 : 0
      if (aSwitched !== bSwitched) return bSwitched - aSwitched
      if (aSwitched && bSwitched) {
        const diff = (b.entry.lastSwitchTime ?? 0) - (a.entry.lastSwitchTime ?? 0)
        if (diff !== 0) return diff
      }
      return a.index - b.index
    })
    .map(item => item.entry)
}
