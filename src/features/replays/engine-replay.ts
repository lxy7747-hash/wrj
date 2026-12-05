import type { EngineCandidatePathDecision, EngineFrameSnapshot, Link } from '../../contracts/domain-models'
import { isEngineCandidatePathDecision, isEngineFrameId, isEngineFrameSnapshot, isEngineLinkSegment } from '../data-exchange/engine-frame-snapshot'
import type { EngineLinkPreSwitchSnapshot, EngineRouteResolution, EngineSwitchEntry } from '../situation/engine-route-highlights'

export type EngineReplayTimelineMarkerKind = 'DETECTION' | 'JAMMING' | 'ALARM' | 'SWITCH'

export interface EngineReplayTimelineMarker {
  id: string
  kind: EngineReplayTimelineMarkerKind
  time: number
  frameId: number
  label: string
  detail: string
  /** 关联的平台 ID 列表（可选），用于前端映射为场景中文平台名称。 */
  actorIds?: string[]
}

type FrameItem<T> = { frameId: number; simulationTime: number } & T
export interface EngineReplayEvidence {
  engineFrame: EngineFrameSnapshot | null
  engineEvents: FrameItem<{ event: EngineFrameSnapshot['events'][number] }>[]
  engineSwitches: EngineSwitchEntry[]
  engineAlarms: FrameItem<{ alarm: EngineFrameSnapshot['routing']['alarms'][number] }>[]
  engineCandidateDecisions?: FrameItem<{ decision: EngineCandidatePathDecision }>[]
}
export interface EngineReplaySnapshot extends EngineReplayEvidence {
  runId: string
  scenarioId: string
  sourceSha256: string
  frameCount: number
  epochs: { engineEpoch: number; frameCount: number; firstTime: number; lastTime: number }[]
  engineEpoch: number
  time: number
  nextFrameTime: number | null
  historyTruncated: boolean
  links: Pick<Link, 'id' | 'type' | 'sourcePlatformId' | 'targetPlatformId'>[]
  /** 整轮运行的关键事件时间轴索引（侦测、进入干扰、受扰告警、链路切换），供进度条打点与一键跳转。 */
  timelineMarkers?: EngineReplayTimelineMarker[]
}

const TIMELINE_MARKER_KINDS = new Set<EngineReplayTimelineMarkerKind>(['DETECTION', 'JAMMING', 'ALARM', 'SWITCH'])

function isTimelineMarker(value: unknown): value is EngineReplayTimelineMarker {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const m = value as Partial<EngineReplayTimelineMarker>
  return typeof m.id === 'string' && m.id.length > 0
    && typeof m.kind === 'string' && TIMELINE_MARKER_KINDS.has(m.kind as EngineReplayTimelineMarkerKind)
    && typeof m.time === 'number' && Number.isFinite(m.time) && m.time >= 0
    && isEngineFrameId(m.frameId)
    && typeof m.label === 'string' && m.label.length > 0
    && typeof m.detail === 'string'
    && (m.actorIds === undefined || (Array.isArray(m.actorIds) && m.actorIds.every(id => typeof id === 'string')))
}

function isRouteResolution(value: EngineRouteResolution | undefined, nodeCount: number): boolean {
  return !!value && value.totalHops === Math.max(0, nodeCount - 1)
    && Number.isSafeInteger(value.resolvedHops) && value.resolvedHops >= 0 && value.resolvedHops <= value.totalHops
    && Array.isArray(value.linkIds) && value.linkIds.length <= value.resolvedHops
    && value.linkIds.every(id => typeof id === 'string' && id.length > 0) && new Set(value.linkIds).size === value.linkIds.length
}

function isPreSwitchSnapshots(
  value: Record<string, EngineLinkPreSwitchSnapshot> | undefined,
  maxTime: number,
): boolean {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([linkId, item]) => (
    linkId.length > 0
    && Boolean(item)
    && typeof item === 'object'
    && isEngineFrameId(item.frameId)
    && typeof item.simulationTime === 'number'
    && Number.isFinite(item.simulationTime)
    && item.simulationTime >= 0
    && item.simulationTime <= maxTime
    && Array.isArray(item.segments)
    && item.segments.length > 0
    && item.segments.every(isEngineLinkSegment)
    && [item.modelVersion, item.modulation].every(value => value === undefined || value === null || typeof value === 'string')
  ))
}

export function isEngineReplaySnapshot(value: unknown): value is EngineReplaySnapshot {
  if (!value || typeof value !== 'object') return false
  const v = value as EngineReplaySnapshot
  const number = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  const integer = (n: unknown): n is number => number(n) && Number.isSafeInteger(n)
  if (typeof v.runId !== 'string' || !v.runId.startsWith('RUN-') || typeof v.scenarioId !== 'string'
    || typeof v.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(v.sourceSha256)
    || !integer(v.frameCount) || !integer(v.engineEpoch) || !number(v.time) || typeof v.historyTruncated !== 'boolean'
    || !(v.nextFrameTime === null || number(v.nextFrameTime) && v.nextFrameTime > v.time)
    || !Array.isArray(v.epochs) || !v.epochs.every(e => e && integer(e.engineEpoch) && integer(e.frameCount) && e.frameCount > 0 && number(e.firstTime) && number(e.lastTime) && e.lastTime >= e.firstTime)
    || new Set(v.epochs.map(e => e.engineEpoch)).size !== v.epochs.length
    || v.epochs.reduce((sum, e) => sum + e.frameCount, 0) !== v.frameCount
    || (v.epochs.length > 0 && !v.epochs.some(e => e.engineEpoch === v.engineEpoch))
    || !Array.isArray(v.links) || !v.links.every(l => l && typeof l.id === 'string' && ['SAT', 'MICROWAVE', 'DATALINK', 'LASER', 'FIBER'].includes(l.type) && typeof l.sourcePlatformId === 'string' && typeof l.targetPlatformId === 'string')
    || (v.timelineMarkers !== undefined && (!Array.isArray(v.timelineMarkers) || v.timelineMarkers.length > 200 || !v.timelineMarkers.every(isTimelineMarker)))) return false
  const rows = [v.engineEvents, v.engineSwitches, v.engineAlarms]
  if (!rows.every(items => Array.isArray(items) && items.length <= 200 && items.every(item => item && isEngineFrameId(item.frameId) && number(item.simulationTime) && item.simulationTime <= v.time))) return false
  if (v.engineFrame === null) return rows.every(items => items.length === 0)
  if (!isEngineFrameSnapshot(v.engineFrame) || v.engineFrame.runId !== v.runId || v.engineFrame.engineEpoch !== v.engineEpoch || v.engineFrame.simulationTime > v.time) return false
  // Reuse the frame's nested payload validation for historical event rows.
  return isEngineFrameSnapshot({ ...v.engineFrame, events: v.engineEvents.map(item => item.event),
    routing: { switches: v.engineSwitches.map(item => item.route), alarms: v.engineAlarms.map(item => item.alarm) } })
    && v.engineSwitches.every(({ route, resolution, beforeSnapshots, candidateDecision }) => (
      (resolution === undefined || (
        isRouteResolution(resolution?.before, route.oldNodes.length) && isRouteResolution(resolution?.after, route.nodes.length)))
      && isPreSwitchSnapshots(beforeSnapshots, v.time)
      && (candidateDecision === undefined || isEngineCandidatePathDecision(candidateDecision))
    ))
    && (v.engineCandidateDecisions === undefined || (
      Array.isArray(v.engineCandidateDecisions)
      && v.engineCandidateDecisions.length <= 200
      && v.engineCandidateDecisions.every(item => item && isEngineFrameId(item.frameId) && number(item.simulationTime) && item.simulationTime <= v.time && isEngineCandidatePathDecision(item.decision))
    ))
}
