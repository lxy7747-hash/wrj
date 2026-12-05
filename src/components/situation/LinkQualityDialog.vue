<script setup lang="ts">
import { computed } from 'vue'
import type { EngineFrameSnapshot, EngineLinkSegment, Link, Platform, UiLinkStatus } from '../../contracts/domain-models'
import { inferEngineSegmentMedium, isBeyondLineOfSightError, type EngineConfiguredLinkStatus } from '../../features/situation/engine-link-statuses'
import type { EngineLinkPreSwitchSnapshot } from '../../features/situation/engine-route-highlights'
import { formatCommunicationPortLabel } from '../../features/situation/file-message-links'
import type { PositionUpdate } from '../../features/situation/position-updates'
import { scenarioPlatformLabel } from '../../features/scenarios/scenario-basic'
import type { RuntimeLinkQualityView } from '../../features/situation/runtime-quality-view'
import { RUNTIME_STATUS_LABELS, runtimeDecisionReason } from '../../features/situation/runtime-quality-view'
import { reportTime } from '../../features/reports/local-report'
import { reportLinkLabel } from '../../features/reports/report-link-label'
import { engineSegmentLossRows, frameCommunicationRows, frameParameterText } from '../../features/reports/engine-segment-details'
import { summarizeSegmentJammingEvidence } from '../../features/situation/engine-narrative'
import LinkFrameParameters from './LinkFrameParameters.vue'
import { segmentPortSettings, type RunPortSettings } from '../../features/situation/run-port-settings'
import {
  PLATFORM_TYPE_LABELS,
  formatBer,
  formatLinkTypeLabel,
  type SituationLinkView,
} from '../../features/situation/situation-model'

const props = defineProps<{
  modelValue: boolean
  link: SituationLinkView | null
  configuredLink?: Link | null
  oldPathQuality?: {
    lastReport?: EngineConfiguredLinkStatus
    switchStatus?: UiLinkStatus
    snapshot?: EngineLinkPreSwitchSnapshot
  }
  directions?: readonly Pick<Link, 'id' | 'direction'>[]
  runtimeQuality?: RuntimeLinkQualityView | null
  engineSegments?: EngineLinkSegment[]
  engineFrame?: EngineFrameSnapshot | null
  runPorts?: RunPortSettings
  engineSourceLabel?: string
  nodePositions?: readonly PositionUpdate[]
  fileLink?: { linkId: string; sourceName: string; destinationName: string; typeLabel: string; registeredAt: number; deviceStatus: string } | null
  platforms?: readonly Pick<Platform, 'id' | 'name'>[]
}>()

defineEmits<{ 'update:modelValue': [value: boolean]; 'select-direction': [linkId: string] }>()

/** 引擎可选提供的质量扩展字段；缺省显示“暂无数据”，有值后直接展示。 */
function optionalMetric(value: number | null | undefined, digits: number, unit: string): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : '暂无数据'
}

/** 优先展示明确毫秒单位的 delayMs，旧报文仅提供原值 delay 时保留“单位待确认”说明。 */
function engineSegmentDelay(segment: EngineLinkSegment): { label: string; value: string } {
  if (typeof segment.quality.delayMs === 'number' && Number.isFinite(segment.quality.delayMs)) {
    return { label: '时延', value: optionalMetric(segment.quality.delayMs, 3, ' ms') }
  }
  if (typeof segment.quality.delay === 'number' && Number.isFinite(segment.quality.delay)) {
    return { label: '时延（原值，单位待确认）', value: optionalMetric(segment.quality.delay, 6, '') }
  }
  return {
    label: Object.hasOwn(segment.quality, 'delayMs') ? '时延' : '时延（原值，单位待确认）',
    value: '暂无数据',
  }
}

const runtimeMeasurement = computed(() => props.runtimeQuality?.measurement ?? null)
const runPortsForFrame = computed(() => !props.engineFrame || props.engineFrame.runId === props.runPorts?.runId ? props.runPorts : undefined)
const usingOldPathSnapshot = computed(() => (
  (props.engineSegments?.length ?? 0) === 0
  && Boolean(props.oldPathQuality?.snapshot?.segments.length)
))
const engineSegments = computed(() => (
  props.engineSegments?.length
    ? props.engineSegments
    : (props.oldPathQuality?.snapshot?.segments ?? [])
))
const segmentSourceFrameId = computed(() => (
  usingOldPathSnapshot.value ? props.oldPathQuality?.snapshot?.frameId : props.engineFrame?.frameId
))
const segmentSourceSimulationTime = computed(() => (
  usingOldPathSnapshot.value ? props.oldPathQuality?.snapshot?.simulationTime : props.engineFrame?.simulationTime
))
const segmentModelVersion = computed(() => (
  usingOldPathSnapshot.value
    ? (props.oldPathQuality?.snapshot?.modelVersion ?? props.engineFrame?.modelVersion)
    : props.engineFrame?.modelVersion
))
const segmentModulation = computed(() => (
  usingOldPathSnapshot.value
    ? (props.oldPathQuality?.snapshot?.modulation ?? props.engineFrame?.modulation)
    : props.engineFrame?.modulation
))
const selectedLinkId = computed(() => props.configuredLink?.id ?? props.runtimeQuality?.linkId ?? props.link?.linkId
  ?? props.fileLink?.linkId ?? engineSegments.value[0]?.linkIds[0] ?? '')
const headerLinkType = computed(() => {
  if (props.configuredLink) {
    return formatLinkTypeLabel(
      props.configuredLink.type,
      props.configuredLink.type === 'DATALINK' ? (props.configuredLink.band ?? 'C') : undefined,
    )
  }
  if (props.link) {
    return formatLinkTypeLabel(props.link.type, props.link.band)
  }
  const firstSegment = engineSegments.value[0]
  if (firstSegment) {
    const medium = inferEngineSegmentMedium(firstSegment.sourcePort, firstSegment.targetPort)
    if (medium) return formatLinkTypeLabel(medium.type, medium.band)
  }
  return reportLinkLabel(selectedLinkId.value, null).split(' · ')[0] || '链路'
})
const subtitle = computed(() => {
  const label = headerLinkType.value
  if (props.oldPathQuality) return `${label} · 旧路径`
  if (engineSegments.value.length) return `${label} · ${props.engineSourceLabel ?? '引擎数据（状态未确认）'}`
  if (props.runtimeQuality) return `${label} · 本次运行 · 帧 ${props.runtimeQuality.frameId}`
  if (props.link) return `${label} · 固定帧 ${props.link.frameId}`
  if (props.configuredLink) return `${label} · 所选场景配置`
  if (props.fileLink) return `${props.fileLink.typeLabel} · 本地通信关联`
  return '链路不存在或已从当前帧移除'
})

function platformLabel(id: string | null, engineName?: string | null): string {
  const sceneLabel = id ? scenarioPlatformLabel(props.platforms ?? [], id) : ''
  const label = sceneLabel && sceneLabel !== id ? sceneLabel : engineName?.trim() || id || ''
  if (label === 'command_vehicle') return PLATFORM_TYPE_LABELS.GROUND_CLUSTER_COMMAND_NODE
  if (label === 'rear_comm_vehicle') return PLATFORM_TYPE_LABELS.REAR_COMMAND_NODE
  const missionNumber = /^mission_uav_(\d+)$/u.exec(label)?.[1]
  if (missionNumber) return `任务无人机 ${missionNumber}`
  const groundJammer = /^jammer_station_(\d+)$/u.exec(label)?.[1]
  if (groundJammer) return `地面干扰站 ${Number(groundJammer)}`
  const airJammer = /^jammer_(?:airborne|airbround)_(\d+)$/u.exec(label)?.[1]
  if (airJammer) return `机载干扰平台 ${Number(airJammer)}`
  return label || '暂无数据'
}

function segmentEvidence(segment: EngineLinkSegment) {
  return summarizeSegmentJammingEvidence(segment, platformLabel, props.engineFrame?.jammers)
}

function endpointLabel(id: string | null, engineName: string | null, port: string | null): string {
  return `${platformLabel(id, engineName)}（${port ? formatCommunicationPortLabel(port) : '端口暂无数据'}）`
}

const positionsByPlatform = computed(() => new Map(props.nodePositions?.map(position => [position.platformId, position])))
function segmentEndpoints(segment: EngineLinkSegment) {
  return [
    { role: '发送端', id: segment.sourcePlatformId, name: segment.sourceName },
    { role: '接收端', id: segment.targetPlatformId, name: segment.targetName },
  ].map(({ role, id, name }) => ({
    role, name: platformLabel(id, name), position: id ? positionsByPlatform.value.get(id) : undefined,
  }))
}

const currentDirection = computed<'FORWARD' | 'REVERSE' | null>(() => {
  if (props.configuredLink?.direction) return props.configuredLink.direction
  if (props.link?.direction) return props.link.direction
  const matched = props.directions?.find(item => item.id === selectedLinkId.value)?.direction
  if (matched) return matched
  const firstSegment = engineSegments.value[0]
  if (firstSegment) {
    const ports = [firstSegment.sourcePort?.toLowerCase() ?? '', firstSegment.targetPort?.toLowerCase() ?? '']
    if (ports.some(port => port.includes('uplink') || port === 'sat_link_a')) return 'FORWARD'
    if (ports.some(port => port.includes('downlink') || port === 'sat_link_b')) return 'REVERSE'
  }
  const idLower = selectedLinkId.value.toLowerCase()
  if (idLower.includes('forward')) return 'FORWARD'
  if (idLower.includes('return') || idLower.includes('reverse')) return 'REVERSE'
  return null
})
const currentDirectionLabel = computed(() => (
  currentDirection.value === 'FORWARD' ? '前向' : currentDirection.value === 'REVERSE' ? '返向' : ''
))
const engineStatusLabel = (segment: EngineLinkSegment) => isBeyondLineOfSightError(segment.error) ? '中断（超视距）'
  : segment.error ? '异常（状态未知）'
  : segment.status === 'UP' ? '正常' : segment.status === 'DEGRADED' ? '劣化' : segment.status === 'DOWN' ? '中断' : '未知'
function engineStatusTone(segment: EngineLinkSegment): 'up' | 'degraded' | 'down' | 'unknown' {
  if (isBeyondLineOfSightError(segment.error)) return 'down'
  if (segment.error) return 'unknown'
  if (segment.status === 'UP') return 'up'
  if (segment.status === 'DEGRADED') return 'degraded'
  if (segment.status === 'DOWN') return 'down'
  return 'unknown'
}
function isSignificantJamming(value: number | null | undefined): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
const runtimeLossFields = [
  { key: 'freeSpaceLossDb', label: '自由空间损耗' },
  { key: 'seaMultipathLossDb', label: '海面多径损耗' },
  { key: 'atmosphericLossDb', label: '大气损耗' },
  { key: 'cloudRainLossDb', label: '云雨损耗' },
  { key: 'jammingLossDb', label: '干扰损耗' },
] as const

const uiStatusLabel = computed(() => ({
  UP: '正常',
  DEGRADED: '劣化',
  DOWN: '中断',
})[props.link?.status ?? 'UP'])

const canonicalStatusLabel = computed(() => ({
  UP: '正常',
  DOWN: '中断',
})[props.link?.canonicalStatus ?? 'UP'])

const freshnessLabel = computed(() => (props.link?.ageMs === 0 ? '新鲜' : '存在延迟'))
const stale = computed(() => props.link !== null && props.link.ageMs > 0)
const otherFrameParameters = computed(() => {
  if (props.engineFrame || props.oldPathQuality) return {}
  const measurement = runtimeMeasurement.value
  if (measurement) return { input: measurement.quality.inputTrace, distanceM: measurement.distanceMeters }
  const record = !stale.value && props.link?.detailed
  return record ? {
    input: { frequencyGHz: record.frequency / 1000, bandwidthMHz: record.bandwidth, dataRateMbps: record.dataRate },
    distanceM: record.distance,
  } : {}
})

const otherConfiguredParameters = computed(() => {
  const measurement = runtimeMeasurement.value
  const endpoints = measurement ? {
    sourcePlatformId: measurement.sourcePlatformId, sourcePort: measurement.sourcePortId,
    targetPlatformId: measurement.destinationPlatformId, targetPort: measurement.destinationPortId,
  } : undefined
  return segmentPortSettings(runPortsForFrame.value, selectedLinkId.value, endpoints)
})

/**
 * 把链路状态原因转换为中文说明。
 * @param reason 固定帧中的原因码或中文原因。
 * @returns 可直接展示的中文说明。
 * @sideeffect 无副作用。
 */
function reasonLabel(reason: string): string {
  return {
    INTERFERENCE: '受干扰触发切换',
    LINK_DOWN: '原链路中断触发切换',
    BER_BELOW_THRESHOLD: '误码率低于阈值',
    BER_THRESHOLD_AND_HYSTERESIS: '误码率超过阈值并满足稳定帧条件',
  }[reason] ?? reason
}
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    width="min(48rem, calc(100vw - 2rem))"
    class="link-quality-dialog scenario-dialog"
    append-to-body
    :close-on-click-modal="false"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <template #header>
      <div class="link-quality-dialog__header">
        <div class="link-quality-dialog__title-row">
          <span>链路质量详情</span>
          <span
            v-if="currentDirection"
            class="link-direction-badge"
            :class="`link-direction-badge--${currentDirection.toLowerCase()}`"
            data-testid="link-detail-direction-badge"
          >
            <i aria-hidden="true">{{ currentDirection === 'FORWARD' ? '↗' : '↙' }}</i>{{ currentDirectionLabel }}链路
          </span>
        </div>
        <strong :title="selectedLinkId">{{ subtitle }}</strong>
      </div>
    </template>

    <div class="link-quality-dialog__scroll">
      <div v-if="directions?.length" class="link-quality-dialog__toolbar">
        <span class="link-quality-dialog__toolbar-label">
          切换传输方向
          <em v-if="currentDirectionLabel" class="link-quality-dialog__toolbar-current" :class="`link-quality-dialog__toolbar-current--${currentDirection?.toLowerCase()}`">
            当前：{{ currentDirectionLabel }}
          </em>
        </span>
        <el-radio-group
          :model-value="selectedLinkId"
          size="small"
          aria-label="链路传输方向"
          data-testid="link-detail-directions"
          @update:model-value="typeof $event === 'string' && $emit('select-direction', $event)"
        >
          <el-radio-button v-for="direction in directions" :key="direction.id" :value="direction.id">
            {{ direction.direction === 'FORWARD' ? '前向' : '返向' }}
          </el-radio-button>
        </el-radio-group>
      </div>

      <div v-if="oldPathQuality" class="link-quality-dialog__body link-quality-dialog__old-path" data-testid="link-detail-old-path">
        <div class="link-quality-dialog__old-path-head">
          <strong>原路径 · 已停用</strong>
          <span v-if="oldPathQuality.switchStatus" class="link-status-pill" :class="`link-status-pill--${oldPathQuality.switchStatus.toLowerCase()}`">
            停用时记录的状态：{{ RUNTIME_STATUS_LABELS[oldPathQuality.switchStatus] }}
          </span>
        </div>
        <p v-if="oldPathQuality.lastReport">
          最后一次链路质量：{{ RUNTIME_STATUS_LABELS[oldPathQuality.lastReport.status] }}
          · 帧 {{ oldPathQuality.lastReport.frameId }} · {{ reportTime(oldPathQuality.lastReport.simulationTime) }}
          <span v-if="oldPathQuality.lastReport.ber != null"> · 误码率(BER)：{{ formatBer(oldPathQuality.lastReport.ber) }}</span>
        </p>
        <p v-else-if="oldPathQuality.snapshot">
          切换前最后一次测量：帧 {{ oldPathQuality.snapshot.frameId }} · {{ reportTime(oldPathQuality.snapshot.simulationTime) }}
        </p>
        <p v-else>最后一次链路质量：暂无测量记录</p>
      </div>

      <div v-if="engineSegments.length" class="link-quality-dialog__body link-quality-dialog__runtime" data-testid="link-detail-engine-segments">
        <p class="engine-meta-bar">
          <span class="engine-meta-bar__main">
            {{ usingOldPathSnapshot ? '切换前状态 · ' : '' }}来源帧 {{ segmentSourceFrameId ?? '暂无数据' }} · 源仿真时刻 {{ segmentSourceSimulationTime != null ? reportTime(segmentSourceSimulationTime) : '暂无数据' }}
          </span>
          <span class="engine-meta-bar__note">
            {{ usingOldPathSnapshot ? '当前链路已切出，以下为切换前最后一次实测状态数值。' : '以下是各段质量，不代表整条链路。' }}
          </span>
        </p>
        <article v-for="(segment, index) in engineSegments" :key="`${engineFrame?.runId}:${engineFrame?.engineEpoch}:${segmentSourceFrameId ?? 'live'}:${segment.linkId}:${index}`" class="engine-segment">
          <strong>{{ endpointLabel(segment.sourcePlatformId, segment.sourceName, segment.sourcePort) }} → {{ endpointLabel(segment.targetPlatformId, segment.targetName, segment.targetPort) }}</strong>
          <section
            v-if="segmentEvidence(segment).shouldShow"
            class="link-jamming-evidence"
            :class="{ 'link-jamming-evidence--jammed': segmentEvidence(segment).isJammed }"
            data-testid="link-jamming-evidence"
          >
            <header class="link-jamming-evidence__head">
              <span class="link-jamming-evidence__tag">{{ segmentEvidence(segment).title }}</span>
              <span v-if="segmentEvidence(segment).linkFrequencyGHz !== null" class="link-jamming-evidence__freq">
                链路工作频段 {{ Number(segmentEvidence(segment).linkFrequencyGHz!.toFixed(3)) }} GHz
              </span>
            </header>
            <p class="link-jamming-evidence__summary">{{ segmentEvidence(segment).summary }}</p>
            <ul v-if="segmentEvidence(segment).jammers.length" class="link-jamming-evidence__jammers">
              <li v-for="jammer in segmentEvidence(segment).jammers" :key="jammer.key">
                <strong>{{ jammer.jammerName }}</strong>
                <span v-if="jammer.freqMatchNote" class="link-jamming-evidence__badge link-jamming-evidence__badge--freq">{{ jammer.freqMatchNote }}</span>
                <span v-if="jammer.eirpDbw !== null" class="link-jamming-evidence__specs">干扰 EIRP {{ Number(jammer.eirpDbw.toFixed(1)) }} dBW</span>
                <span v-if="jammer.lossDb !== null" class="link-jamming-evidence__specs">干扰路径损耗 {{ Number(jammer.lossDb.toFixed(2)) }} dB</span>
              </li>
            </ul>
          </section>
          <dl class="link-quality-dialog__grid">
            <div :class="`metric-cell--${engineStatusTone(segment)}`"><dt>引擎状态</dt><dd :class="`status--${engineStatusTone(segment)}`">{{ engineStatusLabel(segment) }}</dd></div>
            <div><dt>干信比(GXB)</dt><dd>{{ optionalMetric(segment.quality.gxbDb, 2, ' dB') }}</dd></div>
            <div><dt>误码率(BER)</dt><dd>{{ segment.quality.ber === null ? '暂无数据' : formatBer(segment.quality.ber) }}</dd></div>
            <div><dt>抗干扰余量</dt><dd>{{ optionalMetric(segment.quality.marginDb, 2, ' dB') }}</dd></div>
            <div :class="{ 'metric-cell--warn': isSignificantJamming(segment.losses.jammingDb) }"><dt>干扰损耗</dt><dd :class="{ 'status--degraded': isSignificantJamming(segment.losses.jammingDb) }">{{ optionalMetric(segment.losses.jammingDb, 2, ' dB') }}</dd></div>
            <div><dt>总复合损耗（引擎原值）</dt><dd>{{ optionalMetric(segment.losses.totalDb, 2, ' dB') }}</dd></div>
            <div><dt>雨衰损耗</dt><dd>{{ optionalMetric(segment.losses.rainDb, 2, ' dB') }}</dd></div>
            <div><dt>云衰损耗</dt><dd>{{ optionalMetric(segment.losses.cloudDb, 2, ' dB') }}</dd></div>
            <div><dt>{{ engineSegmentDelay(segment).label }}</dt><dd>{{ engineSegmentDelay(segment).value }}</dd></div>
            <div v-if="segment.quality.delayMs != null && segment.quality.delay != null"><dt>时延（原值，单位待确认）</dt><dd>{{ segment.quality.delay }}</dd></div>
          </dl>
          <LinkFrameParameters :input="segment.inputTrace" :configured="segmentPortSettings(runPortsForFrame, selectedLinkId, segment)" :distance-m="segment.distanceM" :devices="engineFrame?.jammers" :platform-label="platformLabel" />
          <details class="link-detail-accordion">
            <summary>分项损耗</summary>
            <div class="link-detail-accordion__body">
              <dl class="link-quality-dialog__grid"><div v-for="[label, reading] in engineSegmentLossRows(segment.losses)" :key="label"><dt>{{ label }}</dt><dd>{{ reading }}</dd></div></dl>
            </div>
          </details>
          <details class="link-frame-check link-detail-accordion" data-testid="link-frame-check">
            <summary>同帧核对</summary>
            <div class="link-detail-accordion__body">
              <div class="link-frame-check__columns">
                <section aria-label="收发节点实际状态">
                  <h4>收发节点实际状态</h4>
                  <div v-for="endpoint in segmentEndpoints(segment)" :key="endpoint.role" class="link-frame-check__endpoint">
                    <strong>{{ endpoint.role }} · {{ endpoint.name }}</strong>
                    <template v-if="endpoint.position">
                      <dl class="link-frame-check__fields">
                        <div><dt>仿真时刻</dt><dd>{{ endpoint.position.time }} 秒</dd></div>
                        <div><dt>经度 / 纬度</dt><dd>{{ endpoint.position.longitude }}° / {{ endpoint.position.latitude }}°</dd></div>
                        <div><dt>高度</dt><dd>{{ endpoint.position.altitude }} m</dd></div>
                        <div><dt>速度</dt><dd>{{ endpoint.position.speed }} m/s</dd></div>
                      </dl>
                      <p v-if="segmentSourceSimulationTime != null && Math.abs(endpoint.position.time - segmentSourceSimulationTime) > 1e-6" class="link-frame-check__notice">
                        {{ usingOldPathSnapshot ? '节点位置为当前画面时刻，链路指标为切换前快照时刻' : '仿真时刻与链路帧不一致' }}
                      </p>
                    </template>
                    <p v-else class="link-frame-check__notice">暂无运行位置记录</p>
                  </div>
                </section>
                <section aria-label="计算器回传输入">
                  <h4>计算器回传输入</h4>
                  <dl class="link-frame-check__fields">
                    <div><dt>来源帧</dt><dd>{{ segmentSourceFrameId ?? '未提供' }}</dd></div>
                    <div><dt>仿真时刻</dt><dd>{{ segmentSourceSimulationTime != null ? `${segmentSourceSimulationTime} 秒` : '未提供' }}</dd></div>
                    <div><dt>模型版本</dt><dd>{{ segmentModelVersion ?? '未提供' }}</dd></div>
                    <div><dt>调制方式</dt><dd>{{ segmentModulation ?? '未提供' }}</dd></div>
                    <div v-for="[label, reading] in frameCommunicationRows(segment.inputTrace, segment.distanceM)" :key="label"><dt>{{ label }}</dt><dd>{{ frameParameterText(reading) }}</dd></div>
                    <div><dt title="G/T">接收品质因数（dB/K）</dt><dd>{{ frameParameterText(segment.inputTrace.gtDbk) }}</dd></div>
                  </dl>
                </section>
              </div>
            </div>
          </details>
        </article>
      </div>
      <div v-else-if="runtimeQuality && runtimeMeasurement" class="link-quality-dialog__body link-quality-dialog__runtime" data-testid="link-detail-runtime" :data-frame-id="runtimeQuality.frameId">
        <div class="link-quality-dialog__route"><span>{{ runtimeQuality.sourceName }}</span><i aria-hidden="true">→</i><span>{{ runtimeQuality.destinationName }}</span></div>
        <dl class="link-quality-dialog__grid">
          <div><dt>质量测量时刻</dt><dd>{{ reportTime(runtimeQuality.simulationTime) }}</dd></div>
          <div><dt>数据年龄</dt><dd>{{ runtimeQuality.ageMs === null ? '暂无数据' : `${runtimeQuality.ageMs} ms` }}</dd></div>
          <div><dt>信噪比 SNR</dt><dd>{{ optionalMetric(runtimeMeasurement.quality.snrDb, 2, ' dB') }}</dd></div>
          <div><dt>误码率(BER)</dt><dd>{{ runtimeMeasurement.quality.ber === null ? '暂无数据' : formatBer(runtimeMeasurement.quality.ber) }}</dd></div>
          <div><dt>干信比(GXB)</dt><dd>{{ optionalMetric(runtimeMeasurement.quality.gxbDb, 2, ' dB') }}</dd></div>
          <div><dt>路径损耗</dt><dd>{{ optionalMetric(runtimeMeasurement.losses.totalLossDb, 2, ' dB') }}</dd></div>
          <div><dt>模型版本</dt><dd>{{ runtimeMeasurement.quality.modelVersion ?? '暂无数据' }}</dd></div>
          <div><dt>调制方式</dt><dd>{{ runtimeMeasurement.quality.modulation ?? '暂无数据' }}</dd></div>
          <div v-for="field in runtimeLossFields" :key="field.key"><dt>{{ field.label }}</dt><dd>{{ optionalMetric(runtimeMeasurement.losses[field.key], 2, ' dB') }}</dd></div>
          <div><dt>界面状态</dt><dd :class="runtimeQuality.assessment ? `status--${runtimeQuality.assessment.status.toLowerCase()}` : ''">{{ runtimeQuality.assessment ? RUNTIME_STATUS_LABELS[runtimeQuality.assessment.status] : '暂无数据' }}</dd></div>
          <div><dt>判定依据</dt><dd>{{ runtimeQuality.assessment ? runtimeDecisionReason(runtimeQuality.assessment.reason) : '暂无数据' }}</dd></div>
          <div><dt>阈值版本</dt><dd>{{ runtimeQuality.assessment?.thresholdVersion ?? '暂无数据' }}</dd></div>
          <div><dt>稳定帧数</dt><dd>{{ runtimeQuality.assessment?.stableFrames ?? '暂无数据' }}</dd></div>
          <div v-for="label in ['时延', '可用率', '规范状态']" :key="label"><dt>{{ label }}</dt><dd>暂无数据</dd></div>
          <div v-if="runtimeQuality.assessment" class="link-quality-dialog__wide"><dt>判定来源</dt><dd>本机质量快照与场景门限；引擎运行状态以实际反馈为准。</dd></div>
        </dl>
      </div>
      <div v-else-if="!link && fileLink" class="link-quality-dialog__body" data-testid="link-detail-file">
        <div class="link-quality-dialog__route"><span>{{ fileLink.sourceName }}</span><i aria-hidden="true">→</i><span>{{ fileLink.destinationName }}</span></div>
        <dl class="link-quality-dialog__grid">
          <div><dt>设备启停证据</dt><dd>{{ fileLink.deviceStatus }}</dd></div>
          <div><dt>最近登记时刻</dt><dd>{{ Math.floor(fileLink.registeredAt / 60) }}分{{ Number((fileLink.registeredAt % 60).toFixed(3)) }}秒</dd></div>
          <div v-for="label in ['干信比(GXB)', '信噪比 SNR', '误码率(BER)', '路径损耗', '时延', '可用率', '质量判定依据', '质量测量时刻']" :key="label"><dt>{{ label }}</dt><dd>暂无数据</dd></div>
        </dl>
      </div>
      <div v-else-if="!link && configuredLink" class="link-quality-dialog__body" data-testid="link-detail-configured">
        <div class="link-quality-dialog__route" :class="{ 'link-quality-dialog__route--relayed': Boolean(configuredLink.relayPlatformId) }">
          <span>{{ platformLabel(configuredLink.sourcePlatformId) }}</span>
          <i aria-hidden="true"> → </i>
          <template v-if="configuredLink.relayPlatformId">
            <span>{{ platformLabel(configuredLink.relayPlatformId) }}</span>
            <i aria-hidden="true"> → </i>
          </template>
          <span>{{ platformLabel(configuredLink.targetPlatformId) }}</span>
        </div>
        <dl class="link-quality-dialog__grid">
          <div><dt>中继节点</dt><dd>{{ configuredLink.relayPlatformId ? platformLabel(configuredLink.relayPlatformId) : '不经中继' }}</dd></div>
          <div><dt>配置开关</dt><dd :class="configuredLink.enabled === false ? 'status--down' : 'status--up'">{{ configuredLink.enabled === false ? '停用' : '启用' }}</dd></div>
          <div><dt>配置发射功率</dt><dd>{{ configuredLink.txPower }} W</dd></div>
          <div><dt>调制方式</dt><dd>{{ configuredLink.modulation }}</dd></div>
          <div><dt>误码率阈值</dt><dd>{{ formatBer(configuredLink.berThreshold) }}</dd></div>
          <template v-if="!oldPathQuality">
            <div v-for="label in ['干信比(GXB)', '信噪比 SNR', '误码率(BER)', '路径损耗', '时延', '可用率', '界面状态', '规范状态', '质量测量时刻']" :key="label"><dt>{{ label }}</dt><dd>暂无数据</dd></div>
          </template>
        </dl>
      </div>
      <el-empty v-else-if="!link" description="未找到所选链路，未显示历史数据" :image-size="64" data-testid="link-detail-missing" />
      <el-alert
        v-else-if="stale"
        type="warning"
        :closable="false"
        show-icon
        data-testid="link-detail-stale"
        :title="`链路数据已过期 ${link.ageMs} ms，已停止显示历史质量值。`"
      />
      <div v-else class="link-quality-dialog__body" :data-frame-id="link.frameId" data-testid="link-detail-fresh">
        <div class="link-quality-dialog__route">
          <span>{{ link.sourceName }}</span>
          <i aria-hidden="true">→</i>
          <span>{{ link.destinationName }}</span>
        </div>

        <dl class="link-quality-dialog__grid">
          <div><dt>更新时间</dt><dd>{{ link.updatedAt }} s</dd></div>
          <div><dt>信噪比 SNR</dt><dd>{{ link.snrDb.toFixed(2) }} dB</dd></div>
          <div><dt>误码率(BER)</dt><dd>{{ formatBer(link.ber) }}</dd></div>
          <div><dt>干信比(GXB)</dt><dd>{{ optionalMetric(link.detailed?.jsrDb, 2, ' dB') }}</dd></div>
          <div><dt>时延</dt><dd>{{ optionalMetric(link.detailed?.latencyMs, 1, ' ms') }}</dd></div>
          <div><dt>可用率</dt><dd>{{ optionalMetric(link.detailed?.availabilityPercent, 1, ' %') }}</dd></div>
          <div><dt>数据年龄</dt><dd>{{ link.ageMs }} ms</dd></div>
          <div><dt>数据新鲜度</dt><dd>{{ freshnessLabel }}</dd></div>
          <div><dt>界面状态</dt><dd :class="`status--${link.status.toLowerCase()}`">{{ uiStatusLabel }}</dd></div>
          <div><dt>规范状态</dt><dd :class="`status--${link.canonicalStatus.toLowerCase()}`">{{ canonicalStatusLabel }}</dd></div>
          <div><dt>阈值版本</dt><dd>{{ link.thresholdVersion ?? '暂无数据' }}</dd></div>
          <div><dt>干信比阈值</dt><dd>{{ optionalMetric(link.jsrThresholdDb, 2, ' dB') }}</dd></div>
          <div><dt>告警误码率阈值</dt><dd>{{ link.warningBerThreshold === undefined ? '暂无数据' : formatBer(link.warningBerThreshold) }}</dd></div>
          <div><dt>紧急误码率阈值</dt><dd>{{ link.emergencyBerThreshold === undefined ? '暂无数据' : formatBer(link.emergencyBerThreshold) }}</dd></div>
          <div><dt>抖动抑制</dt><dd>{{ link.jitterSuppressed === undefined ? '暂无数据' : link.jitterSuppressed ? '已抑制' : '未抑制' }}</dd></div>
          <div><dt>海面多径</dt><dd>{{ optionalMetric(link.loss?.seaMultipathLossDb, 2, ' dB') }}</dd></div>
          <div><dt>大气衰减</dt><dd>{{ optionalMetric(link.loss?.atmosphericLossDb, 2, ' dB') }}</dd></div>
          <div><dt>云雨损耗</dt><dd>{{ optionalMetric(link.loss?.cloudRainLossDb, 2, ' dB') }}</dd></div>
          <div><dt>稳定帧数</dt><dd>{{ link.consecutiveFrames ?? '暂无数据' }}</dd></div>
          <template v-if="link.detailed">
            <div><dt>误码率阈值</dt><dd>{{ formatBer(link.detailed.berThreshold) }}</dd></div>
            <div><dt>路径损耗</dt><dd>{{ link.detailed.pathLoss }} dB</dd></div>
            <div><dt>调制方式</dt><dd>{{ link.detailed.modulation }}</dd></div>
          </template>
          <template v-else><div v-for="label in ['路径损耗', '调制方式']" :key="label"><dt>{{ label }}</dt><dd>暂无数据</dd></div></template>
          <div class="link-quality-dialog__wide"><dt>判定依据</dt><dd>{{ reasonLabel(link.reason) }}</dd></div>
        </dl>
        <ul v-if="link.detailed?.issues?.length" class="link-quality-dialog__issues" aria-label="链路参数错误" data-testid="link-parameter-issues">
          <li v-for="(issue, index) in link.detailed.issues" :key="index">{{ issue.code }} · {{ issue.fieldPath }}：{{ issue.message }}</li>
        </ul>
      </div>

      <LinkFrameParameters v-if="selectedLinkId && !engineSegments.length" v-bind="otherFrameParameters" :configured="otherConfiguredParameters" :platform-label="platformLabel" />
      <details v-if="selectedLinkId && !engineSegments.length" class="link-frame-check link-detail-accordion" data-testid="link-frame-check">
        <summary>同帧核对</summary>
        <div class="link-detail-accordion__body">
          <p class="link-frame-check__notice">暂无可核对的引擎帧，无法对照收发节点状态和计算输入。</p>
        </div>
      </details>
    </div>
  </el-dialog>
</template>

<style scoped>
.link-quality-dialog__scroll {
  display: grid;
  gap: 0.8rem;
  max-height: min(74vh, 46rem);
  overflow-y: auto;
  padding-right: 0.25rem;
}

.link-quality-dialog__header {
  display: grid;
  gap: 0.28rem;
}

.link-quality-dialog__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.link-quality-dialog__title-row > span:first-child {
  color: var(--console-text);
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: 0.01em;
}

.link-direction-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.22rem;
  padding: 0.12rem 0.55rem;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 0.74rem;
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: 0.02em;
}

.link-direction-badge i {
  font-style: normal;
  font-size: 0.78rem;
  line-height: 1;
}

.link-direction-badge--forward {
  border-color: rgba(66, 216, 255, 0.55);
  background: rgba(18, 92, 128, 0.45);
  color: #7eeeff;
}

.link-direction-badge--reverse {
  border-color: rgba(245, 185, 66, 0.6);
  background: rgba(112, 72, 14, 0.45);
  color: #ffd88a;
}

.link-quality-dialog__header strong {
  color: var(--console-cyan);
  font-size: var(--console-font-size-min);
  font-weight: 500;
  overflow-wrap: anywhere;
}

.link-quality-dialog__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.48rem 0.75rem;
  border: 1px solid var(--console-border);
  border-radius: 7px;
  background: rgba(11, 29, 45, 0.58);
}

.link-quality-dialog__toolbar-label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--console-text-muted);
  font-size: var(--console-font-size-min);
  font-weight: 600;
}

.link-quality-dialog__toolbar-current {
  font-style: normal;
  font-weight: 700;
}

.link-quality-dialog__toolbar-current--forward {
  color: #7eeeff;
}

.link-quality-dialog__toolbar-current--reverse {
  color: #ffd88a;
}

.link-quality-dialog__old-path {
  display: grid;
  gap: 0.35rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid rgba(245, 185, 66, 0.42);
  border-left: 3px solid var(--console-amber);
  border-radius: 7px;
  background: rgba(66, 44, 12, 0.28);
}

.link-quality-dialog__old-path-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.45rem;
}

.link-quality-dialog__old-path strong {
  color: #ffd88a;
  font-size: 0.85rem;
}

.link-quality-dialog__old-path p {
  margin: 0;
  color: var(--console-text);
  font-size: 0.78rem;
  line-height: 1.5;
}

.link-status-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.5rem;
  border-radius: 999px;
  border: 1px solid var(--console-border);
  background: rgba(15, 38, 58, 0.85);
  color: var(--console-text);
  font-size: 0.72rem;
  font-weight: 600;
}

.link-status-pill--up {
  border-color: rgba(45, 212, 191, 0.45);
  color: var(--console-teal);
}

.link-status-pill--degraded {
  border-color: rgba(245, 185, 66, 0.45);
  color: var(--console-amber);
}

.link-status-pill--down {
  border-color: rgba(255, 92, 118, 0.5);
  color: var(--console-danger);
}

.link-quality-dialog__runtime {
  display: grid;
  gap: 0.75rem;
  overflow-wrap: anywhere;
}

.engine-meta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.35rem 0.75rem;
  margin: 0;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--console-border);
  border-radius: 7px;
  background: rgba(10, 26, 42, 0.65);
  font-size: 0.76rem;
  line-height: 1.5;
}

.engine-meta-bar__main {
  color: var(--console-text);
}

.engine-meta-bar__note {
  color: var(--console-text-muted);
  font-size: 0.72rem;
}

.engine-segment {
  display: grid;
  gap: 0.65rem;
  padding: 0.85rem 0.95rem;
  border: 1px solid var(--console-border);
  border-radius: 8px;
  background: rgba(9, 24, 39, 0.62);
}

.engine-segment > strong {
  display: block;
  padding-bottom: 0.55rem;
  border-bottom: 1px solid rgba(66, 216, 255, 0.16);
  color: var(--console-text);
  font-size: 0.86rem;
  font-weight: 600;
  line-height: 1.45;
}

.link-quality-dialog__route {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.6rem;
  padding: 0.65rem 0.85rem;
  border: 1px solid var(--console-border);
  border-radius: 7px;
  color: var(--console-text);
  background: var(--console-bg-elevated);
  font-size: 0.84rem;
  font-weight: 600;
  text-align: center;
}

.link-quality-dialog__route--relayed {
  grid-template-columns: 1fr auto 1fr auto 1fr;
}

.link-quality-dialog__route i {
  color: var(--console-cyan);
  font-style: normal;
  font-weight: 700;
}

:deep(.link-quality-dialog__grid) {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.5rem;
  margin: 0;
}

.link-quality-dialog__body > .link-quality-dialog__grid {
  margin-top: 0.7rem;
}

:deep(.link-quality-dialog__grid > div) {
  min-width: 0;
  padding: 0.52rem 0.65rem;
  border: 1px solid rgba(58, 96, 132, 0.35);
  border-radius: 6px;
  background: rgba(11, 29, 45, 0.78);
}

:deep(.link-quality-dialog__grid dt) {
  color: var(--console-text-muted);
  font-size: 0.72rem;
  line-height: 1.35;
}

:deep(.link-quality-dialog__grid dd) {
  margin: 0.22rem 0 0;
  color: var(--console-text);
  font-family: Consolas, "Microsoft YaHei", monospace;
  font-size: 0.83rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.metric-cell--up {
  border-color: rgba(45, 212, 191, 0.35) !important;
  background: rgba(13, 49, 54, 0.45) !important;
}

.metric-cell--degraded,
.metric-cell--warn {
  border-color: rgba(245, 185, 66, 0.45) !important;
  background: rgba(66, 44, 12, 0.32) !important;
}

.metric-cell--down {
  border-color: rgba(255, 92, 118, 0.5) !important;
  background: rgba(84, 20, 34, 0.38) !important;
}

.link-quality-dialog__wide {
  grid-column: 1 / -1;
}

.link-quality-dialog__issues {
  margin: 0.65rem 0 0;
  padding: 0.55rem 0.75rem 0.55rem 1.4rem;
  border: 1px solid rgba(255, 92, 118, 0.4);
  border-radius: 6px;
  background: rgba(84, 20, 34, 0.28);
  color: #ffadb9;
  font-size: 0.76rem;
  line-height: 1.5;
}

.status--up {
  color: var(--console-teal) !important;
}

.status--degraded {
  color: var(--console-amber) !important;
}

.status--down {
  color: var(--console-danger) !important;
}

.status--unknown {
  color: var(--console-text-muted) !important;
}

.link-detail-accordion {
  border: 1px solid var(--console-border);
  border-radius: 7px;
  background: rgba(8, 22, 36, 0.55);
  overflow: hidden;
}

.link-detail-accordion summary {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.75rem;
  color: var(--console-text);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
  user-select: none;
  background: rgba(14, 35, 55, 0.6);
  transition: background-color 0.15s ease;
}

.link-detail-accordion summary::-webkit-details-marker {
  display: none;
}

.link-detail-accordion summary::before {
  content: '▸';
  color: var(--console-cyan);
  font-size: 0.72rem;
  transition: transform 0.16s ease;
}

.link-detail-accordion[open] summary {
  border-bottom: 1px solid var(--console-border);
}

.link-detail-accordion[open] summary::before {
  transform: rotate(90deg);
}

.link-detail-accordion summary:hover {
  background: rgba(20, 48, 74, 0.75);
}

.link-detail-accordion__body {
  padding: 0.65rem 0.75rem;
}

.link-frame-check {
  margin-top: 0;
}

.link-frame-check__columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.65rem;
}

.link-frame-check__columns section {
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--console-border);
  border-radius: 6px;
  background: rgba(11, 29, 45, 0.55);
  overflow-wrap: anywhere;
}

.link-frame-check__columns h4 {
  margin: 0 0 0.55rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid rgba(66, 216, 255, 0.14);
  color: var(--console-cyan);
  font-size: 0.78rem;
  font-weight: 600;
}

.link-frame-check__endpoint + .link-frame-check__endpoint {
  border-top: 1px dashed var(--console-border);
  margin-top: 0.55rem;
  padding-top: 0.55rem;
}

.link-frame-check__endpoint strong {
  display: block;
  color: var(--console-text);
  font-size: 0.78rem;
}

.link-frame-check__fields {
  display: grid;
  gap: 0.25rem;
  margin: 0.4rem 0 0;
  font-size: 0.75rem;
}

.link-frame-check__fields div {
  display: grid;
  grid-template-columns: minmax(0, 7.2rem) minmax(0, 1fr);
  gap: 0.4rem;
  align-items: baseline;
}

.link-frame-check__fields dt {
  color: var(--console-text-muted);
}

.link-frame-check__fields dd {
  margin: 0;
  color: var(--console-text);
  font-family: Consolas, "Microsoft YaHei", monospace;
  font-variant-numeric: tabular-nums;
}

.link-frame-check__notice {
  margin: 0.35rem 0 0;
  color: var(--console-amber);
  font-size: 0.75rem;
}

.link-jamming-evidence {
  padding: 0.62rem 0.75rem;
  border: 1px solid rgba(245, 185, 66, 0.45);
  border-left: 3px solid #f5b942;
  border-radius: 6px;
  background: rgba(66, 44, 12, 0.35);
}

.link-jamming-evidence--jammed {
  border-color: rgba(255, 92, 118, 0.55);
  border-left-color: #ff4d6d;
  background: rgba(96, 18, 34, 0.42);
}

.link-jamming-evidence__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
}

.link-jamming-evidence__tag {
  color: #ffd88a;
  font-size: 0.78rem;
  font-weight: 600;
}

.link-jamming-evidence--jammed .link-jamming-evidence__tag {
  color: #ff9eb0;
}

.link-jamming-evidence__freq {
  color: var(--console-text-muted);
  font-family: Consolas, "Microsoft YaHei", monospace;
  font-size: 0.72rem;
}

.link-jamming-evidence__summary {
  margin: 0.35rem 0 0;
  color: var(--console-text);
  font-size: 0.78rem;
  line-height: 1.5;
}

.link-jamming-evidence__jammers {
  display: grid;
  gap: 0.35rem;
  margin: 0.45rem 0 0;
  padding: 0.45rem 0 0;
  border-top: 1px dashed rgba(255, 120, 140, 0.3);
  list-style: none;
}

.link-jamming-evidence__jammers li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.74rem;
}

.link-jamming-evidence__jammers strong {
  color: #fff;
}

.link-jamming-evidence__badge {
  padding: 0 5px;
  border-radius: 4px;
  background: rgba(255, 77, 109, 0.22);
  color: #ffadb9;
  font-size: 0.7rem;
}

.link-jamming-evidence__badge--freq {
  background: rgba(75, 217, 242, 0.18);
  color: #7eeeff;
}

.link-jamming-evidence__specs {
  color: #d6e4ee;
  font-family: Consolas, "Microsoft YaHei", monospace;
  font-size: 0.72rem;
}

@media (max-width: 600px) {
  :deep(.link-quality-dialog__grid) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .link-frame-check__columns {
    grid-template-columns: 1fr;
  }

  .link-quality-dialog__route--relayed {
    grid-template-columns: 1fr;
  }
}
</style>
