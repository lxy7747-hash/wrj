<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { EngineCandidatePath, EngineCandidatePathDecision, EngineLinkSegment, EnginePathNode, LinkType, Link, EngineFrameSnapshot } from '../../contracts/domain-models'
import { useRuntimeQualityStore, type EngineAlarmContext } from '../../stores/runtime-quality'
import { useSimulationStore } from '../../stores/simulation'
import { engineSegmentDisplayStatus, engineSegmentStatusLabel, formatEngineSegmentError } from '../../features/situation/engine-link-statuses'
import { engineSegmentLossRows } from '../../features/reports/engine-segment-details'
import { reportLinkLabel } from '../../features/reports/report-link-label'
import { formatSimulationTime, LINK_TYPE_LABELS, PLATFORM_TYPE_LABELS, qualityNodeOptionLabel } from '../../features/situation/situation-model'
import { deriveActiveEngineRoutes, engineSwitchKey, includesEngineSimulationTime, matchCandidateDecisionForSwitch, resolveEngineSwitchHighlights, type ActiveEngineRoute, type EngineSwitchEntry, type EngineSwitchHighlights } from '../../features/situation/engine-route-highlights'
import type { EngineReplayEvidence } from '../../features/replays/engine-replay'
import type { SituationMapNode } from '../../features/situation/initial-nodes'
import { nodeCategory } from '../../config/map.config'
import { formatCommunicationPortLabel, formatMessageTypeLabel } from '../../features/situation/file-message-links'
import { describeSwitchReasonThreshold, summarizeSegmentJammingEvidence, type LinkCalcThresholds } from '../../features/situation/engine-narrative'
import { formatJammerPowerValue } from '../../features/scenarios/jammer-settings'
import { jammerPowerUnit, setJammerPowerUnit } from '../../features/scenarios/jammer-power-unit'
import JammerFrameDetails from './JammerFrameDetails.vue'

const props = defineProps<{
  section: 'quality' | 'decisions' | 'jammers' | 'events'
  selectedLinkId?: string
  berThresholds?: LinkCalcThresholds
  links?: Pick<Link, 'id' | 'type' | 'sourcePlatformId' | 'targetPlatformId'>[]
  evidence?: EngineReplayEvidence
  nodeNames?: Record<string, string>
  sourceLabel?: string
  nodePlatforms?: readonly Pick<SituationMapNode, 'platformId' | 'name' | 'type'>[]
  hidePowerUnitToggle?: boolean
  activeSwitchKey?: string | null
  interactiveSwitches?: boolean
}>()
const emit = defineEmits<{
  'select-switch': [entry: EngineSwitchEntry | null]
}>()
const sourceLabel = computed(() => props.evidence ? '历史引擎数据' : props.sourceLabel ?? '引擎数据（状态未确认）')
const qualityStatusLabels: Record<string, string> = {
  '引擎实时数据': '实时更新',
  '最后收到的引擎数据（等待新帧）': '等待更新',
  '最后收到的引擎数据（连接中断）': '连接中断',
  '暂停展示的引擎数据': '已暂停',
  '历史引擎数据（运行已结束）': '已结束',
  '历史引擎数据': '历史回放',
  '引擎数据（状态未确认）': '状态未确认',
}
const qualityStatus = computed(() => qualityStatusLabels[sourceLabel.value] ?? '状态未确认')
const runtimeQuality = useRuntimeQualityStore()
const quality = computed(() => props.evidence ?? runtimeQuality)
const simulation = useSimulationStore()
const qualityView = ref<'segments' | 'paths'>('segments')
const nodeFilter = ref('')
const linkFilter = ref('')
const typeFilter = ref<LinkType | ''>('')
const timeRangeStart = ref<number | undefined>()
const timeRangeEnd = ref<number | undefined>()
const value = (v: string | number | null | undefined, unit = '') => v == null || v === '' ? '暂无数据' : `${typeof v === 'number' ? Number(v.toPrecision(8)) : v}${unit}`
const scenePlatform = (id: string | null) => props.evidence || simulation.run?.fileSource
  ? undefined : simulation.selectedScene?.config.platforms.find(platform => platform.id === id)
const name = (id: string | null) => props.evidence ? props.nodeNames?.[id ?? ''] ?? value(id)
  : scenePlatform(id)?.name ?? value(id)
function segmentEvidence(segment: EngineLinkSegment) {
  return summarizeSegmentJammingEvidence(
    segment,
    (platformId, engineName) => {
      const resolved = name(platformId)
      return resolved !== '暂无数据' ? resolved : (engineName ?? '暂无数据')
    },
    quality.value.engineFrame?.jammers,
  )
}
function nodeFilterLabel(id: string, index: number): string {
  const displayName = name(id)
  const platform = props.nodePlatforms?.find(item => item.platformId === id)
  const type = scenePlatform(id)?.type ?? (platform && nodeCategory(platform))
  return qualityNodeOptionLabel(displayName === id ? platform?.name ?? id : displayName, index, id, type)
}
function portLabel(port: string | null | undefined): string {
  if (!port) return ''
  if (port === 'laser_link') return '激光通信'
  return formatCommunicationPortLabel(port)
}
/** 将节点与出/入端口序列整理为“节点 → 通信手段 → 节点”可视化跳点，消除冗余的“入/出：暂无数据”。 */
function routeHops(nodes: EnginePathNode[]): Array<{ nodeName: string; linkLabel: string; signature: string }> {
  return nodes.map((node, index) => {
    const next = nodes[index + 1]
    if (!next) return { nodeName: name(node.platformId), linkLabel: '', signature: '' }
    const out = portLabel(node.outPort)
    const nextIn = portLabel(next.inPort)
    const linkLabel = out && nextIn && out !== nextIn ? `${out} / ${nextIn}` : (out || nextIn)
    return { nodeName: name(node.platformId), linkLabel, signature: `${node.platformId ?? ''}->${next.platformId ?? ''}:${linkLabel}` }
  })
}
/** 对比旧/新路径跳点，标出本次切换中发生变化（被切出或新接入）的链路段。 */
function diffRouteHops(
  nodes: EnginePathNode[],
  counterpartNodes: EnginePathNode[],
): Array<{ nodeName: string; linkLabel: string; changed: boolean }> {
  const counterpartSigs = new Set(routeHops(counterpartNodes).map(hop => hop.signature).filter(Boolean))
  return routeHops(nodes).map(hop => ({
    nodeName: hop.nodeName,
    linkLabel: hop.linkLabel,
    changed: Boolean(hop.signature) && counterpartSigs.size > 0 && !counterpartSigs.has(hop.signature),
  }))
}
/** 提取路径中去重后的通信手段序列，用于呈现简洁的“旧手段 → 新手段”变化摘要。 */
function routeMediumChain(nodes: EnginePathNode[]): string {
  const mediums: string[] = []
  for (const hop of routeHops(nodes)) {
    if (hop.linkLabel && !mediums.includes(hop.linkLabel)) mediums.push(hop.linkLabel)
  }
  return mediums.join(' + ')
}
function switchMediumSummary(route: EngineFrameSnapshot['routing']['switches'][number]): string {
  const before = routeMediumChain(route.oldNodes)
  const after = routeMediumChain(route.nodes)
  if (!before || !after) return ''
  if (before === after) return `同手段改道（${after}）`
  return `${before} → ${after}`
}
const thresholdNodes = computed<readonly Pick<SituationMapNode, 'platformId' | 'name' | 'type'>[]>(() => {
  if (props.nodePlatforms?.length) return props.nodePlatforms
  const platforms = simulation.selectedScene?.config.platforms ?? []
  return platforms.map(platform => ({ platformId: platform.id, name: platform.name, type: platform.type }))
})
function switchReasonThresholds(
  item: (typeof quality.value.engineSwitches)[number],
  reason: { linkId: string | null; reasons: string[] },
): string[] {
  const frameLinks = item.frameLinks?.length
    ? item.frameLinks
    : item.frameId === quality.value.engineFrame?.frameId
      ? quality.value.engineFrame.links
      : []
  const alarms = quality.value.engineAlarms
    .filter(entry => entry.frameId === item.frameId)
    .map(entry => entry.alarm)
  const details: string[] = []
  for (const code of reason.reasons) {
    if (!code) continue
    const text = describeSwitchReasonThreshold(code, reason.linkId, item.route, frameLinks, thresholdNodes.value, props.berThresholds, alarms)
    if (text && !details.includes(text)) details.push(text)
  }
  return details
}
/** 业务枚举去重并翻译为中文标签。 */
function businessLabels(types: readonly string[]): string[] {
  return [...new Set(types.filter(Boolean).map(formatMessageTypeLabel))]
}
function formatRouteMetric(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '暂无数据'
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)))
}
function formatCandidateBer(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '暂无数据'
  if (v === 0) return '0'
  return Math.abs(v) < 1e-3 ? v.toExponential(2) : String(Number(v.toFixed(6)))
}
function formatCandidateDb(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '暂无数据'
  return `${Number(v.toFixed(2))} dB`
}
function formatCandidateGxb(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '暂无数据'
  if (v <= -998.5) return '无干扰'
  return `${Number(v.toFixed(2))} dB`
}
function formatCandidateDelay(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '暂无数据'
  return `${Number(v.toFixed(2))} ms`
}
function formatCandidateRate(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return '暂无数据'
  if (bps >= 1e9) return `${Number((bps / 1e9).toFixed(2))} Gbps`
  if (bps >= 1e6) return `${Number((bps / 1e6).toFixed(2))} Mbps`
  if (bps >= 1e3) return `${Number((bps / 1e3).toFixed(1))} kbps`
  return `${Number(bps.toFixed(0))} bps`
}
function formatCandidateJamFreq(ghz: number | null | undefined): string {
  if (ghz == null || !Number.isFinite(ghz)) return '暂无数据'
  return `${Number(ghz.toFixed(4))} GHz`
}
function candidateHopCount(candidate: EngineCandidatePath): number {
  return candidate.hops != null && Number.isFinite(candidate.hops)
    ? candidate.hops
    : Math.max(0, candidate.nodes.length - 1)
}
function isSelectedCandidate(decision: EngineCandidatePathDecision, candidate: EngineCandidatePath): boolean {
  return Boolean(decision.newSelected && candidate.pathId && decision.newSelected === candidate.pathId)
}
function shortIdentifier(id: string | null | undefined): string {
  if (!id) return '暂无数据'
  return id.length > 16 ? `${id.slice(0, 8)}…` : id
}
const labels: Record<string, string> = { UP: '正常', DEGRADED: '劣化', DOWN: '中断', UNKNOWN: '未知',
  BARRAGE: '宽带压制', SPOT: '瞄准式', SWEEP: '扫频', DETECTED: '已侦测', NOT_DETECTED: '未侦测到目标',
  UNDETECTED: '未侦测到目标', NO_TARGET: '未侦测到目标', IDLE: '未侦测到目标', NONE: '未侦测到目标',
  ON: '开启', OFF: '关闭', JAM_ON: '起扰', JAM_OFF: '停扰',
  BER: '链路劣化切换', BEYOND: '超视距切换', ALARM: '链路告警切换', FW: '前向', RT: '返向',
  beyond_weitch: '超视距切换', ber_switch: '链路劣化切换', alarm_switch: '链路告警切换', into_detect: '进入探测圈',
  into_jamm: '进入干扰圈', release_detect: '离开探测圈', release_jamm: '离开干扰圈', esm_info: '敌方探测消息', bey_switch: '超视距切换' }
const label = (v: string | null | undefined) => v == null ? '暂无数据' : labels[v] ?? v
const ENGINE_PLATFORM_TYPE_LABELS: Record<string, string> = {
  ...PLATFORM_TYPE_LABELS,
  UAV: '无人机',
  MISSION_UAV: '无人机集群',
  MISSION_UAV_PLATFORM: '无人机集群',
  RELAY_UAV: '公共服务平台前出节点',
  RELAY_UAV_PLATFORM: '公共服务平台前出节点',
  COMMAND_VEHICLE: '无人集群指挥车节点',
  COMMAND_VEHICLE_PLATFORM: '无人集群指挥车节点',
  REAR_COMM_PLATFORM: '公共服务平台后方节点',
  TIAN_TONG_SAT: '通信卫星（天通）',
  SAT: '通信卫星',
  SATELLITE: '通信卫星',
  GROUND_JAMMER_STATION: '地面干扰设备',
}
const UNDETECTED_STATUSES = new Set(['NOT_DETECTED', 'UNDETECTED', 'NO_TARGET', 'NONE', 'IDLE'])
const isJammerDetected = (jammer: EngineFrameSnapshot['jammers'][number]) =>
  jammer.detectStatus === 'DETECTED' || (jammer.detectStatus == null && jammer.detections.length > 0)
const detectStatusLabel = (jammer: EngineFrameSnapshot['jammers'][number]) => {
  if (jammer.detectStatus == null || jammer.detectStatus === '') return jammer.detections.length > 0 ? '已侦测' : '未侦测到目标'
  if (UNDETECTED_STATUSES.has(jammer.detectStatus)) return '未侦测到目标'
  return label(jammer.detectStatus)
}
const jammerModeLabel = (mode: string | null | undefined) =>
  label(mode === 'broadband' ? 'BARRAGE' : mode === 'spot' ? 'SPOT' : mode === 'sweep' ? 'SWEEP' : mode)
const platformTypeLabel = (platformType: string | null | undefined) =>
  platformType == null || platformType === '' ? '暂无数据' : ENGINE_PLATFORM_TYPE_LABELS[platformType] ?? platformType
const formatCoord = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? '暂无数据' : `${Number(v.toFixed(4))}°`
const formatAltitude = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? '暂无数据' : `${Number(v.toFixed(1))} m`
const formatKm = (meters: number | null | undefined) =>
  meters == null || !Number.isFinite(meters) ? '暂无数据' : `${Number((meters / 1000).toFixed(2))} km`
const formatPercent = (prob: number | null | undefined) =>
  prob == null || !Number.isFinite(prob) ? '暂无数据' : `${Number((prob * 100).toFixed(1))}%`
function formatFrequencyHz(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw)) return '暂无数据'
  if (raw <= 0) return '0 Hz'
  if (raw >= 1e9) return `${Number((raw / 1e9).toPrecision(6))} GHz`
  if (raw >= 1e6) return `${Number((raw / 1e6).toPrecision(6))} MHz`
  if (raw >= 1e3) return `${Number((raw / 1e3).toPrecision(6))} kHz`
  return `${Number(raw.toPrecision(6))} Hz`
}
function formatJamFrequency(raw: number | null | undefined): string {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return ''
  if (raw >= 1e9) return `${Number((raw / 1e9).toPrecision(6))} GHz`
  if (raw >= 1e6) return `${Number((raw / 1e6).toPrecision(6))} MHz`
  if (raw >= 1e3) return `${Number((raw / 1e3).toPrecision(6))} kHz`
  return `${Number(raw.toPrecision(6))} GHz`
}
function detectionProbabilityText(detection: EngineFrameSnapshot['jammers'][number]['detections'][number]): string {
  if (detection.probability != null && Number.isFinite(detection.probability)) return formatPercent(detection.probability)
  const probs = detection.targets.map(target => target.probability).filter((p): p is number => typeof p === 'number' && Number.isFinite(p))
  if (!probs.length) return '暂无数据'
  const min = Math.min(...probs), max = Math.max(...probs)
  return Math.abs(max - min) < 1e-9 ? formatPercent(min) : `${formatPercent(min)} ～ ${formatPercent(max)}`
}
/** 按当前界面单位偏好（W / dBW）展示干扰功率。 */
function formatJammerPower(watts: number | null | undefined): string {
  return formatJammerPowerValue(watts, jammerPowerUnit.value)
}
const JAMMER_LIFECYCLE_EVENTS = new Set(['into_jamm', 'release_jamm', 'into_detect', 'release_detect'])
function jammerEventsFor(jammer: EngineFrameSnapshot['jammers'][number]) {
  const keys = new Set([jammer.platformId, jammer.name].filter((id): id is string => Boolean(id)))
  const singleJammer = (quality.value.engineFrame?.jammers.length ?? 0) === 1
  return quality.value.engineEvents
    .filter(item => item.event.type !== null && JAMMER_LIFECYCLE_EVENTS.has(item.event.type)
      && (item.event.jammerIds.some(id => keys.has(id)) || (item.event.jammerIds.length === 0 && singleJammer)))
    .slice(-8)
    .reverse()
}
const expandedJammerEvents = ref<Record<string, boolean>>({})
function jammerEventKey(jammerKey: string | number, entry: ReturnType<typeof jammerEventsFor>[number]): string {
  return `${jammerKey}:${entry.frameId}:${entry.simulationTime}:${entry.event.type ?? ''}:${entry.event.uavIds.join(',')}`
}
function toggleJammerEvent(key: string): void {
  expandedJammerEvents.value = { ...expandedJammerEvents.value, [key]: !expandedJammerEvents.value[key] }
}
function jammerEventTargetsText(uavIds: readonly string[]): string {
  return uavIds.map(name).join('、') || '—'
}
function jammerEventTagType(type: string | null): 'danger' | 'success' | 'warning' | 'info' {
  if (type === 'into_jamm') return 'danger'
  if (type === 'release_jamm') return 'success'
  if (type === 'into_detect') return 'warning'
  return 'info'
}

const configuredLinks = computed(() => props.links ?? (props.evidence ? [] : simulation.selectedScene?.config.links ?? []))
const segmentLinkIds = computed(() => new Set(quality.value.engineFrame?.links.flatMap(link => link.linkIds) ?? []))
const selectableLinks = computed(() => configuredLinks.value.filter(link => segmentLinkIds.value.has(link.id)))
const unboundSegments = computed(() => [...new Map((quality.value.engineFrame?.links ?? [])
  .filter(segment => !selectableLinks.value.some(link => segment.linkIds.includes(link.id)))
  .map(segment => [segment.linkId, segment])).values()])
const selectableTypes = computed(() => [...new Set(selectableLinks.value.map(link => link.type))])
const selectableNodes = computed(() => [...new Set((quality.value.engineFrame?.links ?? []).flatMap(link => [link.sourcePlatformId, link.targetPlatformId]).filter((id): id is string => id !== null))])
const nodeLabels = computed(() => {
  const ids = new Set(selectableNodes.value)
  for (const link of selectableLinks.value) {
    if (link.sourcePlatformId) ids.add(link.sourcePlatformId)
    if (link.targetPlatformId) ids.add(link.targetPlatformId)
  }
  return new Map([...ids].map((id, index) => [id, nodeFilterLabel(id, index)]))
})
const nodeLabel = (id: string | null) => nodeLabels.value.get(id ?? '') ?? '未知节点'
const selectedType = (link: EngineLinkSegment): LinkType[] => link.linkIds.flatMap(id => configuredLinks.value.filter(configured => configured.id === id).map(configured => configured.type))
const statusTagTypes = { UP: 'success', DEGRADED: 'warning', DOWN: 'danger', UNKNOWN: 'info' } as const
const displayedStatus = (link: EngineLinkSegment) => engineSegmentDisplayStatus(link, props.berThresholds)
const segmentKey = (link: EngineLinkSegment) => JSON.stringify([quality.value.engineFrame?.runId, quality.value.engineFrame?.engineEpoch,
  link.linkId, link.sourcePlatformId, link.sourcePort, link.targetPlatformId, link.targetPort])
const filteredLinks = computed(() => (quality.value.engineFrame?.links ?? []).filter(link =>
  (!nodeFilter.value || link.sourcePlatformId === nodeFilter.value || link.targetPlatformId === nodeFilter.value)
  && (!linkFilter.value || link.linkId === linkFilter.value || link.linkIds.includes(linkFilter.value))
  && (!typeFilter.value || selectedType(link).includes(typeFilter.value))
  && includesEngineSimulationTime(quality.value.engineFrame?.simulationTime ?? NaN, timeRangeStart.value, timeRangeEnd.value),
))
watch(() => props.selectedLinkId, value => {
  linkFilter.value = selectableLinks.value.some(link => link.id === value) || unboundSegments.value.some(link => link.linkId === value) ? value ?? '' : ''
  if (linkFilter.value) qualityView.value = 'segments'
}, { immediate: true })
const switchHighlights = (oldNodes: EnginePathNode[], newNodes: EnginePathNode[]) => resolveEngineSwitchHighlights(quality.value.engineFrame, oldNodes, newNodes)
/** 优先使用接收切换事件帧时冻结的解析结果；回放证据无冻结结果时仅对同帧在现有帧上解析，历史项明确缺失。 */
const switchResolution = (item: EngineSwitchEntry): EngineSwitchHighlights | undefined => {
  if (item.resolution) return item.resolution
  const frame = quality.value.engineFrame
  return frame && item.frameId === frame.frameId ? switchHighlights(item.route.oldNodes, item.route.nodes) : undefined
}
const hasHighlightableSwitch = (item: EngineSwitchEntry): boolean => {
  const resolved = switchResolution(item)
  return Boolean(resolved && (resolved.before.linkIds.length > 0 || resolved.after.linkIds.length > 0))
}
const isSwitchActive = (item: EngineSwitchEntry): boolean => Boolean(props.activeSwitchKey && engineSwitchKey(item) === props.activeSwitchKey)
function toggleSwitchSelection(item: EngineSwitchEntry): void {
  if (!props.interactiveSwitches) return
  emit('select-switch', isSwitchActive(item) ? null : item)
}
/** 将配置链路 ID 或引擎段 ID 转为直观的中文“手段（源节点 → 目标节点）”，避免向用户暴露英文下划线编号。 */
function linkDisplayName(linkId: string | null | undefined): string {
  if (!linkId) return '暂无数据'
  const seg = quality.value.engineFrame?.links.find(item => item.linkId === linkId || item.linkIds.includes(linkId))
  const configured = configuredLinks.value.find(link => link.id === linkId)
    ?? (seg ? configuredLinks.value.find(link => seg.linkIds.includes(link.id)) : undefined)
  const sourceId = configured?.sourcePlatformId ?? seg?.sourcePlatformId ?? null
  const targetId = configured?.targetPlatformId ?? seg?.targetPlatformId ?? null
  const typeLabel = configured ? LINK_TYPE_LABELS[configured.type] : portLabel(seg?.sourcePort || seg?.targetPort)
  if (sourceId || targetId) {
    const endpoints = `${name(sourceId)} → ${name(targetId)}`
    return typeLabel ? `${typeLabel}（${endpoints}）` : endpoints
  }
  return typeLabel || shortIdentifier(linkId)
}

type AlarmEntry = {
  frameId: number
  simulationTime: number
  alarm: EngineFrameSnapshot['routing']['alarms'][number]
  context?: EngineAlarmContext
}
interface MergedAlarm {
  key: string
  alarm: AlarmEntry['alarm']
  context?: EngineAlarmContext
  firstTime: number
  latestTime: number
  count: number
}
/** 合并同路径、同链路、同内容的重复告警，保留起止时刻与累计触发次数，按最新触发时刻倒序展示。 */
const mergedAlarms = computed<MergedAlarm[]>(() => {
  const grouped = new Map<string, MergedAlarm>()
  for (const entry of quality.value.engineAlarms as AlarmEntry[]) {
    const key = JSON.stringify([entry.alarm.pathId ?? '', entry.alarm.linkId ?? '', entry.alarm.message?.trim() ?? ''])
    const existing = grouped.get(key)
    if (existing) {
      existing.count += 1
      if (entry.simulationTime < existing.firstTime) existing.firstTime = entry.simulationTime
      if (entry.simulationTime >= existing.latestTime) {
        existing.latestTime = entry.simulationTime
        existing.alarm = entry.alarm
        if (entry.context) {
          existing.context = {
            link: entry.context.link ?? existing.context?.link,
            path: entry.context.path ?? existing.context?.path,
          }
        }
      } else if (entry.context) {
        existing.context = {
          link: existing.context?.link ?? entry.context.link,
          path: existing.context?.path ?? entry.context.path,
        }
      }
    } else {
      grouped.set(key, {
        key,
        alarm: entry.alarm,
        context: entry.context,
        firstTime: entry.simulationTime,
        latestTime: entry.simulationTime,
        count: 1,
      })
    }
  }
  return [...grouped.values()].sort((a, b) => b.latestTime - a.latestTime)
})
function alarmLinkLabel(item: MergedAlarm): string {
  const ctxLink = item.context?.link
  if (ctxLink) {
    const configured = configuredLinks.value.find(link => ctxLink.linkIds.includes(link.id))
    const typeLabel = configured ? LINK_TYPE_LABELS[configured.type] : portLabel(ctxLink.sourcePort || ctxLink.targetPort)
    const sourceId = configured?.sourcePlatformId ?? ctxLink.sourcePlatformId
    const targetId = configured?.targetPlatformId ?? ctxLink.targetPlatformId
    if (sourceId || targetId) {
      const endpoints = `${name(sourceId)} → ${name(targetId)}`
      return typeLabel ? `${typeLabel}（${endpoints}）` : endpoints
    }
    if (typeLabel) return typeLabel
  }
  return item.alarm.linkId ? linkDisplayName(item.alarm.linkId) : ''
}
function resolveAlarmPathMeta(item: MergedAlarm) {
  return item.context?.path
    ?? (item.alarm.pathId
      ? quality.value.engineFrame?.initRouting?.find(route => route.pathId === item.alarm.pathId)
        ?? quality.value.engineSwitches.find(entry => entry.route.pathId === item.alarm.pathId || entry.route.oldPathId === item.alarm.pathId)?.route
      : undefined)
}
function alarmPathLabel(item: MergedAlarm): string {
  const path = resolveAlarmPathMeta(item)
  if (!path || (!path.sourcePlatformId && !path.targetPlatformId)) return ''
  const direction = path.direction === 'FORWARD' ? '前向' : '返向'
  return `所属${direction}路径：${name(path.sourcePlatformId)} → ${name(path.targetPlatformId)}`
}
const decisionDirectionFilter = ref<'' | 'FORWARD' | 'REVERSE'>('')
const decisionNodeFilter = ref('')
const initRoutingManualOpen = ref<boolean | null>(null)
/** 切换记录按最新时刻倒序排列，与告警顺序保持一致。 */
const orderedSwitches = computed<EngineSwitchEntry[]>(() =>
  quality.value.engineSwitches
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.simulationTime - a.item.simulationTime) || (b.item.frameId - a.item.frameId) || (b.index - a.index))
    .map(entry => entry.item),
)
const allCandidateDecisions = computed(() => {
  const stored = quality.value.engineCandidateDecisions ?? []
  if (stored.length) return stored
  const frame = quality.value.engineFrame
  if (!frame?.candiPaths?.length) return []
  return frame.candiPaths.map(decision => ({
    frameId: frame.frameId,
    simulationTime: decision.simTimeS ?? frame.simulationTime,
    decision,
  }))
})
function candidateDecisionForSwitch(item: EngineSwitchEntry): EngineCandidatePathDecision | undefined {
  if (item.candidateDecision) return item.candidateDecision
  const frameDecisions = allCandidateDecisions.value
    .filter(entry => entry.frameId === item.frameId)
    .map(entry => entry.decision)
  const currentFrameDecisions = item.frameId === quality.value.engineFrame?.frameId
    ? (quality.value.engineFrame?.candiPaths ?? [])
    : []
  return matchCandidateDecisionForSwitch(
    frameDecisions.length ? frameDecisions : currentFrameDecisions,
    item.route,
  )
}
const switchCandidateDecisionMap = computed(() => {
  const map = new Map<string, EngineCandidatePathDecision>()
  for (const item of orderedSwitches.value) {
    const decision = candidateDecisionForSwitch(item)
    if (decision) map.set(engineSwitchKey(item), decision)
  }
  return map
})
const orderedStandaloneCandidateDecisions = computed(() => {
  const matched = new Set<EngineCandidatePathDecision>(switchCandidateDecisionMap.value.values())
  return allCandidateDecisions.value
    .filter(entry => !matched.has(entry.decision))
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (b.entry.simulationTime - a.entry.simulationTime) || (b.entry.frameId - a.entry.frameId) || (b.index - a.index))
    .map(item => item.entry)
})
const initRoutes = computed(() => quality.value.engineFrame?.initRouting ?? [])
const activeRoutes = computed<ActiveEngineRoute[]>(() => deriveActiveEngineRoutes(initRoutes.value, quality.value.engineSwitches))
const switchedActiveRouteCount = computed(() => activeRoutes.value.filter(item => item.switchCount > 0).length)
const activeRouteInitialNodes = (item: ActiveEngineRoute): EnginePathNode[] => item.initialRoute?.nodes ?? item.fallbackInitialNodes
const decisionNodes = computed<string[]>(() => {
  const ids = new Set<string>()
  const add = (id: string | null | undefined) => { if (id) ids.add(id) }
  for (const item of activeRoutes.value) {
    add(item.currentRoute.sourcePlatformId); add(item.currentRoute.targetPlatformId)
    for (const node of item.currentRoute.nodes) add(node.platformId)
    for (const node of activeRouteInitialNodes(item)) add(node.platformId)
  }
  for (const entry of orderedSwitches.value) {
    add(entry.route.sourcePlatformId); add(entry.route.targetPlatformId)
    for (const node of entry.route.oldNodes) add(node.platformId)
    for (const node of entry.route.nodes) add(node.platformId)
  }
  for (const entry of allCandidateDecisions.value) {
    add(entry.decision.uavName)
    for (const candidate of entry.decision.candidates) {
      for (const node of candidate.nodes) add(node.platformId ?? node.platformName)
    }
  }
  for (const entry of mergedAlarms.value) {
    add(entry.context?.link?.sourcePlatformId); add(entry.context?.link?.targetPlatformId)
    add(entry.context?.path?.sourcePlatformId); add(entry.context?.path?.targetPlatformId)
  }
  return [...ids]
})
const hasDecisionFilters = computed(() => Boolean(decisionDirectionFilter.value || decisionNodeFilter.value))
const showDecisionFilterBar = computed(() => orderedSwitches.value.length > 0 || orderedStandaloneCandidateDecisions.value.length > 0 || mergedAlarms.value.length > 0 || activeRoutes.value.length > 0)
const routeMatchesNode = (
  sourceId: string | null | undefined,
  targetId: string | null | undefined,
  nodes: readonly EnginePathNode[],
  nodeId: string,
): boolean => sourceId === nodeId || targetId === nodeId || nodes.some(node => node.platformId === nodeId)
const filteredSwitches = computed(() => orderedSwitches.value.filter(entry => {
  if (decisionDirectionFilter.value && entry.route.direction !== decisionDirectionFilter.value) return false
  if (decisionNodeFilter.value
    && !routeMatchesNode(entry.route.sourcePlatformId, entry.route.targetPlatformId, entry.route.nodes, decisionNodeFilter.value)
    && !routeMatchesNode(entry.route.sourcePlatformId, entry.route.targetPlatformId, entry.route.oldNodes, decisionNodeFilter.value)) {
    return false
  }
  return true
}))
const filteredStandaloneCandidateDecisions = computed(() => orderedStandaloneCandidateDecisions.value.filter(({ decision }) => {
  if (decisionDirectionFilter.value && decision.direction !== decisionDirectionFilter.value) return false
  if (decisionNodeFilter.value) {
    const nodeId = decisionNodeFilter.value
    const matchedUav = decision.uavName === nodeId
    const matchedCandidate = decision.candidates.some(candidate =>
      candidate.nodes.some(node => node.platformId === nodeId || node.platformName === nodeId),
    )
    if (!matchedUav && !matchedCandidate) return false
  }
  return true
}))
const filteredActiveRoutes = computed(() => activeRoutes.value.filter(item => {
  const route = item.currentRoute
  if (decisionDirectionFilter.value && route.direction !== decisionDirectionFilter.value) return false
  if (decisionNodeFilter.value
    && !routeMatchesNode(route.sourcePlatformId, route.targetPlatformId, route.nodes, decisionNodeFilter.value)
    && !routeMatchesNode(item.initialRoute?.sourcePlatformId, item.initialRoute?.targetPlatformId, activeRouteInitialNodes(item), decisionNodeFilter.value)) {
    return false
  }
  return true
}))
const filteredAlarms = computed(() => mergedAlarms.value.filter(item => {
  const pathMeta = resolveAlarmPathMeta(item)
  if (decisionDirectionFilter.value) {
    if (!pathMeta || pathMeta.direction !== decisionDirectionFilter.value) return false
  }
  if (decisionNodeFilter.value) {
    const nodeId = decisionNodeFilter.value
    const seg = item.context?.link
      ?? (item.alarm.linkId ? quality.value.engineFrame?.links.find(link => link.linkId === item.alarm.linkId || link.linkIds.includes(item.alarm.linkId!)) : undefined)
    const matched = seg?.sourcePlatformId === nodeId || seg?.targetPlatformId === nodeId
      || pathMeta?.sourcePlatformId === nodeId || pathMeta?.targetPlatformId === nodeId
    if (!matched) return false
  }
  return true
}))
const initRoutingExpanded = computed(() => initRoutingManualOpen.value ?? (orderedSwitches.value.length === 0 && orderedStandaloneCandidateDecisions.value.length === 0 && mergedAlarms.value.length === 0))
function onInitRoutingToggle(event: Event): void {
  const target = event.target as HTMLDetailsElement | null
  if (target) initRoutingManualOpen.value = target.open
}
function alarmMessageText(item: MergedAlarm): string {
  const message = item.alarm.message?.trim()
  if (message) return message
  const status = item.context?.link?.status
    ?? (item.alarm.linkId ? quality.value.engineFrame?.links.find(link => link.linkId === item.alarm.linkId || link.linkIds.includes(item.alarm.linkId!))?.status : undefined)
  if (status === 'DOWN') return '链路中断告警（引擎标记该链路段中断）'
  if (status === 'DEGRADED') return '链路劣化告警（链路质量触发告警门限）'
  return '链路质量告警（触发引擎告警门限）'
}
function alarmTimeLabel(item: MergedAlarm): string {
  if (item.count > 1 && item.firstTime !== item.latestTime) {
    return `${formatSimulationTime(item.firstTime)} ～ ${formatSimulationTime(item.latestTime)}`
  }
  return formatSimulationTime(item.latestTime)
}
function alarmTooltip(item: MergedAlarm): string {
  const parts: string[] = []
  if (item.alarm.linkId) parts.push(`链路 ID：${item.alarm.linkId}`)
  if (item.alarm.pathId) parts.push(`路径 ID：${item.alarm.pathId}`)
  return parts.join(' · ')
}

interface IndexedEventRoute {
  direction: 'FORWARD' | 'REVERSE'
  nodes: EnginePathNode[]
  oldNodes?: EnginePathNode[]
  sourcePlatformId: string | null
  targetPlatformId: string | null
}

const routeByPathId = computed(() => {
  const map = new Map<string, IndexedEventRoute>()
  for (const route of quality.value.engineFrame?.initRouting ?? []) {
    if (route.pathId) {
      map.set(route.pathId, {
        direction: route.direction,
        nodes: route.nodes,
        sourcePlatformId: route.sourcePlatformId,
        targetPlatformId: route.targetPlatformId,
      })
    }
  }
  const switches = [
    ...quality.value.engineSwitches.map(entry => entry.route),
    ...(quality.value.engineFrame?.routing.switches ?? []),
  ]
  for (const route of switches) {
    if (route.pathId) {
      map.set(route.pathId, {
        direction: route.direction,
        nodes: route.nodes,
        oldNodes: route.oldNodes.length ? route.oldNodes : undefined,
        sourcePlatformId: route.sourcePlatformId,
        targetPlatformId: route.targetPlatformId,
      })
    }
    if (route.oldPathId && !map.has(route.oldPathId)) {
      map.set(route.oldPathId, {
        direction: route.direction,
        nodes: route.oldNodes,
        sourcePlatformId: route.sourcePlatformId,
        targetPlatformId: route.targetPlatformId,
      })
    }
  }
  return map
})

function formatRouteChain(
  nodes: readonly EnginePathNode[],
  sourcePlatformId: string | null,
  targetPlatformId: string | null,
): string {
  const ids = nodes.length > 0
    ? nodes.map(node => node.platformId ?? node.platformName).filter((id): id is string => Boolean(id))
    : [sourcePlatformId, targetPlatformId].filter((id): id is string => Boolean(id))
  const labelsList: string[] = []
  for (const id of ids) {
    const resolved = name(id)
    if (resolved && resolved !== '暂无数据' && labelsList.at(-1) !== resolved) {
      labelsList.push(resolved)
    }
  }
  return labelsList.join(' → ')
}

function eventPathDisplay(
  event: EngineFrameSnapshot['events'][number],
): { text: string; oldText?: string; rawId?: string } | null {
  const targetId = event.newPathId || event.pathId || event.oldPathId
  if (!targetId) return null
  const routes = routeByPathId.value
  const matched = routes.get(targetId)
    ?? (event.pathId ? routes.get(event.pathId) : undefined)
    ?? (event.oldPathId ? routes.get(event.oldPathId) : undefined)
  if (matched) {
    const direction = matched.direction === 'FORWARD' ? '前向' : '返向'
    const chain = formatRouteChain(matched.nodes, matched.sourcePlatformId, matched.targetPlatformId)
    const oldRoute = event.oldPathId && event.oldPathId !== targetId ? routes.get(event.oldPathId) : undefined
    const oldChain = matched.oldNodes?.length
      ? formatRouteChain(matched.oldNodes, matched.sourcePlatformId, matched.targetPlatformId)
      : oldRoute
        ? formatRouteChain(oldRoute.nodes, oldRoute.sourcePlatformId, oldRoute.targetPlatformId)
        : ''
    if (chain) {
      return {
        text: `${direction} · ${chain}`,
        ...(oldChain && oldChain !== chain ? { oldText: oldChain } : {}),
        rawId: targetId,
      }
    }
  }
  if (/^[0-9a-f-]{16,}$/iu.test(targetId)) {
    return { text: `未知路径（编号 ${shortIdentifier(targetId)}）`, rawId: targetId }
  }
  return { text: targetId, rawId: targetId }
}

function eventParticipantsText(event: EngineFrameSnapshot['events'][number]): string {
  const uavList = (event.uavIds.length ? event.uavIds : event.uavNames).map(name).filter(item => item !== '暂无数据')
  const jammerList = (event.jammerIds.length ? event.jammerIds : event.jammerNames).map(name).filter(item => item !== '暂无数据')
  const parts: string[] = []
  if (uavList.length) parts.push(`任务机：${uavList.join('、')}`)
  if (jammerList.length) parts.push(`干扰站：${jammerList.join('、')}`)
  return parts.join(' · ')
}
</script>

<template>
  <section v-if="quality.engineFrame" class="engine-evidence" :class="{ 'engine-evidence--quality': section === 'quality', 'quality-card-panel': section === 'quality' }" :data-testid="`engine-${section}`">
    <div v-if="section === 'quality'" class="quality-card-source">
      <el-tooltip :content="`${sourceLabel} · 帧 ${quality.engineFrame.frameId} · ${formatSimulationTime(quality.engineFrame.simulationTime)}。时间范围只筛选当前帧。`" :trigger="['hover', 'focus']" :popper-style="{ maxWidth: '280px', whiteSpace: 'normal', overflowWrap: 'anywhere' }">
        <button type="button" class="engine-evidence__source quality-card-info" data-testid="quality-source">数据时刻：{{ formatSimulationTime(quality.engineFrame.simulationTime).replace('T+ ', '') }} · {{ qualityStatus }}</button>
      </el-tooltip>
    </div>
    <template v-if="section === 'quality'">
      <el-radio-group v-model="qualityView" class="quality-card-view" aria-label="质量指标类型">
        <el-radio-button value="segments">链路段</el-radio-button>
        <el-radio-button value="paths">整条热链</el-radio-button>
      </el-radio-group>
      <el-form v-if="qualityView === 'segments'" label-position="top" class="engine-evidence__filters quality-card-filters">
        <el-form-item label="节点">
          <el-select v-model="nodeFilter" clearable placeholder="全部节点">
            <el-option v-for="node in selectableNodes" :key="node" :value="node" :label="nodeLabel(node)" />
          </el-select>
        </el-form-item>
        <el-form-item label="链路类型"><el-select v-model="typeFilter" clearable placeholder="全部类型"><el-option v-for="type in selectableTypes" :key="type" :label="LINK_TYPE_LABELS[type]" :value="type" /></el-select></el-form-item>
        <details class="quality-card-advanced">
          <summary>更多筛选<span v-if="linkFilter || timeRangeStart != null || timeRangeEnd != null">（已应用）</span></summary>
          <el-form-item label="链路">
            <el-select v-model="linkFilter" clearable placeholder="全部链路 / 引擎段">
              <el-option v-for="(link, index) in selectableLinks" :key="`link:${link.id}`" :value="link.id"
                :label="reportLinkLabel(link.id, index, link.type, [nodeLabel(link.sourcePlatformId), nodeLabel(link.targetPlatformId)])" />
              <el-option v-for="(link, index) in unboundSegments" :key="`segment:${link.linkId}`" :value="link.linkId"
                :label="`引擎段 · ${reportLinkLabel(link.linkId, index, undefined, [nodeLabel(link.sourcePlatformId), nodeLabel(link.targetPlatformId)])}`" />
            </el-select>
          </el-form-item>
          <el-form-item label="仿真时间范围（秒）"><div class="engine-evidence__time-range"><el-input-number v-model="timeRangeStart" :min="0" :precision="3" controls-position="right" placeholder="起始" /><span>至</span><el-input-number v-model="timeRangeEnd" :min="0" :precision="3" controls-position="right" placeholder="结束" /></div></el-form-item>
        </details>
      </el-form>
      <div v-if="qualityView === 'segments' && filteredLinks.length" class="quality-card-list" role="list" aria-label="引擎链路段质量">
        <article v-for="link in filteredLinks" :key="segmentKey(link)" class="quality-card" role="listitem" :data-link-id="link.linkId">
          <header class="quality-card-heading" :title="`引擎上报：${label(link.status)}`">
            <strong>{{ name(link.sourcePlatformId) }} → {{ name(link.targetPlatformId) }}</strong>
            <el-tag :type="statusTagTypes[displayedStatus(link)]">{{ engineSegmentStatusLabel(link, props.berThresholds) }}</el-tag>
          </header>
          <p v-if="link.error" class="quality-card-error" role="alert">{{ formatEngineSegmentError(link.error) }}</p>
          <dl class="quality-card-metrics">
            <div><dt>干信比(GXB)（dB）</dt><dd>{{ value(link.quality.gxbDb) }}</dd></div>
            <div><dt>误码率(BER)</dt><dd>{{ value(link.quality.ber) }}</dd></div>
            <div><dt>发射辐射功率（dBW）</dt><dd>{{ value(link.inputTrace.eirpDbw) }}</dd></div>
            <div><dt>干扰损耗（dB）</dt><dd>{{ value(link.losses.jammingDb) }}</dd></div>
            <div><dt>距离（m）</dt><dd>{{ value(link.distanceM) }}</dd></div>
            <div><dt>抗干扰余量（dB）</dt><dd>{{ value(link.quality.marginDb) }}</dd></div>
            <div><dt>时延（ms）</dt><dd>{{ value(link.quality.delayMs) }}</dd></div>
          </dl>
          <div
            v-if="segmentEvidence(link).shouldShow"
            class="quality-card-evidence"
            :class="{ 'quality-card-evidence--jammed': segmentEvidence(link).isJammed }"
            data-testid="quality-card-evidence"
          >
            <div class="quality-card-evidence__head">
              <strong>{{ segmentEvidence(link).title }}</strong>
            </div>
            <p class="quality-card-evidence__summary">{{ segmentEvidence(link).summary }}</p>
            <ul v-if="segmentEvidence(link).jammers.length" class="quality-card-evidence__jammers">
              <li v-for="jammer in segmentEvidence(link).jammers" :key="jammer.key">
                <span>{{ jammer.jammerName }}</span>
                <span class="quality-card-evidence__meta">
                  <template v-if="jammer.distanceKm !== null">距 {{ jammer.distanceKm.toFixed(2) }} km</template>
                  <template v-if="jammer.eirpDbw !== null"> · EIRP {{ Number(jammer.eirpDbw.toFixed(1)) }} dBW</template>
                  <template v-if="jammer.lossDb !== null"> · 路径损耗 {{ Number(jammer.lossDb.toFixed(2)) }} dB</template>
                </span>
              </li>
            </ul>
          </div>
          <details v-if="!evidence" class="quality-card-details">
            <summary>分项损耗</summary>
            <dl class="quality-card-losses">
              <div v-for="[label, loss] in engineSegmentLossRows(link.losses, { showMissingCombined: true })" :key="label">
                <dt>{{ label }}</dt><dd>{{ loss }}</dd>
              </div>
            </dl>
          </details>
        </article>
      </div>
      <p v-else-if="qualityView === 'segments'">当前帧暂无符合筛选条件的引擎链路段。</p>
      <template v-else>
        <div v-if="quality.engineFrame.pathQuality?.length" class="quality-card-list" role="list" aria-label="整条热链质量">
          <article v-for="(route, index) in quality.engineFrame.pathQuality" :key="index" class="quality-card" role="listitem">
            <header class="quality-card-heading"><strong>热链 ID · {{ value(route.pathId) }}</strong></header>
            <dl class="quality-card-metrics">
              <div><dt>干信比(GXB)（dB）</dt><dd>{{ value(route.gxbDb) }}</dd></div>
              <div><dt>误码率(BER)</dt><dd>{{ value(route.ber) }}</dd></div>
              <div><dt>抗干扰余量（dB）</dt><dd>{{ value(route.marginDb) }}</dd></div>
              <div><dt>时延（ms）</dt><dd>{{ value(route.delayMs) }}</dd></div>
              <div><dt>速率（Mbit/s）</dt><dd>{{ route.rateBps == null ? '暂无数据' : value(route.rateBps / 1_000_000) }}</dd></div>
            </dl>
          </article>
        </div>
        <p v-else>暂无数据</p>
      </template>
    </template>
    <template v-else-if="section === 'decisions'">
      <div class="decision-overview" data-testid="decision-summary" aria-label="选路判定摘要">
        <span class="decision-overview__chip" :class="{ 'is-active': orderedSwitches.length > 0 }">切换 {{ orderedSwitches.length }} 次</span>
        <span v-if="allCandidateDecisions.length" class="decision-overview__chip is-info">候选判定 {{ allCandidateDecisions.length }} 次</span>
        <span class="decision-overview__chip" :class="{ 'is-danger': mergedAlarms.length > 0 }">告警 {{ mergedAlarms.length }} 项</span>
        <span class="decision-overview__chip" :class="{ 'is-info': switchedActiveRouteCount > 0 }">
          生效路由 {{ activeRoutes.length }} 条<template v-if="switchedActiveRouteCount">（{{ switchedActiveRouteCount }} 已切换）</template>
        </span>
      </div>

      <div v-if="showDecisionFilterBar" class="decision-filters" data-testid="decision-filters" aria-label="选路判定筛选">
        <el-radio-group v-model="decisionDirectionFilter" size="small" class="decision-filters__direction" aria-label="按方向筛选">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="FORWARD">前向</el-radio-button>
          <el-radio-button value="REVERSE">返向</el-radio-button>
        </el-radio-group>
        <el-select v-if="decisionNodes.length" v-model="decisionNodeFilter" size="small" clearable placeholder="筛选节点" class="decision-filters__node" aria-label="按节点筛选">
          <el-option v-for="(nodeId, idx) in decisionNodes" :key="nodeId" :value="nodeId" :label="nodeFilterLabel(nodeId, idx)" />
        </el-select>
      </div>

      <section class="decision-group" aria-label="切换记录">
        <header class="decision-group__head">
          <h4>切换记录</h4>
          <el-tag size="small" :type="filteredSwitches.length ? 'warning' : 'info'" effect="plain">
            <template v-if="hasDecisionFilters && filteredSwitches.length !== orderedSwitches.length">{{ filteredSwitches.length }} / {{ orderedSwitches.length }} 次</template>
            <template v-else>{{ orderedSwitches.length }} 次</template>
          </el-tag>
        </header>
        <p v-if="!orderedSwitches.length" class="decision-empty">暂无数据</p>
        <p v-else-if="!filteredSwitches.length" class="decision-empty">暂无符合筛选条件的切换记录</p>
        <div v-else class="decision-card-list" role="list">
          <article
            v-for="item in filteredSwitches"
            :key="engineSwitchKey(item)"
            class="decision-card decision-card--switch"
            :class="{ 'is-interactive': interactiveSwitches, 'is-selected': isSwitchActive(item) }"
            :tabindex="interactiveSwitches ? 0 : undefined"
            :aria-pressed="interactiveSwitches ? isSwitchActive(item) : undefined"
            role="listitem"
            @click="toggleSwitchSelection(item)"
            @keydown.enter.prevent="toggleSwitchSelection(item)"
            @keydown.space.prevent="toggleSwitchSelection(item)"
          >
            <header class="decision-card__head">
              <div class="decision-card__title">
                <el-tag size="small" :type="item.route.direction === 'FORWARD' ? 'primary' : 'success'" effect="plain">
                  {{ item.route.direction === 'FORWARD' ? '前向' : '返向' }}
                </el-tag>
                <strong>{{ name(item.route.sourcePlatformId) }} → {{ name(item.route.targetPlatformId) }}</strong>
              </div>
              <span class="decision-card__time">{{ formatSimulationTime(item.simulationTime) }}</span>
            </header>

            <div class="decision-route-diff">
              <div class="decision-route-row decision-route-row--old" :title="item.route.oldPathId ? `旧路径 ID：${item.route.oldPathId}` : undefined">
                <span class="decision-route-badge decision-route-badge--old">旧路径</span>
                <div class="decision-hops">
                  <template v-if="item.route.oldNodes.length">
                    <template v-for="(hop, h) in diffRouteHops(item.route.oldNodes, item.route.nodes)" :key="h">
                      <span class="decision-hop__node">{{ hop.nodeName }}</span>
                      <template v-if="h < item.route.oldNodes.length - 1">
                        <span class="decision-hop__arrow" aria-hidden="true">→</span>
                        <span v-if="hop.linkLabel" class="decision-hop__link" :class="{ 'decision-hop__link--removed': hop.changed }">{{ hop.linkLabel }}</span>
                        <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                      </template>
                    </template>
                  </template>
                  <span v-else class="decision-empty">{{ shortIdentifier(item.route.oldPathId) }}</span>
                </div>
              </div>
              <div class="decision-route-row decision-route-row--new" :title="`新路径 ID：${item.route.pathId}`">
                <span class="decision-route-badge decision-route-badge--new">新路径</span>
                <div class="decision-hops">
                  <template v-if="item.route.nodes.length">
                    <template v-for="(hop, h) in diffRouteHops(item.route.nodes, item.route.oldNodes)" :key="h">
                      <span class="decision-hop__node">{{ hop.nodeName }}</span>
                      <template v-if="h < item.route.nodes.length - 1">
                        <span class="decision-hop__arrow" aria-hidden="true">→</span>
                        <span v-if="hop.linkLabel" class="decision-hop__link" :class="{ 'decision-hop__link--added': hop.changed }">{{ hop.linkLabel }}</span>
                        <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                      </template>
                    </template>
                  </template>
                  <span v-else class="decision-empty">{{ shortIdentifier(item.route.pathId) }}</span>
                </div>
              </div>
            </div>

            <div v-if="switchMediumSummary(item.route)" class="decision-medium-change" data-testid="switch-medium-change">
              <span class="decision-label">手段变化</span>
              <span class="decision-medium-change__text">{{ switchMediumSummary(item.route) }}</span>
            </div>

            <div class="decision-business" aria-label="承载业务">
              <span class="decision-label">承载业务</span>
              <div v-if="businessLabels([...item.route.transTypes, ...(switchCandidateDecisionMap.get(engineSwitchKey(item))?.trafficTypes ?? [])]).length" class="decision-business__tags">
                <el-tag v-for="biz in businessLabels([...item.route.transTypes, ...(switchCandidateDecisionMap.get(engineSwitchKey(item))?.trafficTypes ?? [])])" :key="biz" size="small" effect="plain" type="info">{{ biz }}</el-tag>
              </div>
              <span v-else class="decision-empty">暂无数据</span>
            </div>

            <dl v-if="item.route.parameters" class="decision-metrics" aria-label="路径参数">
              <div><dt>时延（原值）</dt><dd :title="value(item.route.parameters.delay)">{{ formatRouteMetric(item.route.parameters.delay) }}</dd></div>
              <div><dt>传输频次</dt><dd :title="value(item.route.parameters.transFrequency)">{{ formatRouteMetric(item.route.parameters.transFrequency) }}</dd></div>
              <div><dt>信息量</dt><dd :title="value(item.route.parameters.dataContent)">{{ formatRouteMetric(item.route.parameters.dataContent) }}</dd></div>
            </dl>

            <div class="decision-reasons">
              <span class="decision-label">切换原因</span>
              <div v-if="item.route.reasons.length" class="decision-reason-list">
                <div v-for="(reason, r) in item.route.reasons" :key="r" class="decision-reason-row">
                  <el-tag v-for="(cause, c) in reason.reasons" :key="c" size="small" type="warning" effect="plain">{{ label(cause) }}</el-tag>
                  <span v-if="reason.linkId" class="decision-reason-link" :title="reason.linkId">{{ linkDisplayName(reason.linkId) }}</span>
                  <span v-for="threshold in switchReasonThresholds(item, reason)" :key="threshold" class="decision-reason-threshold" data-testid="switch-threshold-reason">{{ threshold }}</span>
                </div>
              </div>
              <div v-else-if="switchCandidateDecisionMap.get(engineSwitchKey(item))?.switchReason" class="decision-reason-list">
                <el-tag size="small" type="warning" effect="plain">{{ label(switchCandidateDecisionMap.get(engineSwitchKey(item))!.switchReason) }}</el-tag>
              </div>
              <span v-else class="decision-empty">暂无数据</span>
            </div>

            <details
              v-if="switchCandidateDecisionMap.get(engineSwitchKey(item))"
              class="decision-candidates"
              open
              data-testid="switch-candidate-details"
              @click.stop
            >
              <summary class="decision-candidates__summary">
                <span>候选路径比选（{{ switchCandidateDecisionMap.get(engineSwitchKey(item))!.candidateCount ?? switchCandidateDecisionMap.get(engineSwitchKey(item))!.candidates.length }} 条）</span>
                <el-tag
                  v-if="switchCandidateDecisionMap.get(engineSwitchKey(item))!.switchReason"
                  size="small"
                  type="warning"
                  effect="plain"
                >{{ label(switchCandidateDecisionMap.get(engineSwitchKey(item))!.switchReason) }}</el-tag>
              </summary>
              <div class="decision-candidate-list">
                <div
                  v-for="(candidate, cIdx) in switchCandidateDecisionMap.get(engineSwitchKey(item))!.candidates"
                  :key="candidate.pathId ?? cIdx"
                  class="decision-candidate-card"
                  :class="{ 'is-selected': isSelectedCandidate(switchCandidateDecisionMap.get(engineSwitchKey(item))!, candidate) }"
                  data-testid="decision-candidate-card"
                >
                  <div class="decision-candidate-card__head">
                    <span class="decision-candidate-card__title">候选 #{{ cIdx + 1 }} · {{ candidateHopCount(candidate) }} 跳</span>
                    <el-tag
                      v-if="isSelectedCandidate(switchCandidateDecisionMap.get(engineSwitchKey(item))!, candidate)"
                      size="small"
                      type="success"
                      effect="dark"
                      data-testid="selected-candidate-badge"
                    >已选中</el-tag>
                  </div>
                  <div class="decision-hops decision-hops--compact">
                    <template v-if="candidate.nodes.length">
                      <template v-for="(hop, h) in routeHops(candidate.nodes)" :key="h">
                        <span class="decision-hop__node">{{ hop.nodeName }}</span>
                        <template v-if="h < candidate.nodes.length - 1">
                          <span class="decision-hop__arrow" aria-hidden="true">→</span>
                          <span v-if="hop.linkLabel" class="decision-hop__link">{{ hop.linkLabel }}</span>
                          <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                        </template>
                      </template>
                    </template>
                    <span v-else class="decision-empty">{{ shortIdentifier(candidate.pathId) }}</span>
                  </div>
                  <dl class="decision-candidate-metrics">
                    <div><dt>BER</dt><dd>{{ formatCandidateBer(candidate.ber) }}</dd></div>
                    <div><dt>余量</dt><dd>{{ formatCandidateDb(candidate.marginDb) }}</dd></div>
                    <div><dt>干信比</dt><dd>{{ formatCandidateGxb(candidate.gxbDb) }}</dd></div>
                    <div><dt>时延</dt><dd>{{ formatCandidateDelay(candidate.delayMs) }}</dd></div>
                    <div><dt>速率</dt><dd>{{ formatCandidateRate(candidate.rateBps) }}</dd></div>
                  </dl>
                </div>
              </div>
              <div
                v-if="switchCandidateDecisionMap.get(engineSwitchKey(item))!.jammerContext.length"
                class="decision-jammer-context"
                data-testid="candidate-jammer-context"
              >
                <span class="decision-label">切换时干扰背景（{{ switchCandidateDecisionMap.get(engineSwitchKey(item))!.jammerContext.length }} 台）</span>
                <ul class="decision-jammer-context__list">
                  <li v-for="(jammer, jIdx) in switchCandidateDecisionMap.get(engineSwitchKey(item))!.jammerContext" :key="`${jammer.jammerName ?? jIdx}`">
                    <strong>{{ name(jammer.jammerName) }}</strong>
                    <span>功率 {{ formatJammerPower(jammer.powerW) }}</span>
                    <span>EIRP {{ jammer.eirpDbw != null && Number.isFinite(jammer.eirpDbw) ? `${Number(jammer.eirpDbw.toFixed(2))} dBW` : '暂无数据' }}</span>
                    <span>频点 {{ formatCandidateJamFreq(jammer.jamFreqGHz) }}</span>
                    <span>带宽 {{ formatFrequencyHz(jammer.jamBandwidthHz) }}</span>
                  </li>
                </ul>
              </div>
            </details>

            <footer v-if="interactiveSwitches" class="decision-card__action" data-testid="switch-map-action">
              <span v-if="isSwitchActive(item)" class="decision-card__action-active">已在地图高亮本次切换 · 再次点击取消</span>
              <span v-else-if="hasHighlightableSwitch(item)">点击在地图高亮切换路径</span>
              <span v-else>点击在地图定位目标节点</span>
            </footer>
          </article>
        </div>
      </section>

      <section
        v-if="orderedStandaloneCandidateDecisions.length"
        class="decision-group"
        aria-label="候选选路明细"
        data-testid="standalone-candidate-decisions"
      >
        <header class="decision-group__head">
          <h4>候选选路明细</h4>
          <el-tag size="small" :type="filteredStandaloneCandidateDecisions.length ? 'warning' : 'info'" effect="plain">
            <template v-if="hasDecisionFilters && filteredStandaloneCandidateDecisions.length !== orderedStandaloneCandidateDecisions.length">{{ filteredStandaloneCandidateDecisions.length }} / {{ orderedStandaloneCandidateDecisions.length }} 次</template>
            <template v-else>{{ orderedStandaloneCandidateDecisions.length }} 次</template>
          </el-tag>
        </header>
        <p v-if="!filteredStandaloneCandidateDecisions.length" class="decision-empty">暂无符合筛选条件的候选选路明细</p>
        <div v-else class="decision-card-list" role="list">
          <article
            v-for="(entry, sIdx) in filteredStandaloneCandidateDecisions"
            :key="`${entry.frameId}:${entry.simulationTime}:${entry.decision.uavName ?? sIdx}:${entry.decision.direction}:${entry.decision.newSelected ?? ''}`"
            class="decision-card decision-card--switch"
            role="listitem"
          >
            <header class="decision-card__head">
              <div class="decision-card__title">
                <el-tag size="small" :type="entry.decision.direction === 'FORWARD' ? 'primary' : 'success'" effect="plain">
                  {{ entry.decision.direction === 'FORWARD' ? '前向' : '返向' }}
                </el-tag>
                <strong>{{ name(entry.decision.uavName) }}</strong>
              </div>
              <span class="decision-card__time">{{ formatSimulationTime(entry.simulationTime) }}</span>
            </header>

            <div v-if="businessLabels(entry.decision.trafficTypes).length" class="decision-business" aria-label="承载业务">
              <span class="decision-label">承载业务</span>
              <div class="decision-business__tags">
                <el-tag v-for="biz in businessLabels(entry.decision.trafficTypes)" :key="biz" size="small" effect="plain" type="info">{{ biz }}</el-tag>
              </div>
            </div>

            <div v-if="entry.decision.switchReason" class="decision-reasons">
              <span class="decision-label">切换原因</span>
              <div class="decision-reason-list">
                <el-tag size="small" type="warning" effect="plain">{{ label(entry.decision.switchReason) }}</el-tag>
              </div>
            </div>

            <div class="decision-candidates decision-candidates--inline">
              <div class="decision-candidates__summary">
                <span>候选路径比选（{{ entry.decision.candidateCount ?? entry.decision.candidates.length }} 条）</span>
              </div>
              <div class="decision-candidate-list">
                <div
                  v-for="(candidate, cIdx) in entry.decision.candidates"
                  :key="candidate.pathId ?? cIdx"
                  class="decision-candidate-card"
                  :class="{ 'is-selected': isSelectedCandidate(entry.decision, candidate) }"
                  data-testid="decision-candidate-card"
                >
                  <div class="decision-candidate-card__head">
                    <span class="decision-candidate-card__title">候选 #{{ cIdx + 1 }} · {{ candidateHopCount(candidate) }} 跳</span>
                    <el-tag
                      v-if="isSelectedCandidate(entry.decision, candidate)"
                      size="small"
                      type="success"
                      effect="dark"
                      data-testid="selected-candidate-badge"
                    >已选中</el-tag>
                  </div>
                  <div class="decision-hops decision-hops--compact">
                    <template v-if="candidate.nodes.length">
                      <template v-for="(hop, h) in routeHops(candidate.nodes)" :key="h">
                        <span class="decision-hop__node">{{ hop.nodeName }}</span>
                        <template v-if="h < candidate.nodes.length - 1">
                          <span class="decision-hop__arrow" aria-hidden="true">→</span>
                          <span v-if="hop.linkLabel" class="decision-hop__link">{{ hop.linkLabel }}</span>
                          <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                        </template>
                      </template>
                    </template>
                    <span v-else class="decision-empty">{{ shortIdentifier(candidate.pathId) }}</span>
                  </div>
                  <dl class="decision-candidate-metrics">
                    <div><dt>BER</dt><dd>{{ formatCandidateBer(candidate.ber) }}</dd></div>
                    <div><dt>余量</dt><dd>{{ formatCandidateDb(candidate.marginDb) }}</dd></div>
                    <div><dt>干信比</dt><dd>{{ formatCandidateGxb(candidate.gxbDb) }}</dd></div>
                    <div><dt>时延</dt><dd>{{ formatCandidateDelay(candidate.delayMs) }}</dd></div>
                    <div><dt>速率</dt><dd>{{ formatCandidateRate(candidate.rateBps) }}</dd></div>
                  </dl>
                </div>
              </div>
              <div
                v-if="entry.decision.jammerContext.length"
                class="decision-jammer-context"
                data-testid="candidate-jammer-context"
              >
                <span class="decision-label">切换时干扰背景（{{ entry.decision.jammerContext.length }} 台）</span>
                <ul class="decision-jammer-context__list">
                  <li v-for="(jammer, jIdx) in entry.decision.jammerContext" :key="`${jammer.jammerName ?? jIdx}`">
                    <strong>{{ name(jammer.jammerName) }}</strong>
                    <span>功率 {{ formatJammerPower(jammer.powerW) }}</span>
                    <span>EIRP {{ jammer.eirpDbw != null && Number.isFinite(jammer.eirpDbw) ? `${Number(jammer.eirpDbw.toFixed(2))} dBW` : '暂无数据' }}</span>
                    <span>频点 {{ formatCandidateJamFreq(jammer.jamFreqGHz) }}</span>
                    <span>带宽 {{ formatFrequencyHz(jammer.jamBandwidthHz) }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section class="decision-group" aria-label="告警">
        <header class="decision-group__head">
          <h4>告警</h4>
          <el-tag size="small" :type="filteredAlarms.length ? 'danger' : 'info'" effect="plain" data-testid="alarm-summary-tag"
            :title="mergedAlarms.length < quality.engineAlarms.length ? `已将最近 ${quality.engineAlarms.length} 条告警按路径与链路合并为 ${mergedAlarms.length} 项` : undefined">
            <template v-if="hasDecisionFilters && filteredAlarms.length !== mergedAlarms.length">{{ filteredAlarms.length }} / {{ mergedAlarms.length }} 项</template>
            <template v-else-if="mergedAlarms.length < quality.engineAlarms.length">{{ mergedAlarms.length }} 项 · 共 {{ quality.engineAlarms.length }} 次</template>
            <template v-else>{{ mergedAlarms.length }} 条</template>
          </el-tag>
        </header>
        <p v-if="!mergedAlarms.length" class="decision-empty">暂无数据</p>
        <p v-else-if="!filteredAlarms.length" class="decision-empty">暂无符合筛选条件的告警</p>
        <div v-else class="decision-card-list" role="list">
          <article v-for="item in filteredAlarms" :key="item.key" class="decision-card decision-card--alarm" role="listitem" :title="alarmTooltip(item) || undefined">
            <header class="decision-card__head">
              <span class="decision-card__time">{{ alarmTimeLabel(item) }}</span>
              <el-tag v-if="item.count > 1" size="small" type="danger" effect="plain" data-testid="alarm-repeat-count">重复 {{ item.count }} 次</el-tag>
            </header>
            <strong v-if="alarmLinkLabel(item)" class="decision-alarm__link">{{ alarmLinkLabel(item) }}</strong>
            <p class="decision-alarm__msg">{{ alarmMessageText(item) }}</p>
            <p v-if="alarmPathLabel(item)" class="decision-alarm__path">{{ alarmPathLabel(item) }}</p>
          </article>
        </div>
      </section>

      <details class="decision-group decision-group--collapsible" aria-label="当前生效路由" data-testid="active-routing-group" :open="initRoutingExpanded" @toggle="onInitRoutingToggle">
        <summary class="decision-group__head decision-group__summary">
          <span class="decision-group__summary-title">
            <h4>当前生效路由</h4>
            <span class="decision-group__chevron">{{ initRoutingExpanded ? '收起' : '展开' }}</span>
          </span>
          <el-tag size="small" :type="switchedActiveRouteCount ? 'primary' : 'info'" effect="plain">
            <template v-if="hasDecisionFilters && filteredActiveRoutes.length !== activeRoutes.length">{{ filteredActiveRoutes.length }} / {{ activeRoutes.length }} 条</template>
            <template v-else-if="switchedActiveRouteCount">{{ switchedActiveRouteCount }} 条已切换 · 共 {{ activeRoutes.length }} 条</template>
            <template v-else>{{ activeRoutes.length }} 条</template>
          </el-tag>
        </summary>
        <p v-if="!activeRoutes.length" class="decision-empty">暂无当前生效路由（尚未收到初始热链）</p>
        <p v-else-if="!filteredActiveRoutes.length" class="decision-empty">暂无符合筛选条件的当前生效路由</p>
        <div v-else class="decision-card-list" role="list">
          <article
            v-for="item in filteredActiveRoutes"
            :key="item.key"
            class="decision-card"
            :class="{ 'decision-card--switched': item.switchCount > 0 }"
            role="listitem"
            :title="`路径 ID：${item.currentRoute.pathId}`"
          >
            <header class="decision-card__head">
              <div class="decision-card__title">
                <el-tag size="small" :type="item.currentRoute.direction === 'FORWARD' ? 'primary' : 'success'" effect="plain">
                  {{ item.currentRoute.direction === 'FORWARD' ? '前向' : '返向' }}
                </el-tag>
                <strong>{{ name(item.currentRoute.sourcePlatformId) }} → {{ name(item.currentRoute.targetPlatformId) }}</strong>
              </div>
              <div class="decision-card__meta">
                <el-tag v-if="item.switchCount > 0" size="small" type="warning" effect="plain" data-testid="active-route-switch-badge">
                  已切换 {{ item.switchCount }} 次
                </el-tag>
                <el-tag v-else size="small" type="info" effect="plain" data-testid="active-route-initial-badge">初始热链</el-tag>
                <span v-if="item.lastSwitchTime !== null" class="decision-card__time">{{ formatSimulationTime(item.lastSwitchTime) }}</span>
                <span v-else-if="item.currentRoute.nodes.length > 1" class="decision-card__hops-count">{{ item.currentRoute.nodes.length - 1 }} 跳</span>
              </div>
            </header>

            <div class="decision-hops" aria-label="路由跳点">
              <template v-if="item.currentRoute.nodes.length">
                <template
                  v-for="(hop, h) in (item.switchCount > 0 && activeRouteInitialNodes(item).length
                    ? diffRouteHops(item.currentRoute.nodes, activeRouteInitialNodes(item))
                    : routeHops(item.currentRoute.nodes).map(entry => ({ ...entry, changed: false })))"
                  :key="h"
                >
                  <span class="decision-hop__node">{{ hop.nodeName }}</span>
                  <template v-if="h < item.currentRoute.nodes.length - 1">
                    <span class="decision-hop__arrow" aria-hidden="true">→</span>
                    <span v-if="hop.linkLabel" class="decision-hop__link" :class="{ 'decision-hop__link--added': hop.changed }">{{ hop.linkLabel }}</span>
                    <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                  </template>
                </template>
              </template>
              <span v-else class="decision-empty">暂无路径节点</span>
            </div>

            <details v-if="item.switchCount > 0 && activeRouteInitialNodes(item).length" class="decision-initial-route" data-testid="active-route-initial-details">
              <summary>查看初始热链</summary>
              <div class="decision-hops decision-hops--initial">
                <template v-for="(hop, h) in routeHops(activeRouteInitialNodes(item))" :key="h">
                  <span class="decision-hop__node">{{ hop.nodeName }}</span>
                  <template v-if="h < activeRouteInitialNodes(item).length - 1">
                    <span class="decision-hop__arrow" aria-hidden="true">→</span>
                    <span v-if="hop.linkLabel" class="decision-hop__link">{{ hop.linkLabel }}</span>
                    <span v-if="hop.linkLabel" class="decision-hop__arrow" aria-hidden="true">→</span>
                  </template>
                </template>
              </div>
            </details>

            <div class="decision-business" aria-label="承载业务">
              <span class="decision-label">承载业务</span>
              <div v-if="businessLabels(item.currentRoute.transTypes).length" class="decision-business__tags">
                <el-tag v-for="biz in businessLabels(item.currentRoute.transTypes)" :key="biz" size="small" effect="plain" type="info">{{ biz }}</el-tag>
              </div>
              <span v-else class="decision-empty">暂无数据</span>
            </div>

            <dl v-if="item.currentRoute.parameters" class="decision-metrics" aria-label="路径参数">
              <div><dt>时延（原值）</dt><dd :title="value(item.currentRoute.parameters.delay)">{{ formatRouteMetric(item.currentRoute.parameters.delay) }}</dd></div>
              <div><dt>传输频次</dt><dd :title="value(item.currentRoute.parameters.transFrequency)">{{ formatRouteMetric(item.currentRoute.parameters.transFrequency) }}</dd></div>
              <div><dt>信息量</dt><dd :title="value(item.currentRoute.parameters.dataContent)">{{ formatRouteMetric(item.currentRoute.parameters.dataContent) }}</dd></div>
            </dl>

            <footer v-if="interactiveSwitches && item.lastSwitchEntry" class="decision-card__action">
              <button
                type="button"
                class="decision-card__locate-btn"
                data-testid="active-route-locate-switch"
                @click.stop="toggleSwitchSelection(item.lastSwitchEntry)"
              >
                {{ isSwitchActive(item.lastSwitchEntry) ? '取消地图高亮' : '地图高亮最近切换' }}
              </button>
            </footer>
          </article>
        </div>
      </details>
    </template>
    <template v-else-if="section === 'jammers'">
      <p v-if="!quality.engineFrame.jammers.length" class="jammer-card__empty">未侦测到目标</p>
      <template v-else>
        <div v-if="!props.hidePowerUnitToggle" class="jammer-list-toolbar">
          <span class="jammer-list-toolbar__label">功率单位</span>
          <el-radio-group
            :model-value="jammerPowerUnit"
            size="small"
            class="jammer-unit-switch"
            aria-label="干扰功率单位"
            data-testid="jammer-power-unit-toggle"
            @update:model-value="setJammerPowerUnit"
          >
            <el-radio-button value="W">W</el-radio-button>
            <el-radio-button value="dBW">dBW</el-radio-button>
          </el-radio-group>
        </div>
        <div class="jammer-card-list" role="list" aria-label="干扰与侦测设备">
        <article v-for="(jammer, index) in quality.engineFrame.jammers" :key="`${quality.engineFrame.runId}:${quality.engineFrame.engineEpoch}:${jammer.platformId ?? ''}:${jammer.name ?? index}`" class="jammer-card" role="listitem">
          <header class="jammer-card__head">
            <strong>{{ name(jammer.platformId ?? jammer.name) }}</strong>
            <div class="jammer-card__tags">
              <JammerFrameDetails :name="name(jammer.platformId ?? jammer.name)" :device="jammer">设备详情</JammerFrameDetails>
              <el-tag size="small" :type="jammer.deviceStatus === 'ON' ? 'danger' : 'info'" effect="plain">{{ label(jammer.deviceStatus) }}</el-tag>
              <el-tag size="small" :type="isJammerDetected(jammer) ? 'warning' : 'info'" effect="plain" data-testid="jammer-detect-status">{{ detectStatusLabel(jammer) }}</el-tag>
            </div>
          </header>

          <dl class="jammer-card__metrics">
            <div class="jammer-card__metric-wide"><dt title="插件回传的 power_w 配置值；链路干扰按干扰辐射功率（EIRP）计算">干扰功率</dt> <dd data-testid="jammer-power-value" :title="formatJammerPower(jammer.powerW)">{{ formatJammerPower(jammer.powerW) }}</dd></div>
            <div v-if="jammer.eirpDbw !== undefined"><dt>干扰辐射功率</dt> <dd data-testid="jammer-eirp-value">{{ value(jammer.eirpDbw, ' dBW') }}</dd></div>
            <div v-if="jammer.antennaGainDbi !== undefined"><dt>天线增益</dt> <dd data-testid="jammer-gain-value">{{ value(jammer.antennaGainDbi, ' dBi') }}</dd></div>
            <template v-if="jammer.freqBands === undefined">
              <div><dt>设备模式</dt> <dd>{{ jammerModeLabel(jammer.engineMode) }}</dd></div>
              <div><dt>干扰频率</dt> <dd data-testid="jammer-frequency-value" :title="jammer.frequencyHz != null ? `${jammer.frequencyHz} Hz` : undefined">{{ formatFrequencyHz(jammer.frequencyHz) }}</dd></div>
            </template>
            <div><dt>干扰圈半径</dt> <dd>{{ formatKm(jammer.rangeM) }}</dd></div>
          </dl>

          <div v-if="jammer.freqBands !== undefined" class="jammer-card__section" data-testid="jammer-freq-bands">
            <span class="jammer-card__section-title">干扰频段</span>
            <p v-if="!jammer.freqBands.length" class="jammer-card__empty">暂无频段</p>
            <div v-else class="jammer-card__bands">
              <div v-for="(band, b) in jammer.freqBands" :key="b" class="jammer-card__band-row">
                <span class="jammer-card__band-spec">{{ value(band.frequencyGHz, ' GHz') }} · 带宽 {{ value(band.bandwidthMHz, ' MHz') }}</span>
                <el-tag size="small" :type="band.mode === 'BARRAGE' ? 'danger' : band.mode === 'SPOT' ? 'warning' : 'info'" effect="plain">{{ jammerModeLabel(band.mode ?? band.engineMode) }}</el-tag>
              </div>
            </div>
          </div>

          <div v-if="jammer.position" class="jammer-card__section">
            <span class="jammer-card__section-title">干扰站位置</span>
            <div class="jammer-card__coords">
              <span>经度 {{ formatCoord(jammer.position.longitude) }}</span>
              <span>纬度 {{ formatCoord(jammer.position.latitude) }}</span>
              <span>高度 {{ formatAltitude(jammer.position.altitudeM) }}</span>
            </div>
          </div>

          <div class="jammer-card__section">
            <span class="jammer-card__section-title">侦测结果</span>
            <p v-if="!jammer.detections.length" class="jammer-card__empty" data-testid="jammer-no-detection">未侦测到目标</p>
            <div v-for="(detection, d) in jammer.detections" :key="d" class="jammer-card__detection">
              <dl class="jammer-card__metrics">
                <div class="jammer-card__metric-wide"><dt>探测目标</dt> <dd>{{ detection.targetIds.map(name).join('、') || '暂无数据' }}</dd></div>
                <div><dt>目标平台类型</dt> <dd data-testid="detection-platform-type">{{ platformTypeLabel(detection.platformType) }}</dd></div>
                <div><dt>探测概率</dt> <dd data-testid="detection-probability">{{ detectionProbabilityText(detection) }}</dd></div>
                <div><dt>探测范围</dt> <dd>{{ formatKm(detection.rangeM) }}</dd></div>
                <div><dt>探测频率</dt> <dd data-testid="detection-frequency-value" :title="detection.frequencyHz != null ? `${detection.frequencyHz} Hz` : undefined">{{ formatFrequencyHz(detection.frequencyHz) }}</dd></div>
              </dl>
              <div v-if="detection.targets.length" class="jammer-card__targets">
                <div v-for="(target, t) in detection.targets" :key="target.platformId ?? target.name ?? t" class="jammer-card__target-row">
                  <div class="jammer-card__target-head">
                    <strong class="jammer-card__target-name">{{ name(target.platformId) }}</strong>
                    <span v-if="target.probability != null" class="jammer-card__target-prob" data-testid="target-detect-prob">探测概率 {{ formatPercent(target.probability) }}</span>
                  </div>
                  <div class="jammer-card__coords">
                    <span>经度 {{ formatCoord(target.longitude) }}</span>
                    <span>纬度 {{ formatCoord(target.latitude) }}</span>
                    <span>高度 {{ formatAltitude(target.altitudeM) }}</span>
                  </div>
                </div>
              </div>
              <p v-else class="jammer-card__empty">目标位置：暂无数据</p>
            </div>
          </div>

          <div class="jammer-card__section">
            <span class="jammer-card__section-title">起扰目标</span>
            <p v-if="!jammer.actions.length" class="jammer-card__empty">暂无数据</p>
            <div v-else class="jammer-card__actions">
              <div v-for="(action, a) in jammer.actions" :key="a" class="jammer-card__action-row">
                <el-tag size="small" :type="action.action === 'JAM_ON' ? 'danger' : 'info'" effect="plain">{{ label(action.action) }}</el-tag>
                <span class="jammer-card__action-target" :title="name(action.targetPlatformId)">{{ name(action.targetPlatformId) }}</span>
                <span v-if="formatJamFrequency(action.jamFreqHz)" class="jammer-card__action-freq" data-testid="jammer-action-freq">{{ formatJamFrequency(action.jamFreqHz) }}</span>
                <span class="jammer-card__action-mode">{{ jammerModeLabel(action.mode ?? action.engineMode) }}</span>
              </div>
            </div>
          </div>

          <div class="jammer-card__section" data-testid="jammer-lifecycle-events">
            <span class="jammer-card__section-title">启停事件记录</span>
            <p v-if="!jammerEventsFor(jammer).length" class="jammer-card__empty">暂无启停事件</p>
            <div v-else class="jammer-card__events">
              <div
                v-for="(entry, e) in jammerEventsFor(jammer)"
                :key="jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry) + ':' + e"
                class="jammer-card__event-row"
                :class="{ 'is-expanded': expandedJammerEvents[jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry)] }"
              >
                <span class="jammer-card__event-time">{{ formatSimulationTime(entry.simulationTime) }}</span>
                <el-tag size="small" :type="jammerEventTagType(entry.event.type)" effect="plain">{{ label(entry.event.type) }}</el-tag>
                <span
                  class="jammer-card__event-targets"
                  :class="{ 'is-expandable': entry.event.uavIds.length > 1 }"
                  :title="jammerEventTargetsText(entry.event.uavIds)"
                  data-testid="jammer-event-targets"
                  @click="entry.event.uavIds.length > 1 && toggleJammerEvent(jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry))"
                >{{ jammerEventTargetsText(entry.event.uavIds) }}</span>
                <button
                  v-if="entry.event.uavIds.length > 1"
                  type="button"
                  class="jammer-card__event-toggle"
                  :title="expandedJammerEvents[jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry)] ? '收起目标列表' : `展开全部 ${entry.event.uavIds.length} 架目标`"
                  data-testid="jammer-event-toggle"
                  @click="toggleJammerEvent(jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry))"
                >{{ expandedJammerEvents[jammerEventKey(jammer.platformId ?? jammer.name ?? index, entry)] ? '收起' : `共${entry.event.uavIds.length}架` }}</button>
              </div>
            </div>
          </div>
        </article>
      </div>
      </template>
    </template>
    <template v-else>
      <p v-if="!quality.engineEvents.length">暂无数据</p>
      <article v-for="(item, index) in quality.engineEvents" :key="index" class="engine-event-item">
        <strong>{{ formatSimulationTime(item.simulationTime) }} · {{ label(item.event.type) }}</strong>
        <template v-if="eventPathDisplay(item.event)">
          <p class="engine-event-item__path" :title="eventPathDisplay(item.event)?.rawId ? `路径 ID：${eventPathDisplay(item.event)?.rawId}` : undefined">
            路径：{{ eventPathDisplay(item.event)!.text }}
          </p>
          <p v-if="eventPathDisplay(item.event)!.oldText" class="engine-event-item__old-path">
            原路径：{{ eventPathDisplay(item.event)!.oldText }}
          </p>
        </template>
        <p v-if="eventParticipantsText(item.event)" class="engine-event-item__actors">{{ eventParticipantsText(item.event) }}</p>
      </article>
    </template>
  </section>
</template>

<style scoped>
.engine-evidence { min-width: 0; color: var(--text-color, #c5dae7); font-size: 12px; overflow-wrap: anywhere; }
.engine-evidence__source { color: #4bd9f2; font-variant-numeric: tabular-nums; }
.engine-evidence article { padding: 10px 0; border-bottom: 1px solid #244455; }
.engine-evidence p { margin: 6px 0; }
.engine-event-item__path { color: #d8eefc; }
.engine-event-item__old-path { color: var(--el-text-color-secondary, #8aa6b8); font-size: 11.5px; }
.engine-event-item__actors { color: var(--el-text-color-secondary, #9cb8ca); }
.quality-card-view { margin: 4px 0 8px; }
.engine-evidence__note { color: var(--el-text-color-secondary); }
.engine-evidence__switch-before { color: #f5b942; }
.engine-evidence__switch-after { color: #4bd9f2; }
.engine-evidence__filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.engine-evidence__filters :deep(.el-form-item) { min-width: 0; margin-bottom: 0; }
.engine-evidence__time-range { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 4px; }
.engine-evidence__time-range :deep(.el-input-number) { width: 100%; }
.engine-evidence small { display: block; margin-top: 4px; }
.jammer-list-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.jammer-list-toolbar__label { color: var(--el-text-color-secondary, #8aa6b8); font-size: 11px; }
.jammer-unit-switch :deep(.el-radio-button__inner) { padding: 2px 8px; font-size: 11px; line-height: 1.3; }
.jammer-card-list { display: grid; gap: 10px; padding-bottom: 8px; }
.engine-evidence .jammer-card { padding: 10px; border: 1px solid #244455; border-radius: 6px; background: rgba(5, 20, 32, .38); }
.jammer-card__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.jammer-card__head strong { min-width: 0; overflow-wrap: anywhere; color: var(--console-text, #e7f0f8); font-size: 13px; line-height: 1.4; }
.jammer-card__tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.jammer-card__metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 10px; margin: 0; }
.jammer-card__metrics > div { min-width: 0; }
.jammer-card__metric-wide { grid-column: 1 / -1; }
.jammer-card__metrics dt { color: var(--el-text-color-secondary, #8aa6b8); font-size: 11px; line-height: 1.4; }
.jammer-card__metrics dd { margin: 2px 0 0; color: var(--console-text, #e7f0f8); font-family: Consolas, "Microsoft YaHei", monospace; font-size: 12px; line-height: 1.4; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jammer-card__metric-wide dd { white-space: normal; overflow-wrap: anywhere; }
.jammer-card__section { margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(36, 68, 85, .85); }
.jammer-card__section-title { display: block; margin-bottom: 6px; color: #8fb6d9; font-size: 11px; font-weight: 600; line-height: 1.4; }
.jammer-card__coords { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 1.02fr) minmax(0, .9fr); gap: 4px; padding: 4px 6px; border-radius: 4px; background: rgba(16, 40, 58, .55); color: #c5dae7; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
.jammer-card__coords span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jammer-card__detection + .jammer-card__detection { margin-top: 8px; padding-top: 8px; border-top: 1px dashed #244455; }
.jammer-card__targets { display: grid; gap: 6px; margin-top: 6px; }
.jammer-card__target-row { display: grid; gap: 3px; }
.jammer-card__target-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.jammer-card__target-name { color: #e7f0f8; font-size: 11px; font-weight: 600; }
.jammer-card__target-prob { flex-shrink: 0; color: #f5b942; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
.jammer-card__bands { display: grid; gap: 5px; }
.jammer-card__band-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 4px 6px; border-radius: 4px; background: rgba(16, 40, 58, .55); font-size: 11px; }
.jammer-card__band-spec { min-width: 0; color: #e7f0f8; font-family: Consolas, "Microsoft YaHei", monospace; font-variant-numeric: tabular-nums; }
.jammer-card__actions { display: grid; gap: 6px; }
.jammer-card__action-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.jammer-card__action-target { flex: 1; min-width: 0; color: #e7f0f8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jammer-card__action-freq { flex-shrink: 0; color: #4bd9f2; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
.jammer-card__action-mode { flex-shrink: 0; color: #8fb6d9; font-size: 11px; }
.jammer-card__events { display: grid; gap: 5px; }
.jammer-card__event-row { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; }
.jammer-card__event-row.is-expanded { align-items: flex-start; }
.jammer-card__event-time { flex-shrink: 0; color: #8aa6b8; font-family: Consolas, "Microsoft YaHei", monospace; font-variant-numeric: tabular-nums; }
.jammer-card__event-targets { flex: 1; min-width: 0; color: #e7f0f8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jammer-card__event-targets.is-expandable { cursor: pointer; }
.jammer-card__event-row.is-expanded .jammer-card__event-targets { white-space: normal; overflow: visible; overflow-wrap: anywhere; line-height: 1.5; }
.jammer-card__event-toggle { flex-shrink: 0; padding: 0 4px; border: none; background: transparent; color: #4bd9f2; font: inherit; font-size: 11px; cursor: pointer; }
.jammer-card__event-toggle:hover { text-decoration: underline; }
.engine-evidence .jammer-card__empty { margin: 2px 0 0; color: var(--el-text-color-secondary, #8aa6b8); font-size: 12px; }
.decision-overview { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0 8px; }
.decision-overview__chip { padding: 2px 8px; border: 1px solid rgba(114, 154, 180, .3); border-radius: 999px; background: rgba(16, 40, 58, .55); color: #9cb8ca; font-size: 11px; font-variant-numeric: tabular-nums; }
.decision-overview__chip.is-active { border-color: rgba(245, 185, 66, .55); background: rgba(245, 185, 66, .14); color: #ffd88a; }
.decision-overview__chip.is-danger { border-color: rgba(255, 102, 122, .55); background: rgba(255, 102, 122, .14); color: #ffb3be; }
.decision-overview__chip.is-info { border-color: rgba(75, 217, 242, .45); background: rgba(75, 217, 242, .12); color: #9cf0ff; }
.decision-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; }
.decision-filters__direction { flex-shrink: 0; }
.decision-filters__direction :deep(.el-radio-button__inner) { padding: 4px 8px; font-size: 11px; }
.decision-filters__node { flex: 1; min-width: 120px; }
.decision-group + .decision-group { margin-top: 14px; }
.decision-group__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.decision-group__head h4 { margin: 0; color: var(--console-text, #e7f0f8); font-size: 13px; font-weight: 600; }
.decision-group--collapsible > summary { list-style: none; cursor: pointer; user-select: none; }
.decision-group--collapsible > summary::-webkit-details-marker { display: none; }
.decision-group__summary-title { display: inline-flex; align-items: center; gap: 6px; }
.decision-group__chevron { color: #78a3be; font-size: 11px; }
.decision-group--collapsible:not([open]) > .decision-group__head { margin-bottom: 0; padding: 6px 8px; border: 1px solid rgba(36, 68, 85, .85); border-radius: 6px; background: rgba(5, 20, 32, .35); }
.decision-card-list { display: grid; gap: 10px; }
.engine-evidence .decision-card { display: grid; gap: 8px; padding: 10px 11px; border: 1px solid #244455; border-radius: 6px; background: rgba(5, 20, 32, .45); }
.engine-evidence .decision-card--switched { border-left: 3px solid #4bd9f2; }
.engine-evidence .decision-card--switch { border-left: 3px solid #f5b942; }
.engine-evidence .decision-card--switch.is-interactive { cursor: pointer; transition: border-color .15s ease, background-color .15s ease, box-shadow .15s ease; }
.engine-evidence .decision-card--switch.is-interactive:hover { border-color: rgba(75, 217, 242, .6); background: rgba(10, 34, 52, .65); }
.engine-evidence .decision-card--switch.is-selected { border-color: #4bd9f2; border-left-color: #4bd9f2; background: rgba(14, 48, 70, .72); box-shadow: 0 0 0 1px rgba(75, 217, 242, .25); }
.engine-evidence .decision-card--alarm { border-left: 3px solid #ff667a; }
.decision-card__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.decision-card__meta { display: inline-flex; flex-shrink: 0; align-items: center; gap: 6px; }
.decision-card__title { display: flex; align-items: center; gap: 6px; min-width: 0; }
.decision-card__title strong { min-width: 0; color: var(--console-text, #e7f0f8); font-size: 13px; line-height: 1.4; overflow-wrap: anywhere; }
.decision-card__hops-count, .decision-card__time, .decision-alarm__meta { flex-shrink: 0; color: #8aa6b8; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
.decision-hops { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 5px; padding: 6px 8px; border-radius: 5px; background: rgba(16, 40, 58, .55); }
.decision-hop__node { padding: 1px 6px; border: 1px solid rgba(114, 154, 180, .35); border-radius: 4px; background: rgba(7, 21, 34, .85); color: #e7f0f8; font-size: 11px; line-height: 1.5; }
.decision-hop__link { padding: 1px 6px; border-radius: 999px; background: rgba(66, 216, 255, .14); color: #4fd6ff; font-size: 11px; font-weight: 500; line-height: 1.5; }
.decision-hop__link--removed { border: 1px solid rgba(245, 185, 66, .55); background: rgba(245, 185, 66, .2); color: #ffd88a; }
.decision-hop__link--added { border: 1px solid rgba(75, 217, 242, .65); background: rgba(75, 217, 242, .22); color: #9cf0ff; font-weight: 600; }
.decision-hop__arrow { color: #6c8ea4; font-size: 11px; }
.decision-medium-change { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.decision-medium-change__text { color: #d8eefc; font-size: 11.5px; font-weight: 500; }
.decision-business, .decision-reasons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.decision-label { flex-shrink: 0; color: #8aa6b8; font-size: 11px; }
.decision-business__tags, .decision-reason-list { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.decision-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 0; padding-top: 8px; border-top: 1px solid rgba(36, 68, 85, .75); }
.decision-metrics > div { min-width: 0; padding: 4px 6px; border-radius: 4px; background: rgba(16, 40, 58, .42); }
.decision-metrics dt { color: #8aa6b8; font-size: 11px; line-height: 1.35; }
.decision-metrics dd { margin: 2px 0 0; color: #e7f0f8; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.decision-route-diff { display: grid; gap: 6px; }
.decision-route-row { display: grid; gap: 4px; }
.decision-route-badge { justify-self: start; padding: 1px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; }
.decision-route-badge--old { background: rgba(245, 185, 66, .16); color: #f5b942; }
.decision-route-badge--new { background: rgba(75, 217, 242, .16); color: #4bd9f2; }
.decision-reason-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.decision-reason-link { color: #8aa6b8; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; }
.decision-reason-threshold { color: #ffd88a; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
.decision-candidates { margin-top: 2px; padding-top: 8px; border-top: 1px solid rgba(36, 68, 85, .75); }
.decision-candidates__summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; color: #9cf0ff; font-size: 11.5px; font-weight: 600; cursor: pointer; user-select: none; }
.decision-candidates--inline .decision-candidates__summary { cursor: default; }
.decision-candidate-list { display: grid; gap: 6px; margin-top: 6px; }
.decision-candidate-card { display: grid; gap: 5px; padding: 7px 8px; border: 1px solid rgba(36, 68, 85, .9); border-radius: 5px; background: rgba(11, 29, 44, .65); }
.decision-candidate-card.is-selected { border-color: rgba(75, 217, 242, .65); background: rgba(16, 52, 72, .72); }
.decision-candidate-card__head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.decision-candidate-card__title { color: #d8eefc; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
.decision-hops--compact { padding: 4px 6px; }
.decision-candidate-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; margin: 0; }
.decision-candidate-metrics > div { min-width: 0; padding: 3px 5px; border-radius: 4px; background: rgba(16, 40, 58, .5); }
.decision-candidate-metrics dt { color: #8aa6b8; font-size: 10px; line-height: 1.3; }
.decision-candidate-metrics dd { margin: 1px 0 0; color: #e7f0f8; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.decision-jammer-context { display: grid; gap: 4px; margin-top: 8px; padding-top: 6px; border-top: 1px dashed rgba(255, 102, 122, .35); }
.decision-jammer-context__list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.decision-jammer-context__list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; padding: 4px 6px; border-radius: 4px; background: rgba(74, 24, 38, .35); color: #ffd4da; font-size: 11px; font-family: Consolas, "Microsoft YaHei", monospace; font-variant-numeric: tabular-nums; }
.decision-jammer-context__list strong { color: #fff; font-family: inherit; }
.decision-card__action { padding-top: 6px; border-top: 1px dashed rgba(36, 68, 85, .8); color: #78a3be; font-size: 11px; }
.decision-card__action-active { color: #4bd9f2; font-weight: 600; }
.decision-card__locate-btn { padding: 0; border: none; background: transparent; color: #4bd9f2; font: inherit; font-size: 11px; cursor: pointer; }
.decision-card__locate-btn:hover { text-decoration: underline; }
.decision-initial-route { margin-top: 2px; }
.decision-initial-route > summary { color: #8aa6b8; font-size: 11px; cursor: pointer; user-select: none; }
.decision-initial-route > summary:hover { color: #c5dae7; }
.decision-hops--initial { margin-top: 6px; opacity: .88; }
.decision-alarm__link { color: var(--console-text, #e7f0f8); font-size: 12px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.engine-evidence .decision-alarm__msg { margin: 0; color: #ffd4da; font-size: 12px; line-height: 1.5; }
.engine-evidence .decision-alarm__path { margin: 0; color: #8aa6b8; font-size: 11px; line-height: 1.4; }
.engine-evidence .decision-empty { margin: 0; color: var(--el-text-color-secondary, #8aa6b8); font-size: 12px; }
.quality-card-evidence { margin: 6px 0 8px; padding: 6px 8px; border: 1px solid rgba(245, 185, 66, .42); border-left: 3px solid #f5b942; border-radius: 5px; background: rgba(66, 44, 12, .28); }
.quality-card-evidence--jammed { border-color: rgba(255, 92, 118, .52); border-left-color: #ff4d6d; background: rgba(96, 18, 34, .36); }
.quality-card-evidence__head strong { color: #ffd88a; font-size: 11px; }
.quality-card-evidence--jammed .quality-card-evidence__head strong { color: #ff9eb0; }
.engine-evidence .quality-card-evidence__summary { margin: 3px 0 0; color: #e7f0f8; font-size: 11px; line-height: 1.45; }
.quality-card-evidence__jammers { display: grid; gap: 3px; margin: 5px 0 0; padding: 4px 0 0; border-top: 1px dashed rgba(255, 120, 140, .28); list-style: none; }
.quality-card-evidence__jammers li { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px; font-size: 11px; color: #fff; }
.quality-card-evidence__meta { color: #c5dae7; font-family: Consolas, "Microsoft YaHei", monospace; font-size: 11px; font-variant-numeric: tabular-nums; }
</style>

<style scoped src="./quality-cards.css"></style>
