import type { EngineFrameSnapshot, EngineLinkSegment, Link, LinkType, Platform, ScenarioConfig, UiLinkStatus } from '../../contracts/domain-models'
import { linkStatusWithBer, type BerThresholds } from '../scenarios/link-calc-defaults'
import { isConfiguredLinkEnabled, readLinkSettings } from '../scenarios/link-settings'
import type { createEngineLinkHoverLookup, EngineLinkHover } from './engine-link-hover'
import { deriveActiveEngineRoutes, type EngineSwitchEntry } from './engine-route-highlights'
import type { LiveMessageFlowLane, LiveMessageState } from './live-message-flows'
import { formatEngineSegmentError, isBeyondLineOfSightError } from '../reports/engine-segment-details'
export { formatEngineSegmentError, isBeyondLineOfSightError }

export type SituationMapLink = Link & {
  distanceM?: number
  hover?: EngineLinkHover
  displayLabel?: string
  /** 切出保留期内记录的逐跳状态（键为 `${sourcePlatformId}->${targetPlatformId}`），用于多跳链路精确分跳着色。 */
  retainedHopStatuses?: Record<string, UiLinkStatus>
}

export function selectMapFocusLinks(config: Pick<ScenarioConfig, 'platforms' | 'links'>): Link[] {
  const ids = new Set(config.platforms.map(platform => platform.id))
  return config.links.filter(link => ids.has(link.sourcePlatformId) && ids.has(link.targetPlatformId))
}

/** 两张地图共用链路显示条件、实际路径和悬浮明细。 */
export function selectVisibleMapLinks(
  config: Pick<ScenarioConfig, 'platforms' | 'linkSettings'>, links: readonly Link[], statuses: ReadonlyMap<string, UiLinkStatus>,
  engineStatuses: ReadonlyMap<string, EngineConfiguredLinkStatus>,
  hoverFor: ReturnType<typeof createEngineLinkHoverLookup>,
  retainedHopStatuses?: ReadonlyMap<string, Record<string, UiLinkStatus>>,
): SituationMapLink[] {
  const settings = readLinkSettings(config)
  return links.flatMap(link => {
    const status = statuses.get(link.id)
    if ((status !== 'UP' && status !== 'DEGRADED' && status !== 'DOWN') || !isConfiguredLinkEnabled(link, settings, config.platforms)) return []
    const retainedHops = retainedHopStatuses?.get(link.id)
    const engine = engineStatuses.get(link.id)
    if (!engine) return [retainedHops ? { ...link, retainedHopStatuses: retainedHops } : link]
    const displayed = engine.relayBypassed ? { ...link, relayPlatformId: null } : link
    const route = displayed.relayPlatformId
      ? [displayed.sourcePlatformId, displayed.relayPlatformId, displayed.targetPlatformId]
      : [displayed.sourcePlatformId, displayed.targetPlatformId]
    return [{
      ...displayed,
      distanceM: engine.distanceM ?? undefined,
      hover: hoverFor(link.id, route),
      ...(retainedHops ? { retainedHopStatuses: retainedHops } : {}),
    }]
  })
}

export interface EngineConfiguredLinkStatus {
  source: 'ENGINE_FRAME'
  linkId: string
  frameId: number
  simulationTime: number
  status: UiLinkStatus
  gxbDb: number | null
  ber: number | null
  receivedPowerDbm: number | null
  distanceM: number | null
  relayBypassed: boolean
}

type UsableSegment = EngineLinkSegment & { status: UiLinkStatus }
type LinkEndpoints = Pick<Link, 'id' | 'sourcePlatformId' | 'targetPlatformId' | 'relayPlatformId'>

export function engineSegmentDisplayStatus(segment: EngineLinkSegment, thresholds?: BerThresholds): EngineLinkSegment['status'] {
  if (isBeyondLineOfSightError(segment.error)) return 'DOWN'
  if (segment.error || segment.status === 'UNKNOWN') return 'UNKNOWN'
  return linkStatusWithBer(segment.status, segment.quality.ber, thresholds)
}

/** 生成链路段状态标签：明确超视距断开显示“中断（超视距）”，其余异常错误保留“异常（状态未知）”。 */
export function engineSegmentStatusLabel(segment: EngineLinkSegment, thresholds?: BerThresholds): string {
  if (isBeyondLineOfSightError(segment.error)) return '中断（超视距）'
  if (segment.error) return '异常（状态未知）'
  const status = engineSegmentDisplayStatus(segment, thresholds)
  return status === 'UP' ? '正常' : status === 'DEGRADED' ? '劣化' : status === 'DOWN' ? '中断' : '未知'
}

function isUsableSegment(segment: EngineLinkSegment): segment is UsableSegment {
  return !segment.error && segment.status !== 'UNKNOWN'
}

function aggregateSegmentStatus(first: UsableSegment, second: UsableSegment): UiLinkStatus {
  if (first.status === 'DOWN' || second.status === 'DOWN') return 'DOWN'
  if (first.status === 'DEGRADED' || second.status === 'DEGRADED') return 'DEGRADED'
  return 'UP'
}

function buildEntry(
  frame: EngineFrameSnapshot,
  linkId: string,
  status: UiLinkStatus,
  segment: EngineLinkSegment | null,
  relayBypassed: boolean,
  distanceM = segment?.distanceM ?? null,
): EngineConfiguredLinkStatus {
  return {
    source: 'ENGINE_FRAME',
    linkId,
    frameId: frame.frameId,
    simulationTime: frame.simulationTime,
    status,
    gxbDb: segment?.quality.gxbDb ?? null,
    ber: segment?.quality.ber ?? null,
    receivedPowerDbm: segment?.quality.rxPowerDbm ?? null,
    distanceM: distanceM !== null && Number.isFinite(distanceM) && distanceM >= 0 ? distanceM : null,
    relayBypassed,
  }
}

function resolveDirectLinkStatus(
  frame: EngineFrameSnapshot,
  link: LinkEndpoints,
  candidates: readonly EngineLinkSegment[],
): EngineConfiguredLinkStatus | null {
  if (candidates.length !== 1) return null
  const [segment] = candidates
  if (!segment || segment.linkIds.length !== 1 || !isUsableSegment(segment)) return null
  return buildEntry(frame, link.id, segment.status, segment, false)
}

function isSingleSharedTrunk(segments: readonly EngineLinkSegment[]): boolean {
  return segments.length === 1 && segments[0]!.linkIds.length > 1
}

function resolveRelayedLinkStatus(
  frame: EngineFrameSnapshot,
  link: LinkEndpoints,
  candidates: readonly EngineLinkSegment[],
): EngineConfiguredLinkStatus | null {
  const relayId = link.relayPlatformId
  if (!relayId || candidates.length === 0) return null

  const hop1: EngineLinkSegment[] = []
  const hop2: EngineLinkSegment[] = []
  const direct: EngineLinkSegment[] = []

  for (const segment of candidates) {
    if (segment.sourcePlatformId === link.sourcePlatformId && segment.targetPlatformId === relayId) hop1.push(segment)
    else if (segment.sourcePlatformId === relayId && segment.targetPlatformId === link.targetPlatformId) hop2.push(segment)
    else if (segment.sourcePlatformId === link.sourcePlatformId && segment.targetPlatformId === link.targetPlatformId) direct.push(segment)
    else return null
  }

  // 两跳中继均已生效：允许其中一跳或双跳为共享中继干线，汇总两端状态，不冒充单跳射频指标。
  if (hop1.length === 1 && hop2.length === 1 && direct.length === 0) {
    const [first, second] = [hop1[0]!, hop2[0]!]
    if (!isUsableSegment(first) || !isUsableSegment(second)) return null
    const [firstDistance, secondDistance] = [first.distanceM, second.distanceM]
    const distanceM = firstDistance !== null && firstDistance >= 0 && secondDistance !== null && secondDistance >= 0
      ? firstDistance + secondDistance : null
    return buildEntry(frame, link.id, aggregateSegmentStatus(first, second), null, false, distanceM)
  }

  // 中继绕过直连兜底：仅当存在唯一单链直连段，且未同时形成有效中继或专属未分流单跳冲突时生效；
  // 同源/同宿其余节点仍在走中继产生的共享干线（linkIds.length > 1）允许在单侧共存。
  if (direct.length === 1 && (hop1.length + hop2.length === 0 || (hop1.length === 0 && isSingleSharedTrunk(hop2)) || (hop2.length === 0 && isSingleSharedTrunk(hop1)))) {
    const [segment] = direct
    if (!segment || segment.linkIds.length !== 1 || !isUsableSegment(segment)) return null
    return buildEntry(frame, link.id, segment.status, segment, true)
  }

  return null
}

/**
 * 将引擎帧中的设备段映射为场景配置链路的呈现状态：
 * - 无中继链路：仅在唯一单链段无错且非 UNKNOWN 时映射；
 * - 有中继链路：支持两跳（含共享中继干线）聚合，以及引擎绕过中继时的直连兜底。
 */
export function resolveEngineFrameConfiguredLinks(
  frame: EngineFrameSnapshot | null | undefined,
  links: readonly LinkEndpoints[],
  thresholds?: BerThresholds,
): Map<string, EngineConfiguredLinkStatus> {
  const result = new Map<string, EngineConfiguredLinkStatus>()
  if (!frame || !links.length) return result

  const segmentsByLinkId = new Map<string, EngineLinkSegment[]>()
  for (const segment of frame.links) {
    const status = engineSegmentDisplayStatus(segment, thresholds)
    const displayed = status === segment.status ? segment : { ...segment, status }
    for (const linkId of new Set(segment.linkIds)) {
      const bucket = segmentsByLinkId.get(linkId)
      if (bucket) bucket.push(displayed)
      else segmentsByLinkId.set(linkId, [displayed])
    }
  }

  for (const link of links) {
    const candidates = segmentsByLinkId.get(link.id)
    if (!candidates?.length) continue
    const resolved = link.relayPlatformId
      ? resolveRelayedLinkStatus(frame, link, candidates)
      : resolveDirectLinkStatus(frame, link, candidates)
    if (resolved) result.set(link.id, resolved)
  }

  return result
}

const PLATFORM_DIRECTION_RANK: Partial<Record<Platform['type'], number>> = {
  REAR_COMMAND_NODE: 0,
  GROUND_CLUSTER_COMMAND_NODE: 1,
  COMMUNICATION_SATELLITE: 2,
  FORWARD_RELAY_NODE: 3,
  AIRBORNE_MISSION_CLUSTER: 4,
}

const DYNAMIC_STATUS_PRIORITY: Record<UiLinkStatus, number> = { UP: 3, DEGRADED: 2, DOWN: 1 }

export function inferEngineSegmentMedium(
  sourcePort: string | null | undefined,
  targetPort: string | null | undefined,
): { type: LinkType; band?: 'C' | 'L' } | null {
  for (const raw of [sourcePort, targetPort]) {
    const port = raw?.trim().toLowerCase()
    if (!port) continue
    if (port === 'sat_link' || port === 'sat_link_a' || port === 'sat_link_b' || port.startsWith('sat_')) return { type: 'SAT' }
    if (port === 'microwave_link' || port.startsWith('microwave')) return { type: 'MICROWAVE' }
    if (port === 'c_band_uplink' || port === 'c_band_downlink' || port.startsWith('c_band')) return { type: 'DATALINK', band: 'C' }
    if (port === 'l_band_uplink' || port === 'l_band_downlink' || port.startsWith('l_band')) return { type: 'DATALINK', band: 'L' }
    if (port === 'fiber_link' || port.startsWith('fiber')) return { type: 'FIBER' }
    if (port === 'lazer_link' || port === 'laser_link' || port.startsWith('lazer') || port.startsWith('laser')) return { type: 'LASER' }
  }
  return null
}

function inferEngineSegmentDirection(
  segment: Pick<EngineLinkSegment, 'sourcePlatformId' | 'targetPlatformId' | 'sourcePort' | 'targetPort'>,
  platformsById: ReadonlyMap<string, Pick<Platform, 'id' | 'type'>>,
): Link['direction'] {
  const ports = [segment.sourcePort?.trim().toLowerCase(), segment.targetPort?.trim().toLowerCase()]
  if (ports.some(port => port?.includes('uplink') || port === 'sat_link_a')) return 'FORWARD'
  if (ports.some(port => port?.includes('downlink') || port === 'sat_link_b')) return 'REVERSE'
  const sourceRank = segment.sourcePlatformId ? PLATFORM_DIRECTION_RANK[platformsById.get(segment.sourcePlatformId)?.type as Platform['type']] : undefined
  const targetRank = segment.targetPlatformId ? PLATFORM_DIRECTION_RANK[platformsById.get(segment.targetPlatformId)?.type as Platform['type']] : undefined
  if (sourceRank !== undefined && targetRank !== undefined && sourceRank !== targetRank) {
    return sourceRank < targetRank ? 'FORWARD' : 'REVERSE'
  }
  return 'FORWARD'
}

function directedHopKey(sourceId: string, targetId: string, type: LinkType, band?: 'C' | 'L'): string {
  return JSON.stringify([sourceId, targetId, type, type === 'DATALINK' ? (band ?? 'C') : null])
}

/**
 * 补齐引擎实时/回放帧中已活跃但未被任何可见配置链路覆盖的动态跳段（例如引擎动态经天通卫星连接中继机但场景未预配该链路），
 * 避免 2D 态势地图上出现中继节点悬空断链。
 */
export function appendUncoveredEngineMapLinks(
  config: Pick<ScenarioConfig, 'platforms' | 'linkSettings'> & Partial<Pick<ScenarioConfig, 'links'>>,
  visibleConfiguredLinks: readonly SituationMapLink[],
  configuredStatuses: ReadonlyMap<string, UiLinkStatus>,
  engineFrame: EngineFrameSnapshot | null | undefined,
  hoverFor: ReturnType<typeof createEngineLinkHoverLookup>,
): { links: SituationMapLink[]; statuses: Map<string, UiLinkStatus> } {
  const links = [...visibleConfiguredLinks]
  const statuses = new Map(configuredStatuses)
  if (!engineFrame?.links.length) return { links, statuses }

  const settings = readLinkSettings(config)
  const disabledConfiguredIds = new Set(
    (config.links ?? [])
      .filter(link => !isConfiguredLinkEnabled(link, settings, config.platforms))
      .map(link => link.id),
  )
  const platformsById = new Map(config.platforms.map(platform => [platform.id, platform]))
  const coveredHops = new Set<string>()
  const visibleConfiguredIds = new Set(links.map(link => link.id))
  const usedIds = new Set(visibleConfiguredIds)

  for (const link of links) {
    const band = link.type === 'DATALINK' ? (link.band ?? 'C') : undefined
    const relayId = link.relayPlatformId
    if (relayId && platformsById.has(relayId) && relayId !== link.sourcePlatformId && relayId !== link.targetPlatformId) {
      coveredHops.add(directedHopKey(link.sourcePlatformId, relayId, link.type, band))
      coveredHops.add(directedHopKey(relayId, link.targetPlatformId, link.type, band))
    } else {
      coveredHops.add(directedHopKey(link.sourcePlatformId, link.targetPlatformId, link.type, band))
    }
  }

  const thresholds = config.linkSettings?.linkCalc
  const candidatesByHop = new Map<string, {
    segment: EngineLinkSegment
    status: UiLinkStatus
    type: LinkType
    band?: 'C' | 'L'
  }>()

  for (const segment of engineFrame.links) {
    const sourceId = segment.sourcePlatformId
    const targetId = segment.targetPlatformId
    if (!sourceId || !targetId || sourceId === targetId) continue
    if (!platformsById.has(sourceId) || !platformsById.has(targetId)) continue
    if (segment.linkIds.some(id => visibleConfiguredIds.has(id))) continue
    if (segment.linkIds.length > 0 && segment.linkIds.every(id => disabledConfiguredIds.has(id))) continue
    const status = engineSegmentDisplayStatus(segment, thresholds)
    if (status !== 'UP' && status !== 'DEGRADED' && status !== 'DOWN') continue
    const medium = inferEngineSegmentMedium(segment.sourcePort, segment.targetPort)
    if (!medium) continue
    const key = directedHopKey(sourceId, targetId, medium.type, medium.band)
    if (coveredHops.has(key)) continue
    const existing = candidatesByHop.get(key)
    if (!existing || DYNAMIC_STATUS_PRIORITY[status] > DYNAMIC_STATUS_PRIORITY[existing.status]) {
      candidatesByHop.set(key, { segment, status, type: medium.type, band: medium.band })
    }
  }

  const emittedDirectionByHop = new Map<string, Link['direction']>()
  for (const [key, entry] of candidatesByHop) {
    const { segment, status, type, band } = entry
    const sourceId = segment.sourcePlatformId!
    const targetId = segment.targetPlatformId!
    const oppositeKey = directedHopKey(targetId, sourceId, type, band)
    let direction = inferEngineSegmentDirection(segment, platformsById)
    const oppositeDirection = emittedDirectionByHop.get(oppositeKey)
    if (oppositeDirection && oppositeDirection === direction) {
      direction = oppositeDirection === 'FORWARD' ? 'REVERSE' : 'FORWARD'
    }
    emittedDirectionByHop.set(key, direction)

    const rawId = segment.linkId?.trim()
    const id = rawId && !usedIds.has(rawId)
      ? rawId
      : `engine-dynamic:${sourceId}:${segment.sourcePort ?? type}:${targetId}:${segment.targetPort ?? type}`
    usedIds.add(id)

    const distanceM = typeof segment.distanceM === 'number' && Number.isFinite(segment.distanceM) && segment.distanceM >= 0
      ? segment.distanceM
      : undefined
    const hoverLookupId = rawId || id
    const frequencyMHz = typeof segment.inputTrace.frequencyGHz === 'number' && Number.isFinite(segment.inputTrace.frequencyGHz)
      ? segment.inputTrace.frequencyGHz * 1000
      : 0
    const bandwidthMHz = typeof segment.inputTrace.bandwidthMHz === 'number' && Number.isFinite(segment.inputTrace.bandwidthMHz)
      ? segment.inputTrace.bandwidthMHz
      : 0
    const dataRateMbps = typeof segment.inputTrace.dataRateMbps === 'number' && Number.isFinite(segment.inputTrace.dataRateMbps)
      ? segment.inputTrace.dataRateMbps
      : 0
    const peakGainDb = typeof segment.inputTrace.peakGainDb === 'number' && Number.isFinite(segment.inputTrace.peakGainDb)
      ? segment.inputTrace.peakGainDb
      : 0
    const modulation = engineFrame.modulation === 'BPSK' || engineFrame.modulation === 'QPSK'
      ? engineFrame.modulation
      : 'QPSK'

    links.push({
      id,
      type,
      ...(type === 'DATALINK' && band ? { band } : {}),
      direction,
      sourcePlatformId: sourceId,
      targetPlatformId: targetId,
      relayPlatformId: null,
      frequency: frequencyMHz,
      bandwidth: bandwidthMHz,
      txPower: 0,
      antennaGain: { tx: peakGainDb, rx: peakGainDb },
      modulation,
      berThreshold: thresholds?.emergencyThreshold ?? 1e-5,
      dataRate: dataRateMbps,
      enabled: true,
      displayLabel: '动态链路',
      distanceM,
      hover: hoverFor(hoverLookupId, [sourceId, targetId]),
    })
    statuses.set(id, status)
  }

  return { links, statuses }
}

/**
 * 补齐当前生效路由（initRouting + switches）中已切入但未被 link_calc.links 上报的激光跳段
 * （LinkCalcManager 在切至机间 lazer_link 转发时仅上报路由节点而不单独推送激光段质量）。
 * 若场景已预配对应激光链路则直接复用该配置链路，否则生成动态激光链路，供态势与历史回放地图统一展示。
 */
export function appendUncoveredActiveRouteMapLinks(
  config: Pick<ScenarioConfig, 'platforms' | 'linkSettings'> & Partial<Pick<ScenarioConfig, 'links'>>,
  visibleLinks: readonly SituationMapLink[],
  visibleStatuses: ReadonlyMap<string, UiLinkStatus>,
  engineFrame: EngineFrameSnapshot | null | undefined,
  engineSwitches: readonly EngineSwitchEntry[],
): { links: SituationMapLink[]; statuses: Map<string, UiLinkStatus> } {
  const links = [...visibleLinks]
  const statuses = new Map(visibleStatuses)
  if (!engineFrame && engineSwitches.length === 0) return { links, statuses }

  const activeRoutes = deriveActiveEngineRoutes(engineFrame?.initRouting ?? [], engineSwitches)
  if (!activeRoutes.length) return { links, statuses }

  const settings = readLinkSettings(config)
  const platformsById = new Map(config.platforms.map(platform => [platform.id, platform]))
  const coveredHops = new Set<string>()
  const usedIds = new Set(links.map(link => link.id))

  for (const link of links) {
    const band = link.type === 'DATALINK' ? (link.band ?? 'C') : undefined
    const relayId = link.relayPlatformId
    if (relayId && platformsById.has(relayId) && relayId !== link.sourcePlatformId && relayId !== link.targetPlatformId) {
      coveredHops.add(directedHopKey(link.sourcePlatformId, relayId, link.type, band))
      coveredHops.add(directedHopKey(relayId, link.targetPlatformId, link.type, band))
    } else {
      coveredHops.add(directedHopKey(link.sourcePlatformId, link.targetPlatformId, link.type, band))
    }
  }

  const configuredLaserLinks = (config.links ?? []).filter(
    link => link.type === 'LASER' && isConfiguredLinkEnabled(link, settings, config.platforms),
  )
  const thresholds = config.linkSettings?.linkCalc

  for (const active of activeRoutes) {
    const nodes = active.currentRoute.nodes
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const from = nodes[i]!
      const to = nodes[i + 1]!
      const sourceId = from.platformId ?? from.platformName
      const targetId = to.platformId ?? to.platformName
      if (!sourceId || !targetId || sourceId === targetId) continue
      if (!platformsById.has(sourceId) || !platformsById.has(targetId)) continue
      const medium = inferEngineSegmentMedium(from.outPort, to.inPort)
      if (medium?.type !== 'LASER') continue
      const key = directedHopKey(sourceId, targetId, 'LASER')
      if (coveredHops.has(key)) continue
      coveredHops.add(key)

      const matchedConfigured = configuredLaserLinks.find(
        link => link.sourcePlatformId === sourceId && link.targetPlatformId === targetId && !usedIds.has(link.id),
      ) ?? configuredLaserLinks.find(
        link => ((link.sourcePlatformId === sourceId && link.targetPlatformId === targetId)
          || (link.sourcePlatformId === targetId && link.targetPlatformId === sourceId))
          && !usedIds.has(link.id),
      )

      if (matchedConfigured) {
        usedIds.add(matchedConfigured.id)
        links.push({
          ...matchedConfigured,
          sourcePlatformId: sourceId,
          targetPlatformId: targetId,
          direction: active.currentRoute.direction,
          enabled: true,
        })
        statuses.set(matchedConfigured.id, 'UP')
        continue
      }

      const baseId = `active-route:${sourceId}:${from.outPort ?? 'lazer_link'}:${targetId}:${to.inPort ?? 'lazer_link'}`
      let id = baseId
      let suffix = 1
      while (usedIds.has(id)) {
        suffix += 1
        id = `${baseId}#${suffix}`
      }
      usedIds.add(id)
      links.push({
        id,
        type: 'LASER',
        direction: active.currentRoute.direction,
        sourcePlatformId: sourceId,
        targetPlatformId: targetId,
        relayPlatformId: null,
        frequency: 0,
        bandwidth: 0,
        txPower: 0,
        antennaGain: { tx: 0, rx: 0 },
        modulation: 'QPSK',
        berThreshold: thresholds?.emergencyThreshold ?? 1e-5,
        dataRate: 0,
        enabled: true,
        displayLabel: '动态激光转发',
      })
      statuses.set(id, 'UP')
    }
  }

  return { links, statuses }
}

const LIVE_MESSAGE_LINK_ACTIVE_WINDOW_S = 15

/**
 * 补齐实时事件日志（scenario_events.csv）中近窗真实投递、但尚未被预配链路或引擎质量段覆盖的跳段
 * （例如场景未预配机间激光段或 WebSocket 未单独推送该段质量时的 `mission_uav_05 → mission_uav_03` 激光转发），
 * 使 2D 态势地图连线、右侧链路表与实时流向脉冲保持一致。
 */
export function appendUncoveredLiveMessageMapLinks(
  config: Pick<ScenarioConfig, 'platforms' | 'linkSettings'>,
  visibleLinks: readonly SituationMapLink[],
  visibleStatuses: ReadonlyMap<string, UiLinkStatus>,
  liveMessageState: Pick<LiveMessageState, 'lanes' | 'latestSimTime'> | null | undefined,
  referenceTimeS?: number | null,
  activeWindowS = LIVE_MESSAGE_LINK_ACTIVE_WINDOW_S,
): { links: SituationMapLink[]; statuses: Map<string, UiLinkStatus> } {
  const links = [...visibleLinks]
  const statuses = new Map(visibleStatuses)
  if (!liveMessageState?.lanes.length) return { links, statuses }

  const rawRefTime = liveMessageState.latestSimTime ?? referenceTimeS ?? null
  const refTime = typeof rawRefTime === 'number' && Number.isFinite(rawRefTime) ? rawRefTime : null
  const platformsById = new Map(config.platforms.map(platform => [platform.id, platform]))
  const coveredHops = new Set<string>()
  const usedIds = new Set(links.map(link => link.id))

  for (const link of links) {
    const band = link.type === 'DATALINK' ? (link.band ?? 'C') : undefined
    const relayId = link.relayPlatformId
    if (relayId && platformsById.has(relayId) && relayId !== link.sourcePlatformId && relayId !== link.targetPlatformId) {
      coveredHops.add(directedHopKey(link.sourcePlatformId, relayId, link.type, band))
      coveredHops.add(directedHopKey(relayId, link.targetPlatformId, link.type, band))
    } else {
      coveredHops.add(directedHopKey(link.sourcePlatformId, link.targetPlatformId, link.type, band))
    }
  }

  const latestByHop = new Map<string, { lane: LiveMessageFlowLane; band?: 'C' | 'L' }>()
  for (const lane of liveMessageState.lanes) {
    if (lane.sourcePlatformId === lane.targetPlatformId) continue
    if (!platformsById.has(lane.sourcePlatformId) || !platformsById.has(lane.targetPlatformId)) continue
    if (refTime !== null && (lane.firstTimeS > refTime || refTime - lane.lastTimeS > activeWindowS)) continue
    const inferred = inferEngineSegmentMedium(lane.sourceDeviceId, lane.targetDeviceId)
    const band = lane.type === 'DATALINK' ? (inferred?.band ?? 'C') : undefined
    const key = directedHopKey(lane.sourcePlatformId, lane.targetPlatformId, lane.type, band)
    if (coveredHops.has(key)) continue
    const existing = latestByHop.get(key)
    if (!existing || lane.lastTimeS >= existing.lane.lastTimeS) {
      latestByHop.set(key, { lane, band })
    }
  }

  const thresholds = config.linkSettings?.linkCalc
  for (const { lane, band } of latestByHop.values()) {
    const baseId = `live-message:${lane.sourcePlatformId}:${lane.sourceDeviceId}:${lane.targetPlatformId}:${lane.targetDeviceId}`
    let id = baseId
    let suffix = 1
    while (usedIds.has(id)) {
      suffix += 1
      id = `${baseId}#${suffix}`
    }
    usedIds.add(id)

    const direction = lane.direction ?? inferEngineSegmentDirection(
      {
        sourcePlatformId: lane.sourcePlatformId,
        targetPlatformId: lane.targetPlatformId,
        sourcePort: lane.sourceDeviceId,
        targetPort: lane.targetDeviceId,
      },
      platformsById,
    )
    links.push({
      id,
      type: lane.type,
      ...(lane.type === 'DATALINK' && band ? { band } : {}),
      direction,
      sourcePlatformId: lane.sourcePlatformId,
      targetPlatformId: lane.targetPlatformId,
      relayPlatformId: null,
      frequency: 0,
      bandwidth: 0,
      txPower: 0,
      antennaGain: { tx: 0, rx: 0 },
      modulation: 'QPSK',
      berThreshold: thresholds?.emergencyThreshold ?? 1e-5,
      dataRate: 0,
      enabled: true,
      displayLabel: '动态转发链路',
    })
    statuses.set(id, 'UP')
  }

  return { links, statuses }
}
