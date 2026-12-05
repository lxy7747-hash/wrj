<script setup lang="ts">
import { apiFetch } from '../../features/shared/api-fetch'
import { canVisitMenu } from '../../features/admin/access-control'

import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { ElMessage } from 'element-plus'
import { MAP_CONFIG, buildNodeSublabelMap, nodeCategory } from '../../config/map.config'
import { APP_CONFIG } from '../../config/app.config'
import type { DetectionEvent, Link, SwitchEvent, UiLinkStatus, UiSimulationStatus } from '../../contracts/domain-models'
import LinkQualityDialog from '../../components/situation/LinkQualityDialog.vue'
import { isRunPortSettings, type RunPortSettings } from '../../features/situation/run-port-settings'
import LinkStateBadge from '../../components/situation/LinkStateBadge.vue'
import MetricPanel from '../../components/situation/MetricPanel.vue'
import QualityMetricPanel from '../../components/situation/QualityMetricPanel.vue'
import RuntimeLinkDecisionPanel from '../../components/situation/RuntimeLinkDecisionPanel.vue'
import EngineFramePanel from '../../components/situation/EngineFramePanel.vue'
import OfflineSituationMap from '../../components/situation/OfflineSituationMap.vue'
import SimulationToolbar from '../../components/situation/SimulationToolbar.vue'
import WsConnectionIndicator from '../../components/situation/WsConnectionIndicator.vue'
import MissionConsoleLog from '../../components/situation/MissionConsoleLog.vue'
import type { SituationMapFocusTarget } from '../../components/situation/situation-map-controller'
import {
  LINK_TYPE_LABELS,
  JAMMER_TYPE_LABELS,
  PLATFORM_TYPE_LABELS,
  formatBer,
  formatLinkTypeLabel,
  formatSimulationTime,
  getJammerTypeLabel,
  getPlatformName,
  qualityNodeOptionLabel,
  selectSituationLinksWithPlatforms,
  selectSituationMetrics,
  type SituationLinkView,
} from '../../features/situation/situation-model'
import { useSimulationStore } from '../../stores/simulation'
import { useScenarioStore } from '../../stores/scenario'
import { formatJammerPowerValue } from '../../features/scenarios/jammer-settings'
import { jammerPowerUnit, setJammerPowerUnit } from '../../features/scenarios/jammer-power-unit'
import { useTelemetryStore } from '../../stores/telemetry'
import { useRuntimeQualityStore, type RuntimeQualityScope } from '../../stores/runtime-quality'
import { runtimeDecisionReason, selectRuntimeQualityViews } from '../../features/situation/runtime-quality-view'
import { resolveMockOrigin, useAuthStore } from '../../stores/auth'
import { isInitialNodeSnapshot, platformMapSide, type InitialNodeSnapshot } from '../../features/situation/initial-nodes'
import { selectFileCommunicationLinks, FILE_COMMUNICATION_LABELS } from '../../features/situation/file-communication-links'
import { fileLinkDeviceStatus, selectFileDeviceStates } from '../../features/situation/file-device-events'
import { selectReplayNodes } from '../../features/replays/local-replay'
import { useReplayStore } from '../../stores/replay'
import { isConfiguredLinkEnabled, readLinkEnabled, readLinkSettings } from '../../features/scenarios/link-settings'
import { createMissionPositionTimeline, isMissionPositionSnapshot, type MissionPositionSnapshot } from '../../features/situation/mission-positions'
import type { PositionUpdate } from '../../features/situation/position-updates'
import { createLiveMessageTracker, type LiveMessageState } from '../../features/situation/live-message-flows'
import { isMissionMessageSnapshot } from '../../features/situation/mission-messages'
import { unwrapSuccessData } from '../../stores/api-envelope'
import { isQualityDataset } from '../../features/data-exchange/quality-records'
import { saveDownload } from '../../features/shared/download'
import { engineSwitchKey, resolveMapSwitchStates, resolveRetainedOutageDetails, resolveRetainedOutageHopStatuses, resolveRetainedOutageStatuses, type EngineSwitchEntry } from '../../features/situation/engine-route-highlights'
import { appendUncoveredActiveRouteMapLinks, appendUncoveredEngineMapLinks, appendUncoveredLiveMessageMapLinks, resolveEngineFrameConfiguredLinks, selectMapFocusLinks, selectVisibleMapLinks, type EngineConfiguredLinkStatus, type SituationMapLink } from '../../features/situation/engine-link-statuses'
import { createEngineLinkHoverLookup } from '../../features/situation/engine-link-hover'
import { fileReceptionLinks, fileReceptionScenarioId, playbackFileSource } from '../../features/situation/file-reception'
import { canSendEngineControl } from '../../features/situation/engine-control'
import { FramePlaybackClock, FRAME_PLAYBACK_RENDER_MS, FRAME_PLAYBACK_TIMEOUT_MS } from '../../features/situation/frame-playback-clock'

type SummaryTab = 'nodes' | 'links' | 'interference' | 'decisions'

const BUSINESS_NODE_CAPACITY = 50
const BUSINESS_NODE_TYPES = new Set([
  'REAR_COMMAND_NODE', 'FORWARD_RELAY_NODE', 'GROUND_CLUSTER_COMMAND_NODE', 'AIRBORNE_MISSION_CLUSTER',
])
const summaryTabs: ReadonlyArray<{ key: SummaryTab; label: string }> = [
  { key: 'nodes', label: '节点' },
  { key: 'links', label: '链路' },
  { key: 'interference', label: '干扰' },
  { key: 'decisions', label: '选路判定' },
]

const activeTab = ref<SummaryTab>('nodes')
const auth = useAuthStore()
const simulationStore = useSimulationStore()
const referenceScenarios = useScenarioStore()
const referenceScenarioId = ref('')
const filePlayback = useReplayStore()
const fileLoading = ref(false)
const ownsFilePlayback = ref(false)
const selectedScene = computed(() => sourceState.value === 'SCENE' ? simulationStore.selectedScene : null)
const savedNodeGroups = computed(() => [
  { title: '信息节点', platforms: selectedScene.value?.config.platforms.filter(platform => BUSINESS_NODE_TYPES.has(platform.type)) ?? [] },
  { title: '支撑实体', platforms: selectedScene.value?.config.platforms.filter(platform => !BUSINESS_NODE_TYPES.has(platform.type)) ?? [] },
])
const otherSceneRun = computed(() => selectedScene.value && simulationStore.run?.scenarioId !== selectedScene.value.config.scenario.id)
const telemetryStore = useTelemetryStore()
const runtimeQualityStore = useRuntimeQualityStore()
const {
  run: simulationRun,
  uiStatus: simulationStatus,
  currentTime: simulationTime,
  capabilityState: simulationCapabilityState,
  resultMessage: simulationFeedback,
  pending: simulationPending,
} = storeToRefs(simulationStore)
const {
  frame: mockFrame,
  events,
  capabilityState: telemetryCapabilityState,
  connectionState,
  resultMessage: telemetryFeedback,
} = storeToRefs(telemetryStore)
const stopPending = ref(false)
const selectedNodeId = ref('')
const selectedLinkId = ref('')
const linkDialogVisible = ref(false)
const linkDetailDirections = shallowRef<readonly Pick<Link, 'id' | 'direction'>[]>([])
const telemetryTab = ref('status')
const qualityLoadMessage = ref('')
const sceneSummaryCollapsed = ref(false)
const telemetryPanelCollapsed = ref(false)
const mapFullscreen = ref(false)
const mapFocusTarget = ref<SituationMapFocusTarget | null>(null)
let unmounted = false
const sourceState = ref<'LOADING' | 'MOCK' | 'FILE' | 'SCENE' | 'EMPTY' | 'ERROR'>('LOADING')
const remoteEngineMode = computed(() => simulationRun.value?.executionSource === 'REMOTE_WS')
const latestEngineRejection = computed(() => telemetryStore.engineDiagnostics.findLast(item =>
  item.runId === simulationRun.value?.runId && item.state === 'REJECTED'))
const combinedPlayback = computed(() => sourceState.value === 'FILE' && remoteEngineMode.value)
const combinedActive = computed(() => combinedPlayback.value && Boolean(simulationRun.value?.fileSource && simulationRun.value.configLocked && simulationRun.value.startedAt))
const combinedPaused = ref(false)
const sharedRemoteTime = ref<number | null>(null)
const displayClock = new FramePlaybackClock()
const displayMoving = ref(false)
const displayTimedOut = ref(false)
const displayAttached = ref(false)
let displayAnimation: number | undefined
let lastDisplayTick = 0
let acceptFramesAfter = 0
let frameBeforeDisconnect: typeof runtimeQualityStore.engineFrame = null
const PAUSED_FILE_PLAYBACK_KEY = 'wrj.situation.paused-file-playback'
function pausedPlaybackScope(): string | null {
  const userId = useAuthStore().principal?.userId, run = simulationRun.value
  return userId && run?.startedAt && run.configLocked && run.fileSource
    ? JSON.stringify([userId, run.runId, run.startedAt, run.scenarioId, run.fileSource.eventSha256, run.fileSource.positionSha256]) : null
}
function clearPausedPlayback(): void {
  try { sessionStorage.removeItem(PAUSED_FILE_PLAYBACK_KEY) } catch { /* 存储不可用不影响当前页面控制。 */ }
}
function savePausedPlayback(): void {
  const scope = pausedPlaybackScope()
  if (!scope) return
  try { sessionStorage.setItem(PAUSED_FILE_PLAYBACK_KEY, JSON.stringify({ scope, time: fileTime.value, attached: displayClock.attached })) }
  catch { /* 存储不可用时仍保持当前页面暂停。 */ }
}
function readPausedPlayback(): { time: number; attached: boolean } | null {
  try {
    const scope = pausedPlaybackScope(), saved = JSON.parse(sessionStorage.getItem(PAUSED_FILE_PLAYBACK_KEY) ?? 'null')
    if (scope && saved?.scope === scope && typeof saved.time === 'number' && Number.isFinite(saved.time)
      && saved.time >= 0 && typeof saved.attached === 'boolean') return { time: saved.time, attached: saved.attached }
  } catch { /* 损坏或不属于本次运行的状态不用于恢复。 */ }
  clearPausedPlayback()
  return null
}
const displayConnected = computed(() => {
  const diagnostic = telemetryStore.engineDiagnostics.slice().reverse().find(item => item.runId === simulationRun.value?.runId
    && ['CONNECTED', 'CONNECTING', 'DISCONNECTED'].includes(item.state))
  return connectionState.value === 'SUBSCRIBED'
    && (diagnostic ? diagnostic.state === 'CONNECTED' : simulationRun.value?.engineControl?.connected === true)
})
const realMissionMode = computed(() => sourceState.value !== 'FILE' && useAuthStore().runtimeMode === 'LOCAL' && !remoteEngineMode.value)
const showInitialSceneMap = computed(() => {
  const run = simulationRun.value
  return realMissionMode.value && run?.uiStatus === 'STOPPED' && !run.configLocked
    && run.scenarioId === selectedScene.value?.config.scenario.id
})
const runtimeUnknown = computed(() => sourceState.value !== 'FILE' && useAuthStore().runtimeMode === 'UNKNOWN')
let sourceEpoch = 0
let sourceRequest: AbortController | null = null
const initialSnapshot = ref<InitialNodeSnapshot | null>(null)
const missionPositions = ref<MissionPositionSnapshot | null>(null)
const missionPositionTimeline = createMissionPositionTimeline()
watch(missionPositions, snapshot => missionPositionTimeline.accept(snapshot?.positions ?? null), { flush: 'sync' })
const pausedMission = shallowRef<{ nodes: PositionUpdate[]; time: number } | null>(null)
const displayedMissionPositions = computed(() => {
  if (pausedMission.value) return pausedMission.value.nodes
  const nodes = missionPositions.value?.positions?.nodes ?? []
  const frame = runtimeQualityStore.engineFrame
  return frame && frame.runId === simulationRun.value?.runId ? missionPositionTimeline.at(frame.simulationTime) : nodes
})
const missionPositionMessage = ref('')
const missionPositionSource = computed(() => {
  const run = simulationRun.value
  const scene = selectedScene.value
  const auth = useAuthStore()
  return !remoteEngineMode.value && auth.runtimeMode === 'LOCAL' && auth.principal && scene && run?.startedAt
    && run.scenarioId === scene.config.scenario.id
    ? `${auth.principal.userId}:${run.runId}:${scene.config.scenario.id}:${scene.revision}:${run.startedAt}` : null
})
const runPortSettings = shallowRef<RunPortSettings>()
watch([missionPositionSource, linkDialogVisible], async ([scope, open], [previousScope], onCleanup) => {
  if (scope !== previousScope) runPortSettings.value = undefined
  const runId = simulationRun.value?.runId
  if (!scope || !open || !runId || runPortSettings.value?.runId === runId) return
  const request = new AbortController()
  onCleanup(() => request.abort())
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/simulations/${encodeURIComponent(runId)}/port-parameters`, {
      headers: { 'X-Demo-Role': auth.role }, signal: request.signal, cache: 'no-store',
    })
    if (!response.ok) return
    const data = unwrapSuccessData(await response.json())
    if (!request.signal.aborted && isRunPortSettings(data, runId)) runPortSettings.value = data
  } catch { /* 端口配置不可读时，详情仍可展示引擎回传值。 */ }
}, { flush: 'sync' })
const liveMessageTracker = createLiveMessageTracker()
const liveMessageState = ref<LiveMessageState | null>(null)
const preExistingRunKey = ref('')
const missionMessageSource = computed(() => (
  sourceState.value === 'SCENE' ? missionPositionSource.value : null
))
const runtimeQualityScope = computed<RuntimeQualityScope | null>(() => {
  const run = simulationRun.value
  const scene = selectedScene.value
  if (useAuthStore().runtimeMode === 'LOCAL' && useAuthStore().principal && run?.startedAt && run.configLocked && run.fileSource
    && filePlayback.localSnapshot && run.scenarioId === fileReceptionScenarioId(playbackFileSource(filePlayback.localSnapshot))) {
    return { taskId: run.taskId, runId: run.runId, scenarioId: run.scenarioId, revision: 1, startedAt: run.startedAt }
  }
  return useAuthStore().runtimeMode === 'LOCAL' && useAuthStore().principal && run?.startedAt
    && scene && run.scenarioId === scene.config.scenario.id
    ? { taskId: run.taskId, runId: run.runId, scenarioId: run.scenarioId, revision: scene.revision, startedAt: run.startedAt }
    : null
})
let qualityLoadRevision = 0
const qualityScopeLinks = computed(() => combinedPlayback.value && initialSnapshot.value
  ? fileReceptionLinks(initialSnapshot.value) : selectedScene.value?.config.links ?? [])
/** 当前质量上下文的语义身份：认证/会话 + 作用域五字段 + 顺序无关的链路集合；对象/数组实例刷新不算变化。 */
const runtimeQualityIdentity = computed(() => {
  const scope = runtimeQualityScope.value
  const auth = useAuthStore()
  const ids = qualityScopeLinks.value.map(link => link.id)
  const scopeKey = scope ? [scope.taskId, scope.runId, scope.scenarioId, scope.revision, scope.startedAt].join('\u0000') : ''
  // 顺序无关但保留重复/非法身份：不去重，避免重复 ID 或空/非字符串被隐藏为“未变化”。
  const linkKey = ids.map(id => `${typeof id}:${String(id)}`).sort().join('\u0000')
  return [auth.principal?.userId ?? '', auth.requestEpoch, auth.runtimeMode, scopeKey, linkKey].join('\u0001')
})
watch(runtimeQualityIdentity, () => {
  const scope = runtimeQualityScope.value
  const ids = qualityScopeLinks.value.map(link => link.id)
  const epoch = runtimeQualityStore.activate(scope, ids)
  if (scope) void loadRuntimeQuality(scope, epoch)
}, { immediate: true, flush: 'sync' })
// 本地位置和链路独立到达，展示只推进到两者都已收到的仿真时刻；结束时收齐全部尾帧。
watch(() => [runtimeQualityStore.epoch, missionPositionSource.value, simulationRun.value?.configLocked, missionPositions.value, pausedMission.value] as const, () => {
  if (pausedMission.value) return
  runtimeQualityStore.setPresentationTimes(missionPositionSource.value && simulationRun.value?.configLocked && missionPositions.value?.positions?.nodes.length
    ? missionPositionTimeline.times() : null)
}, { immediate: true, flush: 'sync' })
// 订阅跟随本次运行身份，结束后继续收完尾帧；离开页面或切换运行仍断开。
watch(() => ['FILE', 'SCENE'].includes(sourceState.value) && (missionPositionSource.value || remoteEngineMode.value && simulationRun.value?.configLocked) && simulationRun.value?.startedAt
  ? `${useAuthStore().principal?.userId}:${simulationRun.value.runId}:${simulationRun.value.startedAt}` : null,
key => {
  telemetryStore.disconnectAndReset()
  if (key) telemetryStore.connect(remoteEngineMode.value ? undefined : simulationRun.value?.runId)
}, { flush: 'post', immediate: true })
// 统一展示时钟连续推进；质量和告警保留真实帧时间，不随展示插值改变。
const fileTime = computed(() => combinedPlayback.value && sharedRemoteTime.value !== null ? sharedRemoteTime.value
  : ownsFilePlayback.value && filePlayback.localSnapshot ? filePlayback.replay?.currentTimeS ?? 0 : 0)
const fileNodes = computed(() => ownsFilePlayback.value && filePlayback.localSnapshot
  ? selectReplayNodes(filePlayback.localSnapshot, fileTime.value, combinedPlayback.value) : initialSnapshot.value?.nodes.filter(node => node.time <= 0) ?? [])
const fileLinks = computed(() => combinedPlayback.value && initialSnapshot.value ? fileReceptionLinks(initialSnapshot.value, fileTime.value)
  : selectFileCommunicationLinks(initialSnapshot.value?.connections ?? [], fileTime.value))
const fileMessageLinks = computed(() => initialSnapshot.value?.messageLinks ?? [])
const fileStatus = computed<UiSimulationStatus>(() => combinedActive.value ? combinedPaused.value ? 'PAUSED' : 'RUNNING'
  : combinedPlayback.value || !ownsFilePlayback.value || !filePlayback.localSnapshot ? 'STOPPED'
  : filePlayback.state === 'PLAYING' ? 'RUNNING' : filePlayback.state === 'COMPLETED' ? 'COMPLETED' : 'PAUSED')
const disconnectedEngineFrame = shallowRef(runtimeQualityStore.engineFrame)
watch([displayConnected, () => runtimeQualityStore.engineFrame], ([connected, frame]) => {
  if (!connected) disconnectedEngineFrame.value = frame
}, { immediate: true, flush: 'sync' })
const activeEngineFrameRun = computed(() => {
  const run = simulationRun.value
  return run?.configLocked && runtimeQualityStore.engineFrame?.runId === run.runId ? run : null
})
const engineSourceLabel = computed(() => {
  const run = activeEngineFrameRun.value, frame = runtimeQualityStore.engineFrame
  if (!run) return '历史引擎数据（运行已结束）'
  if (!displayConnected.value) return '最后收到的引擎数据（连接中断）'
  if (runtimeQualityStore.presentationPaused || combinedPaused.value || simulationStatus.value === 'PAUSED'
    || (!realMissionMode.value && run.engineControl?.action === 'pause')) return '暂停展示的引擎数据'
  if (frame === disconnectedEngineFrame.value || displayTimedOut.value) return '最后收到的引擎数据（等待新帧）'
  return '引擎实时数据'
})
const fileSliderTime = ref(0)
const fileSliderDragging = ref(false)
const fileSeekRevision = ref(0)
watch(combinedActive, (active, previous) => {
  if (previous && !active) {
    freezeDisplayClock()
    runtimeQualityStore.setPresentationPaused(true)
    if (!simulationRun.value?.configLocked) clearPausedPlayback()
  }
})
function freezeDisplayClock(): void {
  if (displayAnimation !== undefined) cancelAnimationFrame(displayAnimation)
  displayAnimation = undefined
  displayClock.freeze()
  displayMoving.value = false
  if (ownsFilePlayback.value) filePlayback.followLocalTime(fileTime.value, false)
}
function resetDisplayClock(): void {
  freezeDisplayClock()
  displayClock.reset()
  sharedRemoteTime.value = null
  displayTimedOut.value = false
  displayAttached.value = false
  acceptFramesAfter = performance.now()
  frameBeforeDisconnect = null
}
function presentDisplayClock(): void {
  if (sharedRemoteTime.value !== null && displayClock.time < sharedRemoteTime.value) fileSeekRevision.value += 1
  sharedRemoteTime.value = displayClock.time
  displayMoving.value = displayClock.running
  displayTimedOut.value = displayClock.timedOut
  displayAttached.value = displayClock.attached
  filePlayback.followLocalTime(displayClock.time, displayClock.running)
}
function animateDisplayClock(now: number): void {
  displayAnimation = undefined
  if (!combinedActive.value || combinedPaused.value || (displayClock.attached && !displayConnected.value)) { freezeDisplayClock(); return }
  if (now - lastDisplayTick >= FRAME_PLAYBACK_RENDER_MS) {
    lastDisplayTick = now
    displayClock.advance(now)
    presentDisplayClock()
  }
  if (displayClock.running) displayAnimation = requestAnimationFrame(animateDisplayClock)
}
function scheduleDisplayClock(now: number): void {
  if (displayAnimation !== undefined) cancelAnimationFrame(displayAnimation)
  displayAnimation = displayClock.running ? requestAnimationFrame(animateDisplayClock) : undefined
  lastDisplayTick = now
}
function startDisplayClock(): void {
  if (!combinedActive.value || combinedPaused.value) return
  const now = performance.now()
  displayClock.startLocal(now)
  if (displayConnected.value) displayClock.attach(now)
  presentDisplayClock()
  scheduleDisplayClock(now)
  calibrateDisplayClock()
}
function calibrateDisplayClock(): void {
  const frame = runtimeQualityStore.engineFrame
  const receivedAt = runtimeQualityStore.engineFrameReceivedAt
  if (!combinedActive.value || combinedPaused.value || !displayConnected.value || !frame
    || frame === frameBeforeDisconnect
    || frame.runId !== simulationRun.value?.runId || receivedAt === null || receivedAt < acceptFramesAfter) return
  const now = performance.now()
  displayClock.calibrate(frame.simulationTime, frame.engineEpoch, receivedAt, now)
  presentDisplayClock()
  scheduleDisplayClock(now)
}
watch(() => runtimeQualityStore.engineFrame, calibrateDisplayClock, { flush: 'sync' })
watch(displayConnected, connected => {
  if (connected) {
    if (combinedActive.value && displayClock.running) {
      displayClock.attach(performance.now())
      presentDisplayClock()
    }
    calibrateDisplayClock()
  } else if (displayClock.attached) {
    frameBeforeDisconnect = runtimeQualityStore.engineFrame
    acceptFramesAfter = performance.now()
    freezeDisplayClock()
  }
}, { flush: 'sync' })
watch(fileTime, time => { if (!fileSliderDragging.value) fileSliderTime.value = time })
function fileTimeLabel(time: number): string {
  return formatSimulationTime(time, 'minutes')
}
async function seekFileTime(time: number | number[]): Promise<void> {
  if (typeof time === 'number' && !combinedActive.value) {
    fileSeekRevision.value += 1
    await filePlayback.seek(time)
  }
  fileSliderDragging.value = false
  fileSliderTime.value = fileTime.value
}
const sourceMessage = ref('正在读取初始节点位置。')
const fileSourceMismatch = computed(() => combinedActive.value && filePlayback.localSnapshot
  && simulationRun.value?.scenarioId !== fileReceptionScenarioId(playbackFileSource(filePlayback.localSnapshot)))
const combinedFeedback = computed(() => {
  if (fileSourceMismatch.value || combinedActive.value && !initialSnapshot.value) return sourceMessage.value
  if (simulationCapabilityState.value === 'ERROR') return simulationFeedback.value
  if (!combinedActive.value) return '等待播放'
  const clock = combinedPaused.value ? '画面已暂停'
    : !displayAttached.value ? '播放中 · 等待数据'
    : !displayConnected.value ? '连接断开 · 画面冻结'
    : displayTimedOut.value ? '数据超时 · 画面冻结'
    : !displayMoving.value ? '等待新帧 · 画面冻结' : '播放中'
  const end = sharedRemoteTime.value !== null && fileTime.value >= (filePlayback.replay?.durationS ?? Infinity) ? ' · 轨迹已结束' : ''
  return `${clock}${end}`
})
// 文件和实时数据可并行，固定 Mock 帧仍只用于 Mock 模式。
const frame = computed(() => !selectedScene.value && sourceState.value === 'MOCK' ? mockFrame.value : null)
const hasMapData = computed(() => Boolean(selectedScene.value || (frame.value && situationMetrics.value) || (sourceState.value === 'FILE' && initialSnapshot.value && !fileSourceMismatch.value)))
const mapNodes = computed(() => selectedScene.value
  ? selectedScene.value.config.platforms.map(platform => ({
    platformId: platform.id, name: platform.name, type: platform.type, satelliteType: platform.satelliteType,
    side: platformMapSide(platform), ...platform.initialPosition, speed: 0,
    ...(showInitialSceneMap.value ? undefined : displayedMissionPositions.value.find(node => node.platformId === platform.id)),
  }))
  : hasMapData.value && sourceState.value === 'FILE' ? fileNodes.value : [])
const mapFocusLinks = computed(() => selectedScene.value ? selectMapFocusLinks(selectedScene.value.config) : [])
const visibleMapLinkView = computed(() => {
  const scene = selectedScene.value
  if (!scene) return null
  if (showInitialSceneMap.value) return { links: [] as SituationMapLink[], statuses: runtimeMapStatuses.value }
  const hoverFor = createEngineLinkHoverLookup(runtimeQualityStore.engineFrame, runtimeQualityStore.engineSwitches.map(item => item.route))
  const retainedHopStatuses = resolveRetainedOutageHopStatuses(runtimeQualityStore.engineFrame, runtimeQualityStore.engineSwitches)
  const visibleConfigured = selectVisibleMapLinks(scene.config, mapFocusLinks.value, runtimeMapStatuses.value, engineSegmentStatusMap.value, hoverFor, retainedHopStatuses)
  const withEngineLinks = appendUncoveredEngineMapLinks(scene.config, visibleConfigured, runtimeMapStatuses.value, runtimeQualityStore.engineFrame, hoverFor)
  const withActiveRouteLinks = appendUncoveredActiveRouteMapLinks(scene.config, withEngineLinks.links, withEngineLinks.statuses, runtimeQualityStore.engineFrame, runtimeQualityStore.engineSwitches)
  const referenceTimeS = pausedMission.value?.time ?? runtimeQualityStore.engineFrame?.simulationTime ?? missionPositionTime.value ?? simulationTime.value
  return appendUncoveredLiveMessageMapLinks(scene.config, withActiveRouteLinks.links, withActiveRouteLinks.statuses, liveMessageState.value, referenceTimeS)
})
const mapConfiguredLinks = computed(() => visibleMapLinkView.value?.links)
const mapConfiguredLinkStatuses = computed(() => visibleMapLinkView.value?.statuses ?? runtimeMapStatuses.value)
const missionPositionTime = computed(() => displayedMissionPositions.value.length
  ? Math.max(...displayedMissionPositions.value.map(node => node.time)) : null)
/**
 * 仿真运行中的进度数据；文件回放由时间轴滑块表达，不再叠加速度条。
 * 本机收到引擎帧后与链路共用源仿真时刻；无链路帧时保留原位置/运行进度。
 * @returns 运行中或暂停且已知总时长时返回进度百分比与时刻，否则为 null。
 */
const simulationRunProgress = computed(() => {
  const run = simulationRun.value
  if (!run || sourceState.value === 'FILE' || combinedPlayback.value) return null
  if (simulationStatus.value !== 'RUNNING' && simulationStatus.value !== 'PAUSED') return null
  const { totalDuration } = run.canonical
  if (!(totalDuration > 0)) return null
  const currentTime = Math.min(totalDuration, pausedMission.value?.time ?? (runtimeQualityStore.engineFrame?.runId === run.runId
    ? runtimeQualityStore.engineFrame.simulationTime : Math.max(run.canonical.currentTime, missionPositionTime.value ?? 0)))
  const percent = Math.min(100, Math.max(0, currentTime / totalDuration * 100))
  return { percent, currentTime, totalDuration }
})

function readSituationDiagnostics() {
  const runId = simulationRun.value?.runId
  const positionSnapshot = missionPositions.value
  const wsPosition = telemetryStore.missionPositionUpdate
  const engineTick = telemetryStore.engineFrameTick
  const displayedFrame = runtimeQualityStore.engineFrame
  const received = positionSnapshot && positionSnapshot.runId === runId ? positionSnapshot.positions : null
  const receivedPositionSource: 'WS' | 'REST' | null = received
    ? (received.fileName === 'mission-position-ws' ? 'WS' : 'REST') : null
  const positionTimes = (nodes: readonly PositionUpdate[] = []) => [...new Set(nodes.map(node => node.time))].sort((a, b) => a - b)
  return {
    receivedPositionTimesS: positionTimes(received?.nodes),
    receivedPositionCount: received?.recordCount ?? null,
    receivedPositionSource,
    wsPositionTimesS: positionTimes(wsPosition && wsPosition.runId === runId ? wsPosition.nodes : undefined),
    engineTickTimeS: engineTick && engineTick.runId === runId ? engineTick.simulationTime : null,
    displayedLinkTimeS: displayedFrame && displayedFrame.runId === runId ? displayedFrame.simulationTime : null,
    displayedPositionTimeS: hasMapData.value && sourceState.value === 'SCENE' && !showInitialSceneMap.value ? missionPositionTime.value : null,
    displayedProgressTimeS: simulationRunProgress.value?.currentTime ?? null,
  }
}

function freezeMissionDisplay(): void {
  if (!realMissionMode.value || !simulationRun.value?.configLocked || pausedMission.value) return
  pausedMission.value = { nodes: displayedMissionPositions.value, time: simulationRunProgress.value?.currentTime ?? simulationTime.value }
  runtimeQualityStore.setPresentationPaused(true)
}
function releaseMissionDisplay(): void {
  if (!pausedMission.value) return
  pausedMission.value = null
  runtimeQualityStore.setPresentationPaused(false)
}
watch(() => simulationRun.value?.configLocked ? missionPositionSource.value : null, releaseMissionDisplay, { flush: 'sync' })

const latestEngineJammerTopic = computed(() => telemetryStore.engineJammerUpdates.findLast(update => !combinedPlayback.value || update.simulationTime <= fileTime.value) ?? null)
const latestEngineSwitchTopic = computed(() => telemetryStore.engineSwitchUpdates.findLast(update => !combinedPlayback.value || update.simulationTime <= fileTime.value) ?? null)

/** Position reader and WS share one append source.  A late HTTP response may fill
 * an initial gap, but must never roll back a newer source generation/record count. */
function acceptsMissionPositionSource(generation: number, recordCount: number): boolean {
  const current = missionPositions.value?.positions
  if (!current) return true
  return generation > current.generation || (generation === current.generation && recordCount >= current.recordCount)
}

// 位置只绑定本次真实运行；场景、修订或账号改变时取消在途请求并清除旧坐标。
watch(missionPositionSource, (source, _, onCleanup) => {
  missionPositions.value = null
  missionPositionMessage.value = ''
  if (!source) return
  const runId = simulationRun.value!.runId
  const scenarioId = selectedScene.value!.config.scenario.id
  const revision = selectedScene.value!.revision
  let cancelled = false
  let reading = false
  let finalRead = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined
  const read = async () => {
    if (cancelled) return
    if (reading) { finalRead = true; return }
    clearTimeout(timer)
    reading = true
    request = new AbortController()
    const timeout = setTimeout(() => request?.abort(), 5_000)
    let hasMore = false
    try {
      const response = await apiFetch(`${resolveMockOrigin()}/api/v1/simulations/${encodeURIComponent(runId)}/positions`, { signal: request.signal, cache: 'no-store' })
      const data: unknown = unwrapSuccessData(await response.json())
      if (cancelled) return
      if (!response.ok || !isMissionPositionSnapshot(data) || data.runId !== runId
        || data.scenarioId !== scenarioId || data.revision !== revision) throw new Error('运行位置响应不一致。')
      const source = data.positions
      if (source === null && missionPositions.value?.positions?.fileName === 'mission-position-ws') return
      if (source !== null && !acceptsMissionPositionSource(source.generation, source.recordCount)) return
      missionPositions.value = data
      hasMore = data.positions?.hasMore ?? false
      missionPositionMessage.value = data.positions?.nodes.length
        ? `本次位置已更新至 ${missionPositionTime.value} s${data.positions.issueCount ? '，部分无效记录已跳过' : ''}`
        : simulationRun.value?.configLocked ? '等待本次仿真写入位置数据。' : '本次仿真尚无可用位置数据。'
    } catch {
      if (!cancelled) missionPositionMessage.value = `本次位置读取失败${missionPositions.value?.positions?.nodes.length ? '，保留上次位置' : ''}${simulationRun.value?.configLocked ? '，正在重试' : ''}。`
    } finally {
      clearTimeout(timeout)
      reading = false
      if (!cancelled && (simulationRun.value?.configLocked || hasMore || finalRead)) {
        const delay = hasMore || finalRead ? 50 : 1_000
        finalRead = false
        timer = setTimeout(() => { void read() }, delay)
      }
    }
  }
  const stopStatusWatch = watch(() => simulationRun.value?.configLocked, (locked, wasLocked) => {
    if (wasLocked && !locked) void read()
  }, { flush: 'sync' })
  onCleanup(() => { cancelled = true; clearTimeout(timer); request?.abort(); stopStatusWatch() })
  void read()
}, { immediate: true, flush: 'sync' })

// 增量读取当前运行的真实报文配对证据；切换运行、暂停或停止时严格保持隔离与冻结语义。
watch(missionMessageSource, (source, _, onCleanup) => {
  liveMessageTracker.clearAll()
  liveMessageState.value = null
  if (!source) return
  const run = simulationRun.value!
  const runId = run.runId
  const scenarioId = selectedScene.value!.config.scenario.id
  const revision = selectedScene.value!.revision
  const runIdentity = `${run.runId}:${run.startedAt ?? ''}`
  const attachedMidRun = runIdentity === preExistingRunKey.value || !run.configLocked
  liveMessageTracker.reset(source, { baselineFirstLoad: attachedMidRun })

  let cursor = 0
  let endpointUnavailable = false
  let cancelled = false
  let reading = false
  let finalRead = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined

  const read = async () => {
    if (cancelled || endpointUnavailable) return
    if (reading) { finalRead = true; return }
    clearTimeout(timer)
    reading = true
    request = new AbortController()
    const timeout = setTimeout(() => request?.abort(), 5_000)
    let hasMore = false
    let nextDelay = 1_000
    try {
      const response = await apiFetch(
        `${resolveMockOrigin()}/api/v1/simulations/${encodeURIComponent(runId)}/messages?cursor=${cursor}`,
        { signal: request.signal, cache: 'no-store' },
      )
      if (cancelled) return
      if (response.status === 404 || response.status === 409) {
        endpointUnavailable = true
        return
      }
      const data: unknown = unwrapSuccessData(await response.json())
      if (cancelled) return
      if (!response.ok || !isMissionMessageSnapshot(data) || data.runId !== runId
        || data.scenarioId !== scenarioId || data.revision !== revision) return
      cursor = data.cursor
      hasMore = data.hasMore
      const activeRun = simulationRun.value
      const allowNewPulses = activeRun?.runId === runId && activeRun.configLocked && activeRun.uiStatus === 'RUNNING' && !stopPending.value && !pausedMission.value
      liveMessageState.value = liveMessageTracker.ingest(data, { allowNewPulses })
    } catch {
      nextDelay = 1_500
    } finally {
      clearTimeout(timeout)
      reading = false
      const activeRun = simulationRun.value
      const running = activeRun?.runId === runId && activeRun.configLocked && activeRun.uiStatus === 'RUNNING' && !stopPending.value && !pausedMission.value
      if (!cancelled && !endpointUnavailable && (running || hasMore || finalRead)) {
        const delay = hasMore || finalRead ? 50 : nextDelay
        finalRead = false
        timer = setTimeout(() => { void read() }, delay)
      }
    }
  }

  const stopStateWatch = watch(
    () => [simulationRun.value?.configLocked, simulationRun.value?.uiStatus] as const,
    ([locked, status], [wasLocked, prevStatus]) => {
      if ((wasLocked && !locked) || (prevStatus === 'PAUSED' && status === 'RUNNING')) {
        void read()
      }
    },
    { flush: 'sync' },
  )
  onCleanup(() => {
    cancelled = true
    clearTimeout(timer)
    request?.abort()
    stopStateWatch()
  })
  void read()
}, { immediate: true, flush: 'sync' })

/** 真实位置独立接收，展示时按链路帧时间选择，不改写位置源记录。 */
watch(() => telemetryStore.missionPositionUpdate, update => {
  const run = simulationRun.value
  const scene = selectedScene.value
  if (!update || !run || !scene || update.runId !== run.runId || update.scenarioId !== scene.config.scenario.id || update.revision !== scene.revision) return
  if (!acceptsMissionPositionSource(update.sourceGeneration, update.sourceRecordCount)) return
  missionPositions.value = {
    runId: update.runId,
    scenarioId: update.scenarioId,
    revision: update.revision,
    positions: {
      fileName: 'mission-position-ws', generation: update.sourceGeneration,
      nodes: update.nodes.map(node => ({ ...node })),
      recordCount: update.sourceRecordCount, issueCount: 0, issues: [], waitingForLine: update.waitingForLine, hasMore: false,
    },
  }
  missionPositionMessage.value = update.nodes.length
    ? `本次位置已更新，共 ${update.sourceRecordCount} 条记录。`
    : '本次位置源暂无可用节点记录。'
}, { flush: 'sync' })

/** 按本机配置加载初始位置；本地模式未配置时显示空态，仅 Mock 服务加载固定帧，读取失败不回退假数据。 */
async function initializeSituation(): Promise<void> {
  const epoch = ++sourceEpoch
  if (ownsFilePlayback.value) filePlayback.resetToSafeEmpty()
  ownsFilePlayback.value = false
  combinedPaused.value = false
  resetDisplayClock()
  fileLoading.value = false
  fileSliderDragging.value = false
  fileSliderTime.value = 0
  sourceRequest?.abort()
  const request = new AbortController()
  sourceRequest = request
  const localMode = useAuthStore().runtimeMode === 'LOCAL'
  if (localMode) {
    const loaded = await simulationStore.resetProjection()
    if (unmounted || epoch !== sourceEpoch) return
    if (!loaded) {
      sourceState.value = 'ERROR'
      sourceMessage.value = simulationStore.resultMessage
      return
    }
    if (!simulationRun.value?.configLocked || !simulationRun.value.fileSource) clearPausedPlayback()
    preExistingRunKey.value = simulationRun.value?.startedAt
      ? `${simulationRun.value.runId}:${simulationRun.value.startedAt}`
      : ''
  } else {
    preExistingRunKey.value = ''
  }
  const savedSceneId = simulationStore.selectedScene?.config.scenario.id ?? simulationStore.readSelectedSceneId()
  const preferFile = remoteEngineMode.value && (!simulationRun.value?.configLocked || Boolean(simulationRun.value.fileSource))
  const sceneId = preferFile ? null : savedSceneId
  if (sceneId) {
    initialSnapshot.value = null
    telemetryStore.disconnectAndReset()
    sourceState.value = 'LOADING'
    sourceMessage.value = '正在恢复所选场景。'
    const sessionEpoch = simulationStore.requestEpoch
    const loaded = await simulationStore.selectScene(sceneId, request.signal)
    if (unmounted || epoch !== sourceEpoch || sessionEpoch !== simulationStore.requestEpoch) return
    if (!loaded) {
      sourceState.value = 'ERROR'
      sourceMessage.value = `场景 ${sceneId} 加载失败：${simulationStore.resultMessage}`
      return
    }
    sourceState.value = 'SCENE'
    sourceMessage.value = '已保存场景配置预览。'
    return
  }
  sourceState.value = 'LOADING'
  sourceMessage.value = '正在读取初始节点位置。'
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/situation/initial-nodes`, {
      headers: { 'X-Demo-Role': useAuthStore().role },
      signal: request.signal,
    })
    const body = await response.json()
    if (unmounted || epoch !== sourceEpoch) return
    if (!response.ok || body.ok !== true || !isInitialNodeSnapshot(body.data)) throw new Error('初始位置响应不可用')
    if (body.data !== null) {
      telemetryStore.disconnectAndReset()
      initialSnapshot.value = body.data
      sourceState.value = 'FILE'
      selectedNodeId.value = fileNodes.value[0]?.platformId ?? ''
      sourceMessage.value = `${body.data.fileName} · 0分0秒初始位置`
      if (simulationRun.value?.fileSource && simulationRun.value.configLocked) {
        if (!await loadPlaybackFile(epoch)) return
        if (simulationRun.value.scenarioId !== fileReceptionScenarioId(playbackFileSource(filePlayback.localSnapshot!))) {
          combinedPaused.value = true
          sourceMessage.value = '当前文件已变更，请先停止原接收任务再重新播放。'
          return
        }
        const savedPause = readPausedPlayback()
        combinedPaused.value = savedPause !== null || simulationRun.value.engineControl?.action === 'pause'
        runtimeQualityStore.setPresentationPaused(combinedPaused.value)
        const restoredTime = savedPause?.time ?? simulationTime.value
        sharedRemoteTime.value = restoredTime > 0 ? restoredTime : null
        displayClock.reset(restoredTime)
        if (savedPause?.attached ?? (simulationTime.value > 0 || Boolean(simulationRun.value.engineControl?.action))) displayClock.attach(performance.now())
        presentDisplayClock()
        startDisplayClock()
      }
      return
    }
    initialSnapshot.value = null
    if (simulationRun.value?.fileSource && simulationRun.value.configLocked) {
      sourceState.value = 'FILE'
      combinedPaused.value = true
      sourceMessage.value = '文件来源不可用，请先停止原接收任务，再恢复文件。'
      return
    }
    if (preferFile && savedSceneId && !simulationRun.value?.fileSource) {
      const loaded = await simulationStore.selectScene(savedSceneId, request.signal)
      if (unmounted || epoch !== sourceEpoch) return
      sourceState.value = loaded ? 'SCENE' : 'ERROR'
      sourceMessage.value = loaded ? '已保存场景配置预览。' : simulationStore.resultMessage
      return
    }
    sourceState.value = 'MOCK'
  } catch {
    if (unmounted || epoch !== sourceEpoch) return
    sourceState.value = simulationRun.value?.fileSource && simulationRun.value.configLocked ? 'FILE' : 'ERROR'
    combinedPaused.value = true
    sourceMessage.value = '初始节点读取失败，请检查本机日志路径、文件完整性及初始坐标后重试。'
    return
  }
  const simulationLoaded = localMode || await simulationStore.resetProjection()
  if (unmounted || epoch !== sourceEpoch || !simulationLoaded) return
  if (useAuthStore().runtimeMode === 'LOCAL') {
    // 本地模式不加载固定遥测帧；有运行时恢复其场景，否则提示配置数据源。
    const run = simulationStore.run
    if (run && !run.fileSource) {
      const loaded = await simulationStore.selectScene(run.scenarioId)
      if (unmounted || epoch !== sourceEpoch) return
      if (loaded) { await initializeSituation(); return }
      sourceState.value = 'ERROR'
      sourceMessage.value = `运行场景 ${run.scenarioId} 加载失败：${simulationStore.resultMessage}`
      return
    }
    telemetryStore.disconnectAndReset()
    sourceState.value = 'EMPTY'
    sourceMessage.value = '未配置态势数据源：请在场景配置中选择场景，或配置事件文件后重新加载。'
    return
  }
  if (simulationStore.run && simulationStore.run.scenarioId !== 'SCN-001') {
    if (await simulationStore.selectScene(simulationStore.run.scenarioId) && !unmounted && epoch === sourceEpoch) await initializeSituation()
    return
  }
  const loaded = await telemetryStore.loadFrame()
  if (!unmounted && epoch === sourceEpoch && loaded) telemetryStore.connect()
}

onMounted(initializeSituation)

// 本机暂停请求仅表示发送，继续轮询以同步连接与进程状态。
watch(() => [
  combinedPlayback.value ? simulationRun.value?.scenarioId : selectedScene.value?.config.scenario.id,
  simulationRun.value?.configLocked,
  combinedPlayback.value ? combinedPaused.value
    : simulationStatus.value === 'PAUSED' || (!realMissionMode.value && simulationRun.value?.engineControl?.action === 'pause'),
] as const, ([sceneId, locked, paused], _, onCleanup) => {
  if (!sceneId || !locked || paused) return
  let cancelled = false
  let timer: ReturnType<typeof setTimeout>
  const poll = async () => {
    if (!simulationStore.pending) await simulationStore.synchronizeRuntimeState()
    if (!cancelled) timer = setTimeout(poll, 1_000)
  }
  timer = setTimeout(poll, 1_000)
  onCleanup(() => { cancelled = true; clearTimeout(timer) })
}, { immediate: true })

// 登出请求完成或路由卸载前就停止文件播放，并使在途加载失效。
watch(() => useAuthStore().principal?.userId, () => {
  clearPausedPlayback()
  if (!ownsFilePlayback.value) return
  sourceEpoch += 1
  sourceRequest?.abort()
  filePlayback.resetToSafeEmpty()
  ownsFilePlayback.value = false
  fileLoading.value = false
  initialSnapshot.value = null
  sourceState.value = 'ERROR'
  sourceMessage.value = '会话已改变，请重新登录后加载文件。'
}, { flush: 'sync' })

onBeforeUnmount(() => {
  unmounted = true
  freezeDisplayClock()
  sourceRequest?.abort()
  if (ownsFilePlayback.value) filePlayback.resetToSafeEmpty()
  telemetryStore.disconnectAndReset()
  runtimeQualityStore.resetToSafeEmpty()
})

watch(frame, (nextFrame) => {
  if (sourceState.value === 'FILE') return
  if (nextFrame === null) {
    selectedNodeId.value = ''
    return
  }
  if (!nextFrame.platforms.some((platform) => platform.platformId === selectedNodeId.value)) {
    selectedNodeId.value = nextFrame.platforms[0]?.platformId ?? ''
  }
}, { immediate: true })

const situationLinks = computed(() => frame.value === null ? [] : selectSituationLinksWithPlatforms(frame.value))
const mapLiveLinks = computed(() => situationLinks.value.filter(link => link.status === 'UP' || link.status === 'DEGRADED'))
const fileLinksForSummary = computed(() => {
  if (sourceState.value !== 'FILE') return []
  return fileLinks.value.map(link => {
    const source = fileNodes.value.find(n => n.platformId === link.sourcePlatformId)
    const target = fileNodes.value.find(n => n.platformId === link.targetPlatformId)
    const typeLabel = FILE_COMMUNICATION_LABELS[link.type as keyof typeof FILE_COMMUNICATION_LABELS] ?? link.type
    return {
      linkId: link.id,
      sourceName: source?.name ?? link.sourcePlatformId,
      destinationName: target?.name ?? link.targetPlatformId,
      type: link.type,
      typeLabel,
    }
  })
})
const displayedLinks = computed(() => {
  if (selectedScene.value) {
    const scene = selectedScene.value
    const settings = readLinkSettings(scene.config)
    const platformIds = new Set(scene.config.platforms.map(platform => platform.id))
    const platforms = new Map(scene.config.platforms.map(platform => [platform.id, platform]))
    // 只展示两端节点都存在的链路，避免表格和地图出现缺少设备端点的链路；同时追加引擎动态路由段使表格与地图一致。
    const configuredRows = scene.config.links
      .filter(link => platformIds.has(link.sourcePlatformId) && platformIds.has(link.targetPlatformId))
      .map(link => ({
        linkId: link.id,
        type: link.type,
        sourceName: platforms.get(link.sourcePlatformId)!.name,
        relayName: link.relayPlatformId ? (platforms.get(link.relayPlatformId)?.name ?? link.relayPlatformId) : null,
        destinationName: platforms.get(link.targetPlatformId)!.name,
        live: null,
        configured: link,
        disabled: !isConfiguredLinkEnabled(link, settings, scene.config.platforms),
        dynamic: false,
        file: null,
      }))
    const configuredIds = new Set(configuredRows.map(row => row.linkId))
    const dynamicRows = (mapConfiguredLinks.value ?? [])
      .filter(link => !configuredIds.has(link.id) && platformIds.has(link.sourcePlatformId) && platformIds.has(link.targetPlatformId))
      .map(link => ({
        linkId: link.id,
        type: link.type,
        sourceName: platforms.get(link.sourcePlatformId)!.name,
        relayName: null,
        destinationName: platforms.get(link.targetPlatformId)!.name,
        live: null,
        configured: link,
        disabled: false,
        dynamic: true,
        file: null,
      }))
    return [...configuredRows, ...dynamicRows]
  }
  if (sourceState.value === 'FILE') {
    return fileLinks.value.map(link => {
      const source = fileNodes.value.find(n => n.platformId === link.sourcePlatformId)
      const target = fileNodes.value.find(n => n.platformId === link.targetPlatformId)
      return {
        linkId: link.id,
        type: link.type,
        sourceName: source?.name ?? link.sourcePlatformId,
        relayName: null,
        destinationName: target?.name ?? link.targetPlatformId,
        live: null,
        configured: null,
        dynamic: false,
        file: {
          ...link,
          status: fileLinkDeviceStatus(link, fileDeviceStates.value),
        },
      }
    })
  }
  return situationLinks.value.map(link => ({
    linkId: link.linkId,
    type: link.type,
    sourceName: link.sourceName,
    relayName: null,
    destinationName: link.destinationName,
    live: link,
    configured: null,
    dynamic: false,
    file: null,
  }))
})
const selectedLink = computed(() => situationLinks.value.find((link) => link.linkId === selectedLinkId.value) ?? null)
// 引擎按设备段给出状态；按明确单段、中继两跳聚合或中继绕过直连段分别投影，不冒充本机单段射频数值。
const runtimeStatusMap = computed(() => new Map(runtimeQualityStore.linkStatuses.filter(value => !('source' in value)).map(value => [value.linkId, value])))
const engineSegmentStatusMap = computed(() =>
  selectedScene.value ? runtimeQualityStore.engineConfiguredStatuses : new Map<string, EngineConfiguredLinkStatus>(),
)
const runtimeQualityViews = computed(() => selectRuntimeQualityViews(runtimeQualityStore.snapshot, runtimeQualityStore.bindings, displayedLinks.value, pausedMission.value?.time ?? simulationTime.value, runtimeStatusMap.value))
const tableEngineStatuses = computed(() => combinedPlayback.value
  ? resolveEngineFrameConfiguredLinks(runtimeQualityStore.engineFrame, qualityScopeLinks.value)
  : engineSegmentStatusMap.value)
const reportedEngineLinkIds = computed(() => new Set(runtimeQualityStore.engineFrame?.links.flatMap(segment => segment.linkIds)))
const displayedStatusLinks = computed(() => displayedLinks.value.map(link => {
  const assessment = runtimeStatusMap.value.get(link.linkId)
  const engine = tableEngineStatuses.value.get(link.linkId)
  let status: UiLinkStatus | 'UNKNOWN' | 'NO_DATA' | 'DISABLED' = 'NO_DATA'
  let title = '当前帧未收到这条链路的状态数据'
  if (link.configured && link.disabled) {
    status = 'DISABLED'
    title = '这条链路在当前场景中已停用'
  } else if (assessment && assessment.reason !== 'MEASUREMENT_MISSING') {
    status = assessment.status
    title = runtimeDecisionReason(assessment.reason)
  } else if (engine) {
    status = engine.status
    title = `引擎分段 ${engine.frameId}，按分段状态及场景 BER 门限显示`
  } else if (link.dynamic) {
    const dynamicStatus = mapConfiguredLinkStatuses.value.get(link.linkId)
    if (dynamicStatus) {
      status = dynamicStatus
      title = '引擎动态路由段，按当前帧状态及场景 BER 门限显示'
    }
  } else if (reportedEngineLinkIds.value.has(link.linkId) || (runtimeQualityStore.snapshot && runtimeQualityViews.value.has(link.linkId))) {
    status = 'UNKNOWN'
    title = '已收到关联数据，尚无法判定整条链路的状态'
  } else if (link.live) {
    status = link.live.status
    title = link.live.reason
  }
  if (link.file) title += `。设备启停证据：${link.file.status}`
  return { ...link, status, title }
}))
const retainedOutageDetails = computed(() => resolveRetainedOutageDetails(runtimeQualityStore.engineFrame, runtimeQualityStore.engineSwitches))
const retainedOutageMapStatuses = computed(() => resolveRetainedOutageStatuses(runtimeQualityStore.engineFrame, runtimeQualityStore.engineSwitches))
const runtimeMapStatuses = computed(() => {
  const map = new Map<string, UiLinkStatus>([...runtimeStatusMap.value.entries(), ...engineSegmentStatusMap.value.entries()]
    .flatMap(([id, value]) => value.status === 'UNKNOWN' ? [] : [[id, value.status] as const]))
  for (const [id, status] of retainedOutageMapStatuses.value) {
    if (!map.has(id)) map.set(id, status)
  }
  return map
})
/** 默认融合最近一次切换与 15 帧内全部驻留标红旧链路；在“选路判定”中点击某条历史切换时，临时高亮该次切换的前后路径。 */
const selectedDecisionSwitchKey = ref<string | null>(null)
const selectedDecisionSwitch = computed(() => (
  selectedDecisionSwitchKey.value
    ? runtimeQualityStore.engineSwitches.find(item => engineSwitchKey(item) === selectedDecisionSwitchKey.value) ?? null
    : null
))
const engineSwitchMap = computed(() => resolveMapSwitchStates(
  runtimeQualityStore.engineFrame,
  runtimeQualityStore.engineSwitches,
  selectedDecisionSwitch.value,
))
const hasDecisionAlertDot = computed(() =>
  runtimeQualityStore.engineSwitches.length > 0
  || runtimeQualityStore.engineAlarms.length > 0
  || runtimeQualityStore.engineCandidateDecisions.length > 0
  || runtimeQualityStore.decisionEvents.length > 0,
)
function handleSelectDecisionSwitch(entry: EngineSwitchEntry | null): void {
  selectedDecisionSwitchKey.value = entry ? engineSwitchKey(entry) : null
  if (!entry) return
  const drawnLinks = mapConfiguredLinks.value ?? []
  const laserHopLink = drawnLinks.find(link => link.type === 'LASER' && entry.route.nodes.some((node, idx) => {
    const next = entry.route.nodes[idx + 1]
    if (!next) return false
    const fromId = node.platformId ?? node.platformName
    const toId = next.platformId ?? next.platformName
    return (link.sourcePlatformId === fromId && link.targetPlatformId === toId)
      || (link.sourcePlatformId === toId && link.targetPlatformId === fromId)
  }))
  if (laserHopLink) {
    requestMapFocus('link', laserHopLink.id)
    return
  }
  const visibleLinkIds = new Set([...drawnLinks.map(link => link.id), ...mapFocusLinks.value.map(link => link.id)])
  const candidateLinks = [
    ...(entry.resolution?.after.linkIds ?? []),
    ...(entry.resolution?.before.linkIds ?? []),
  ]
  const focusLinkId = candidateLinks.find(id => visibleLinkIds.has(id))
  if (focusLinkId) {
    requestMapFocus('link', focusLinkId)
    return
  }
  const focusNodeId = entry.route.targetPlatformId ?? entry.route.sourcePlatformId
  if (focusNodeId) requestMapFocus('node', focusNodeId)
}
const selectedOldPathQuality = computed(() => {
  const id = selectedLinkId.value
  if (!id) return undefined
  const retained = retainedOutageDetails.value.get(id)
  const isSelectedBefore = engineSwitchMap.value.get(id) === 'BEFORE'
  if (!retained && !isSelectedBefore) return undefined
  const snapshot = retained?.snapshot
    ?? selectedDecisionSwitch.value?.beforeSnapshots?.[id]
    ?? runtimeQualityStore.lastReportedSegments.get(id)
  return {
    lastReport: runtimeQualityStore.lastReportedQuality.get(id),
    switchStatus: retained?.status ?? retainedOutageMapStatuses.value.get(id),
    ...(snapshot ? { snapshot } : {}),
  }
})
const qualityLinks = computed(() => displayedLinks.value.map(link => ({
  ...(link.live ?? link), runtimeQuality: runtimeQualityViews.value.get(link.linkId) ?? null,
})))
const selectedRuntimeQuality = computed(() => runtimeQualityViews.value.get(selectedLinkId.value) ?? null)
const selectedEngineSegments = computed(() => runtimeQualityStore.engineFrame?.links.filter(segment =>
  segment.linkIds.includes(selectedLinkId.value) || segment.linkId === selectedLinkId.value,
) ?? [])
const linkFramePositions = computed(() => {
  const runId = runtimeQualityStore.engineFrame?.runId
  if (sourceState.value !== 'SCENE' || showInitialSceneMap.value || !runId
    || missionPositions.value?.runId !== runId || simulationRun.value?.runId !== runId) return []
  return displayedMissionPositions.value
})
const qualitySourceKey = computed(() => `${sourceState.value}:${selectedScene.value?.config.scenario.id ?? frame.value?.runId ?? ''}:${runtimeQualityScope.value?.runId ?? ''}:${runtimeQualityScope.value?.startedAt ?? ''}:${selectedScene.value?.revision ?? ''}`)
const qualitySourceLabel = computed(() => {
  if (runtimeQualityStore.engineFrame) return engineSourceLabel.value
  const source = runtimeQualityStore.importedDataset?.source
  if (!source) return null
  return `文件导入 · ${source.fileName} · ${source.frameIdKind === 'IMPORT_SEQUENCE' ? '采样序号（非引擎帧号）' : '来源帧号'} · ${source.sha256.slice(0, 12)}`
})
const qualityDownloadFiles = computed(() => {
  const data = runtimeQualityStore.importedDataset
  if (!data) return []
  const source = data.source.fileName.toLowerCase().endsWith('.csv') ? 'source.csv' : 'source.json'
  return [
    { name: 'link_quality.csv', enabled: true }, { name: 'link_state.csv', enabled: true },
    { name: 'link_loss.csv', enabled: data.hasCompleteLosses },
    { name: 'link_switch.csv', enabled: data.hasSwitchEvidence },
    { name: 'manifest.json', enabled: true }, { name: source, enabled: true },
  ]
})
const selectedConfiguredLink = computed(() => {
  const link = selectedScene.value?.config.links.find(link => link.id === selectedLinkId.value)
  if (link) return { ...link, enabled: readLinkEnabled(link, selectedScene.value!.config.linkSettings) }
  return mapConfiguredLinks.value?.find(item => item.id === selectedLinkId.value) ?? null
})
const selectedFileLink = computed(() => {
  const row = displayedLinks.value.find(link => link.linkId === selectedLinkId.value && link.file)
  if (!row?.file) return null
  return { linkId: row.linkId, sourceName: row.sourceName, destinationName: row.destinationName,
    typeLabel: FILE_COMMUNICATION_LABELS[row.file.type], deviceStatus: row.file.status,
    registeredAt: Math.max(...row.file.records.map(record => record.time)) }
})
watch([selectedLink, selectedConfiguredLink, selectedFileLink], ([live, configured, file]) => {
  if (!live && !configured && !file) linkDialogVisible.value = false
})
watch(() => selectedScene.value?.config.scenario.id, () => {
  selectedNodeId.value = ''
  selectedLinkId.value = ''
  linkDetailDirections.value = []
  mapFocusTarget.value = null
})
const situationMetrics = computed(() => frame.value === null
  ? null
  : selectSituationMetrics(frame.value, events.value, situationLinks.value))
const displayedBusinessPlatforms = computed(() => initialSnapshot.value ? fileNodes.value : (frame.value?.platforms ?? []).filter(
  (platform) => BUSINESS_NODE_TYPES.has(platform.type),
))
const supportingPlatforms = computed(() => (frame.value?.platforms ?? []).filter(
  (platform) => !BUSINESS_NODE_TYPES.has(platform.type),
))
const fileDeviceStates = computed(() => !selectedScene.value && sourceState.value === 'FILE'
  ? selectFileDeviceStates(initialSnapshot.value?.deviceEvents ?? [], fileTime.value) : [])

const fileJammers = computed(() => {
  if (sourceState.value !== 'FILE' || !initialSnapshot.value) return []
  const states = fileDeviceStates.value
  const jammerNodes = initialSnapshot.value.nodes.filter(n =>
    n.platformId.includes('jammer') || n.name.includes('干扰')
    || initialSnapshot.value?.deviceEvents?.some(e => e.platformId === n.platformId && e.kind === 'JAMMING'),
  )
  return jammerNodes.map(node => {
    const event = states.find(e => e.platformId === node.platformId && e.kind === 'JAMMING')
    const deviceId = event?.deviceId || (node.platformId.includes('station') ? 'prophet_jammer' : 'airborne_jammer')
    return {
      jammerId: deviceId,
      platformId: node.platformId,
      platformName: node.name,
      power: 100,
      frequency: event?.frequencyHz ? event.frequencyHz / 1e6 : 2400,
      bandwidth: event?.bandwidthHz ? event.bandwidthHz / 1e6 : 50,
      active: event?.active ?? false,
    }
  })
})

const displayedJammers = computed(() => {
  if (selectedScene.value) {
    return selectedScene.value.config.jammers.map(jammer => ({
      jammerId: jammer.id,
      platformId: jammer.platformId,
      platformName: selectedScene.value!.config.platforms.find(platform => platform.id === jammer.platformId)?.name ?? jammer.platformId,
      power: jammer.defaultPower,
      frequency: jammer.frequency,
      bandwidth: jammer.bandwidth,
      active: null,
    }))
  }
  if (sourceState.value === 'FILE') return fileJammers.value
  return (frame.value?.platforms ?? []).flatMap((platform) => platform.jammers.map(j => ({
    ...j,
    platformName: platform.name,
  })))
})

const jammers = computed(() => displayedJammers.value)

const fileTimelineEvents = computed(() => {
  if (sourceState.value !== 'FILE' || !initialSnapshot.value?.deviceEvents) return []
  return (initialSnapshot.value.deviceEvents ?? [])
    .filter(e => e.time <= fileTime.value)
    .slice(-20)
    .reverse()
    .map(e => {
      const platform = fileNodes.value.find(n => n.platformId === e.platformId)
      const platformName = platform?.name ?? e.platformId
      const kindLabel = e.kind === 'JAMMING' ? '干扰事件' : '通信事件'
      const actionLabel = e.active ? '启动' : '关闭'
      const freqInfo = e.frequencyHz ? `，频率 ${(e.frequencyHz / 1e6).toFixed(0)} MHz，带宽 ${(e.bandwidthHz! / 1e6).toFixed(0)} MHz` : ''
      return {
        eventId: e.sourceEventId,
        time: e.time,
        frameId: '',
        displayType: kindLabel,
        description: `${platformName} ${actionLabel} ${e.deviceId}${freqInfo}`,
      }
    })
})

const displayedEvents = computed(() => frame.value ? events.value : [])
const allDisplayedEvents = computed(() => {
  if (sourceState.value === 'FILE') return fileTimelineEvents.value
  return displayedEvents.value.map(event => ({
    eventId: event.eventId,
    time: event.time,
    frameId: event.frameId,
    displayType: event.type === 'DETECTION' ? '侦测' : '链路切换',
    description: eventDescription(event),
  }))
})
const detectionEvent = computed(() => displayedEvents.value.find(
  (event): event is DetectionEvent => event.type === 'DETECTION',
))
const maximumLinkAgeMs = computed(() => Math.max(0, ...situationLinks.value.map((link) => link.ageMs)))
const frameFreshnessLabel = computed(() => situationLinks.value.length === 0
  ? '暂无链路数据'
  : maximumLinkAgeMs.value === 0 ? '新鲜' : '存在延迟')
const connectionLabel = computed(() => ({
  DISCONNECTED: '未连接',
  CONNECTING: '连接中',
  SUBSCRIBED: '实时已订阅',
  RETRYING: '重新连接中',
  FAILED: '连接失败',
}[connectionState.value]))

/** 重新加载完整帧，并在成功后恢复实时订阅。 */
async function retryTelemetry(): Promise<void> {
  if (sourceState.value !== 'MOCK') {
    await initializeSituation()
    return
  }
  const loaded = await telemetryStore.loadFrame()
  if (!unmounted && loaded) telemetryStore.connect()
}

function sameQualityScope(left: RuntimeQualityScope, right: RuntimeQualityScope | null): boolean {
  return right !== null && left.taskId === right.taskId && left.runId === right.runId
    && left.scenarioId === right.scenarioId && left.revision === right.revision && left.startedAt === right.startedAt
}

/** Loads the persisted file after activation, reconnect, or a bounded WS update. */
async function loadRuntimeQuality(expectedScope: RuntimeQualityScope, requestEpoch: number): Promise<void> {
  if (simulationRun.value?.executionSource === 'REMOTE_WS') return
  const revision = ++qualityLoadRevision
  const runId = expectedScope.runId
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/simulations/${encodeURIComponent(runId)}/quality`, {
      headers: { 'X-Demo-Role': useAuthStore().role }, cache: 'no-store',
    })
    const body = await response.json() as unknown
    if (revision !== qualityLoadRevision || !sameQualityScope(expectedScope, runtimeQualityScope.value)
      || requestEpoch !== runtimeQualityStore.epoch || runtimeQualityStore.engineFrame) return
    if (!response.ok) {
      const error = typeof body === 'object' && body !== null ? (body as { error?: { message?: unknown } }).error : undefined
      qualityLoadMessage.value = typeof error?.message === 'string' ? error.message : '质量数据读取失败。'
      return
    }
    const data = unwrapSuccessData(body)
    if (data === null) {
      qualityLoadMessage.value = '暂无当前运行质量数据。'
      return
    }
    if (!isQualityDataset(data) || !runtimeQualityStore.acceptDataset(requestEpoch, data)) {
      qualityLoadMessage.value = '质量数据与当前运行或已保存场景不一致，未显示。'
      return
    }
    qualityLoadMessage.value = ''
  } catch {
    if (revision === qualityLoadRevision && sameQualityScope(expectedScope, runtimeQualityScope.value)
      && requestEpoch === runtimeQualityStore.epoch) qualityLoadMessage.value = '质量数据读取失败，请稍后重试。'
  }
}

async function downloadQualityFile(fileName: string): Promise<void> {
  const source = runtimeQualityStore.importedDataset?.source
  const scope = runtimeQualityScope.value
  const requestEpoch = runtimeQualityStore.epoch
  if (!source || !scope || !qualityDownloadFiles.value.some(item => item.name === fileName && item.enabled)) return
  try {
    const query = new URLSearchParams({ sourceSha256: source.sha256 })
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/simulations/${encodeURIComponent(scope.runId)}/quality/files/${encodeURIComponent(fileName)}?${query}`, {
      headers: { 'X-Demo-Role': useAuthStore().role },
    })
    if (!sameQualityScope(scope, runtimeQualityScope.value) || requestEpoch !== runtimeQualityStore.epoch
      || runtimeQualityStore.importedDataset?.source.sha256 !== source.sha256) return
    if (response.ok && response.headers.get('X-Quality-Source-Sha256') !== source.sha256) throw new Error('下载文件的质量来源版本不一致，未保存。')
    if (!await saveDownload(response, fileName, () => sameQualityScope(scope, runtimeQualityScope.value)
      && requestEpoch === runtimeQualityStore.epoch && runtimeQualityStore.importedDataset?.source.sha256 === source.sha256)) return
    ElMessage.success(`已开始下载 ${fileName}。`)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '规范文件下载失败。')
  }
}

watch(() => telemetryStore.qualityUpdate, update => {
  const scope = runtimeQualityScope.value
  if (!update || !scope || !sameQualityScope(update.scope, scope)) return
  if (runtimeQualityStore.importedDataset?.source.sha256 === update.sourceSha256) return
  void loadRuntimeQuality(scope, runtimeQualityStore.epoch)
})

// A fresh subscription also compensates for a bounded journal replay gap: REST
// remains the source of the complete imported history.
watch(connectionState, state => {
  const scope = runtimeQualityScope.value
  if (state === 'SUBSCRIBED' && scope) void loadRuntimeQuality(scope, runtimeQualityStore.epoch)
})

/**
 * 切换场景配置悬浮面板的折叠状态。
 * @returns 无返回值。
 * @sideeffect 修改左侧悬浮面板状态并联动地图控件的左侧留白。
 */
function toggleSceneSummary(): void {
  sceneSummaryCollapsed.value = !sceneSummaryCollapsed.value
}

/**
 * 切换链路、干扰与事件悬浮面板的折叠状态。
 * @returns 无返回值。
 * @sideeffect 修改右侧悬浮面板状态并联动地图控件的右侧留白。
 */
function toggleTelemetryPanel(): void {
  telemetryPanelCollapsed.value = !telemetryPanelCollapsed.value
}

async function loadPlaybackFile(epoch: number): Promise<boolean> {
  const firstLoad = !ownsFilePlayback.value
  ownsFilePlayback.value = true
  if (firstLoad || !filePlayback.localSnapshot) {
    fileLoading.value = true
    const loaded = await filePlayback.loadLocalFile()
    if (unmounted || epoch !== sourceEpoch) return false
    fileLoading.value = false
    if (!loaded || !filePlayback.localSnapshot) {
      initialSnapshot.value = null
      if (!combinedActive.value) sourceState.value = 'ERROR'
      sourceMessage.value = filePlayback.resultMessage || '文件播放数据加载失败，请重新加载。'
      return false
    }
    initialSnapshot.value = filePlayback.localSnapshot.initial
    if (!fileNodes.value.some(node => node.platformId === selectedNodeId.value)) selectedNodeId.value = fileNodes.value[0]?.platformId ?? ''
  }
  return true
}

async function startSimulation(): Promise<void> {
  if (sourceState.value === 'FILE') {
    if (fileLoading.value || simulationPending.value) return
    const epoch = sourceEpoch
    if (!await loadPlaybackFile(epoch)) return
    if (combinedPlayback.value) {
      acceptFramesAfter = performance.now()
      if (combinedActive.value) {
        if (simulationRun.value?.scenarioId !== fileReceptionScenarioId(playbackFileSource(filePlayback.localSnapshot!))) {
          sourceMessage.value = '当前文件已变更，请先停止原接收任务再重新播放。'
          return
        }
        const control = simulationRun.value?.engineControl
        if (control && canSendEngineControl(control, 'resume')) await simulationStore.resume()
      } else {
        resetDisplayClock()
        filePlayback.followLocalTime(0, false)
        fileSeekRevision.value += 1
        if (!await simulationStore.start(playbackFileSource(filePlayback.localSnapshot!), referenceScenarioId.value || undefined)) return
      }
      if (unmounted || epoch !== sourceEpoch) return
      clearPausedPlayback()
      combinedPaused.value = false
      runtimeQualityStore.setPresentationPaused(false)
      startDisplayClock()
    } else await filePlayback.play()
    return
  }
  const frozen = pausedMission.value
  if (await simulationStore.start() && !unmounted && frozen === pausedMission.value) releaseMissionDisplay()
}

/**
 * 暂停文件播放或当前仿真运行。
 * @returns 操作完成后兑现且不返回值的 Promise。
 * @sideeffect 通过 simulationStore 发送 PAUSE 命令并更新运行投影。
 */
async function pauseSimulation(): Promise<void> {
  if (sourceState.value === 'FILE') {
    if (combinedPlayback.value) {
      combinedPaused.value = true
      freezeDisplayClock()
      savePausedPlayback()
      runtimeQualityStore.setPresentationPaused(true)
    }
    await filePlayback.pause()
    const control = simulationRun.value?.engineControl
    if (combinedActive.value && control && canSendEngineControl(control, 'pause')) await simulationStore.pause()
    return
  }
  freezeMissionDisplay()
  const frozen = pausedMission.value
  if (!await simulationStore.pause() && !unmounted && pausedMission.value === frozen && simulationRun.value?.engineControl?.action !== 'pause') releaseMissionDisplay()
}

/** 直接停止；保存失败保持暂停和运行锁，允许再次点击停止重试。 */
async function requestStop(): Promise<void> {
  if (stopPending.value || simulationPending.value) return
  if (sourceState.value === 'FILE' && !combinedPlayback.value) {
    filePlayback.resetToSafeEmpty()
    return
  }
  if (simulationStatus.value !== 'RUNNING' && simulationStatus.value !== 'PAUSED'
    && !(remoteEngineMode.value && simulationRun.value?.configLocked && simulationRun.value.startedAt)) return
  const epoch = sourceEpoch
  stopPending.value = true
  const wasPaused = Boolean(pausedMission.value)
  freezeMissionDisplay()
  try {
    if (combinedPlayback.value) {
      combinedPaused.value = true
      freezeDisplayClock()
      savePausedPlayback()
      runtimeQualityStore.setPresentationPaused(true)
      await filePlayback.pause()
    }
    if (await simulationStore.stop() && !unmounted && epoch === sourceEpoch && combinedPlayback.value) {
      clearPausedPlayback()
      resetDisplayClock()
      filePlayback.followLocalTime(0, false)
      fileSeekRevision.value += 1
    }
  } finally {
    stopPending.value = false
    if (!wasPaused && !unmounted && epoch === sourceEpoch) releaseMissionDisplay()
  }
}

/**
 * 打开所选链路的质量详情。
 * @param link 来自固定帧的链路视图。
 * @returns 无返回值。
 * @sideeffect 更新所选链路并打开详情框。
 */
function openLinkDetails(link: SituationLinkView): void {
  linkDetailDirections.value = []
  selectedLinkId.value = link.linkId
  linkDialogVisible.value = true
}

function openConfiguredLinkDetails(link: Link, paired?: Link): void {
  linkDetailDirections.value = paired ? (link.direction === 'FORWARD' ? [link, paired] : [paired, link]) : []
  selectedLinkId.value = link.id
  linkDialogVisible.value = true
}

function selectLinkDetailDirection(linkId: string): void {
  if (linkDetailDirections.value.some(direction => direction.id === linkId)) selectedLinkId.value = linkId
}

const savedNodeSublabels = computed(() => buildNodeSublabelMap(selectedScene.value?.config.platforms ?? []))
const liveNodeSublabels = computed(() => buildNodeSublabelMap(initialSnapshot.value ? fileNodes.value : frame.value?.platforms ?? []))

function summaryNodeName(
  platform: { name?: string; id?: string; platformId?: string; type?: string },
  index: number,
): string {
  const id = platform.platformId ?? platform.id ?? ''
  const name = platform.name?.trim() ?? ''
  if (name && /\p{Script=Han}/u.test(name)) return name
  return qualityNodeOptionLabel(name || id, index, id, nodeCategory(platform))
}

function summaryNodeSublabel(
  platform: { name?: string; id?: string; platformId?: string; type?: string },
  sublabels: ReadonlyMap<string, string>,
): string {
  const id = platform.platformId ?? platform.id ?? ''
  const category = nodeCategory(platform)
  if (category) {
    return sublabels.get(id) ?? PLATFORM_TYPE_LABELS[category as keyof typeof PLATFORM_TYPE_LABELS] ?? platform.type ?? ''
  }
  return platform.type ?? id
}

function savedLinkRouteLabel(link: Link): string {
  const platforms = selectedScene.value?.config.platforms ?? []
  const platformName = (id: string) => platforms.find(item => item.id === id)?.name ?? id
  return link.relayPlatformId
    ? `${platformName(link.sourcePlatformId)} → ${platformName(link.relayPlatformId)} → ${platformName(link.targetPlatformId)}`
    : `${platformName(link.sourcePlatformId)} → ${platformName(link.targetPlatformId)}`
}

/**
 * 单击全链路状态表格行时，仅在地图中定位并高亮对应链路，不弹出详情框。
 * @param link 链路表格行数据。
 * @returns 无返回值。
 */
function handleLinkRowClick(link: typeof displayedLinks.value[number]): void {
  selectedLinkId.value = link.linkId
  focusLinkOnMap(link.linkId)
}

/**
 * 双击全链路状态表格行时，在地图中定位，并打开链路质量详情弹框。
 * @param link 链路表格行数据。
 * @returns 无返回值。
 */
function handleLinkRowDblClick(link: typeof displayedLinks.value[number]): void {
  focusLinkOnMap(link.linkId)
  if (link.live) {
    openLinkDetails(link.live)
  } else if (link.configured) {
    openConfiguredLinkDetails(link.configured)
  } else if (link.file) {
    linkDetailDirections.value = []
    selectedLinkId.value = link.linkId
    linkDialogVisible.value = true
  }
}

/**
 * 创建地图定位请求。
 * @param kind 节点、链路或干扰设备定位类型。
 * @param targetId 对应业务对象的唯一标识。
 * @returns 无返回值。
 * @sideeffect 创建新的请求对象并传给地图组件，同一条目可重复触发定位。
 */
function requestMapFocus(kind: SituationMapFocusTarget['kind'], targetId: string): void {
  mapFocusTarget.value = { kind, targetId }
}

/**
 * 从左侧摘要选择信息节点并定位地图。
 * @param platformId 平台唯一标识。
 * @returns 无返回值。
 * @sideeffect 更新当前选中节点并发出节点定位请求。
 */
function focusNodeOnMap(platformId: string): void {
  selectedNodeId.value = platformId
  requestMapFocus('node', platformId)
}

/**
 * 从左侧摘要选择信息链路并定位地图。
 * @param linkId 链路唯一标识。
 * @returns 无返回值。
 * @sideeffect 发出链路范围定位请求，不自动打开链路详情弹框。
 */
function focusLinkOnMap(linkId: string): void {
  requestMapFocus('link', linkId)
}

/**
 * 从左侧摘要选择干扰设备并定位地图。
 * @param jammerId 干扰设备唯一标识。
 * @param platformId 搭载干扰设备的平台唯一标识。
 * @returns 无返回值。
 * @sideeffect 选中干扰设备所在平台并发出干扰范围定位请求。
 */
function focusInterferenceOnMap(jammerId: string, platformId: string): void {
  selectedNodeId.value = platformId
  // 场景配置与本地文件模式只定位所属节点中心；在线仿真运行定位干扰范围。
  if (selectedScene.value || sourceState.value === 'FILE') {
    requestMapFocus('node', platformId)
    return
  }
  requestMapFocus('interference', jammerId)
}

/**
 * 返回干扰设备类型的中文名称。
 * @param jammerId 固定帧干扰设备标识。
 * @param platformId 搭载干扰设备的平台标识。
 * @returns 包含机载或地面部署位置的干扰设备名称。
 * @sideeffect 无副作用。
 */
function formatSituationJammerPower(watts: number): string {
  if (!Number.isFinite(watts) || watts <= 0) return `${watts} W`
  return formatJammerPowerValue(watts, jammerPowerUnit.value)
}

function jammerTypeLabel(jammerId: string, platformId: string): string {
  if (selectedScene.value) {
    const jammer = selectedScene.value.config.jammers.find(item => item.id === jammerId)!
    const platform = selectedScene.value.config.platforms.find(item => item.id === platformId)!
    return `${platform.category === 'AIR' ? '机载' : '地面'}${JAMMER_TYPE_LABELS[jammer.type]}干扰设备`
  }
  if (sourceState.value === 'FILE') {
    const node = fileNodes.value.find(n => n.platformId === platformId)
    const isAir = (node?.altitude ?? 0) > 0 || node?.platformId.includes('airborne') || (node?.name.includes('机载') ?? false)
    return `${isAir ? '机载' : '地面'}干扰设备`
  }
  const location = frame.value?.platforms
    .find((platform) => platform.platformId === platformId)?.type === 'AIRBORNE_MISSION_CLUSTER'
    ? '机载'
    : '地面'
  return `${location}${getJammerTypeLabel(jammerId)}干扰设备`
}

/**
 * 生成同帧事件的中文描述。
 * @param event 固定帧侦测或链路切换事件。
 * @returns 事件摘要文本。
 * @sideeffect 无副作用。
 */
function eventDescription(event: DetectionEvent | SwitchEvent): string {
  if (event.type === 'DETECTION') {
    return `${event.sensorId} ${event.detected === false ? '未发现' : '已发现'} ${event.targetPlatformId}，发现概率 ${(event.detectionProbability * 100).toFixed(0)}%`
  }
  return `${event.oldLinkId} 切换至 ${event.newLinkId}，决策已接受`
}
</script>

<template>
  <section id="page-situation" class="situation-page" :class="{ 'situation-page--map-fullscreen': mapFullscreen }" aria-labelledby="situation-title">
    <h2 id="situation-title" class="situation-page__semantic-title">态势主界面</h2>

    <div class="situation-page__toolbar">
    <SimulationToolbar
      @recovered="simulationStore.resetProjection()"
      :scene-name="sourceState === 'FILE' ? simulationStore.selectedScene?.config.scenario.name : selectedScene?.config.scenario.name"
      :read-only="sourceState !== 'MOCK' && sourceState !== 'SCENE' && sourceState !== 'FILE'"
      :file-playback="sourceState === 'FILE'"
      :real-mission="realMissionMode"
      :remote-engine="remoteEngineMode"
      :reception-active="remoteEngineMode ? Boolean(simulationRun?.configLocked && simulationRun.startedAt && !otherSceneRun) : undefined"
      :engine-control="!otherSceneRun ? simulationRun?.engineControl : undefined"
      :runtime-unknown="runtimeUnknown"
      :status="sourceState === 'FILE' ? fileStatus : otherSceneRun ? 'STOPPED' : simulationStatus"
      :speed="ownsFilePlayback ? filePlayback.speed : 1"
      :capability-state="simulationCapabilityState"
      :pending="fileLoading || stopPending || simulationPending || simulationStore.selectingScene"
      :feedback="combinedPlayback ? combinedFeedback : sourceState === 'FILE' ? `仅回放文件 · ${fileTimeLabel(fileTime)} / ${fileTimeLabel(filePlayback.replay?.durationS ?? 0)}` : sourceState === 'MOCK' || sourceState === 'SCENE' ? simulationFeedback : sourceMessage"
      @start="startSimulation"
      @pause="pauseSimulation"
      @stop="requestStop"
      @update:speed="filePlayback.setSpeed"
    >
      <template #timeline>
        <div v-if="sourceState === 'FILE' && filePlayback.replay" class="toolbar-timeline">
          <span class="toolbar-timeline__time">{{ fileTimeLabel(fileTime) }}</span>
          <el-slider
            v-model="fileSliderTime"
            :min="0"
            :max="Math.max(filePlayback.replay.durationS, fileTime)"
            :step="1"
            :show-tooltip="false"
            :disabled="fileLoading || combinedActive || filePlayback.replay.durationS === 0"
            :aria-label="combinedPlayback ? '统一播放进度' : '文件播放进度'"
            :title="combinedActive ? '实时接收期间不能跳转。' : undefined"
            @input="fileSliderDragging = true"
            @change="seekFileTime"
          />
          <span class="toolbar-timeline__time">{{ fileTimeLabel(filePlayback.replay.durationS) }}</span>
        </div>
        <div
          v-if="simulationRunProgress"
          class="toolbar-timeline toolbar-timeline--progress"
          role="progressbar"
          :aria-valuenow="Math.round(simulationRunProgress.percent)"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="仿真进度"
          data-testid="simulation-progress"
        >
          <span class="toolbar-timeline__time">{{ fileTimeLabel(simulationRunProgress.currentTime) }} / {{ fileTimeLabel(simulationRunProgress.totalDuration) }}</span>
          <el-progress class="simulation-progress-bar" :percentage="simulationRunProgress.percent" :show-text="false" :stroke-width="8" />
          <span class="toolbar-timeline__time">{{ Math.round(simulationRunProgress.percent) }}%</span>
        </div>
        <span v-if="stopPending && realMissionMode" role="status" data-testid="mission-stop-progress">
          {{ simulationRun?.canonical.processId === null ? '进程已退出，正在保存运行数据…' : '正在停止仿真…' }}
        </span>
        <MissionConsoleLog
          v-if="APP_CONFIG.showMissionConsoleLog && realMissionMode && sourceState === 'SCENE' && !otherSceneRun && simulationRun?.runId && (simulationRun.canonical.processId !== null || simulationRun.startedAt)"
          :run-id="simulationRun.runId"
          :running="simulationStatus === 'RUNNING'"
        />
      </template>
      <template #status>
        <WsConnectionIndicator
          :simulation-active="simulationStatus === 'RUNNING' || simulationStatus === 'PAUSED'"
          :diagnostic-run-id="sourceState === 'SCENE' && missionPositionSource ? simulationRun?.runId : undefined"
          :read-diagnostics="readSituationDiagnostics"
        />
      </template>
    </SimulationToolbar>
    <div v-if="combinedPlayback" class="parameter-reference" data-testid="file-parameter-reference">
      <label>项目参考场景（可选）
        <el-select v-model="referenceScenarioId" clearable filterable aria-label="项目参考场景" :placeholder="simulationRun?.configLocked ? '本次关联已固定，见结束后的报表' : '不关联项目场景'" style="width: 240px" :disabled="simulationPending || simulationRun?.configLocked" :loading="referenceScenarios.listState === 'LOADING'" @visible-change="visible => { if (visible) void referenceScenarios.loadScenes() }">
          <el-option v-for="scene in referenceScenarios.scenes" :key="scene.config.scenario.id" :value="scene.config.scenario.id" :label="`${scene.config.scenario.name} · ${scene.config.scenario.id}`" />
        </el-select>
      </label>
      <span>仅用于报表参考，不代表实际运行配置。</span>
      <p v-if="referenceScenarios.listState === 'ERROR'" role="alert">{{ referenceScenarios.listMessage }}</p>
    </div>
    <details v-if="latestEngineRejection" :key="latestEngineRejection.message" open class="engine-rejection-detail" data-testid="engine-rejection-detail">
      <summary>最近一次引擎数据拒收</summary>
      <pre tabindex="0" aria-label="引擎数据拒收详情">{{ latestEngineRejection.message }}</pre>
    </details>
    </div>

    <div
      class="situation-page__workspace"
      :class="{
        'situation-empty-map': !hasMapData,
        'situation-page__workspace--scene-collapsed': sceneSummaryCollapsed,
        'situation-page__workspace--summary-decisions': activeTab === 'decisions' && !sceneSummaryCollapsed,
        'situation-page__workspace--telemetry-collapsed': telemetryPanelCollapsed,
      }"
    >
      <aside
        v-if="hasMapData"
        class="scene-summary"
        :class="{
          'is-collapsed': sceneSummaryCollapsed,
          'scene-summary--decisions': activeTab === 'decisions',
        }"
        aria-label="场景配置"
        :data-collapsed="sceneSummaryCollapsed"
      >
      <strong class="node-jammer-count">{{ selectedScene ? `${savedNodeGroups[0]!.platforms.length} / ${BUSINESS_NODE_CAPACITY}` : initialSnapshot ? `${fileNodes.length} 个` : `${situationMetrics?.businessNodeCount} / ${BUSINESS_NODE_CAPACITY}` }}</strong>
        <button
          type="button"
          class="floating-panel__toggle floating-panel__toggle--left"
          data-testid="toggle-scene-summary"
          :aria-expanded="!sceneSummaryCollapsed"
          :aria-label="sceneSummaryCollapsed ? '展开场景配置' : '折叠场景配置'"
          @click="toggleSceneSummary"
        ><span aria-hidden="true">{{ sceneSummaryCollapsed ? '›' : '‹' }}</span></button>
        <div class="panel-heading">
          <div><strong>场景配置</strong></div>
          <router-link v-if="canVisitMenu(useAuthStore().principal, '/scenarios')" to="/scenarios">进入场景配置</router-link>
        </div>

        <div class="scene-summary__tabs" role="tablist" aria-label="场景摘要分类">
          <button
            v-for="tab in summaryTabs"
            :key="tab.key"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.key"
            :class="{ active: activeTab === tab.key }"
            @click="activeTab = tab.key"
          ><span>{{ tab.label }}</span><i v-if="tab.key === 'decisions' && hasDecisionAlertDot" class="telemetry-tab-dot" aria-hidden="true" /></button>
        </div>

        <div
          class="scene-summary__content"
          :class="{ 'scene-summary__content--decisions': activeTab === 'decisions' }"
          :aria-label="`${summaryTabs.find((tab) => tab.key === activeTab)?.label}摘要`"
        >
          <div v-if="activeTab === 'decisions'" class="scene-summary__decisions" data-testid="scene-summary-decisions">
            <EngineFramePanel
              v-if="runtimeQualityStore.engineFrame"
              section="decisions"
              :ber-thresholds="selectedScene?.config.linkSettings?.linkCalc"
              :node-platforms="mapNodes"
              :source-label="engineSourceLabel"
              :active-switch-key="selectedDecisionSwitch ? selectedDecisionSwitchKey : null"
              interactive-switches
              @select-switch="handleSelectDecisionSwitch"
            />
            <RuntimeLinkDecisionPanel
              v-else-if="runtimeQualityStore.snapshot?.data.links.length || runtimeQualityStore.decisionEvents.length"
              :statuses="runtimeStatusMap"
              :candidates="runtimeQualityStore.routeCandidates"
              :decisions="runtimeQualityStore.routeDecisions"
              :events="runtimeQualityStore.decisionEvents"
            />
            <p v-else class="summary-empty-caption" data-testid="decisions-empty">暂无选路判定与切换明细，启动仿真后将在此展示候选路径与切换记录。</p>
          </div>
          <template v-else-if="selectedScene">
            <template v-if="activeTab === 'nodes'">
              <div v-for="group in savedNodeGroups" :key="group.title" class="summary-group">
                <h3>{{ group.title }} · {{ group.platforms.length }} 个</h3>
                <ul>
                  <li v-for="(platform, index) in group.platforms" :key="platform.id">
                    <button type="button" class="summary-focus-button" :data-testid="`focus-node-${platform.id}`"
                      :aria-label="`在地图中定位${summaryNodeName(platform, index)}`" :aria-pressed="selectedNodeId === platform.id" @click="focusNodeOnMap(platform.id)">
                      <span>{{ summaryNodeName(platform, index) }}</span><small>{{ summaryNodeSublabel(platform, savedNodeSublabels) }}</small>
                    </button>
                  </li>
                </ul>
              </div>
            </template>
            <div v-else-if="activeTab === 'links'" class="summary-group">
              <ul>
                <li v-for="link in selectedScene.config.links" :key="link.id">
                  <button type="button" class="summary-focus-button" :data-testid="`focus-link-${link.id}`"
                    :aria-label="`在地图中定位${formatLinkTypeLabel(link.type, link.type === 'DATALINK' ? (link.band ?? 'C') : undefined)} ${savedLinkRouteLabel(link)}`" @click="focusLinkOnMap(link.id)">
                    <span>{{ savedLinkRouteLabel(link) }}</span><small>{{ formatLinkTypeLabel(link.type, link.type === 'DATALINK' ? (link.band ?? 'C') : undefined) }} · {{ link.direction === 'FORWARD' ? '前向' : '返向' }}</small>
                  </button>
                </li>
              </ul>
            </div>
            <div v-else-if="activeTab === 'interference'" class="summary-group">
              <ul>
                <li v-for="jammer in selectedScene.config.jammers" :key="jammer.id">
                  <button type="button" class="summary-focus-button" :data-testid="`focus-interference-${jammer.id}`"
                    :aria-label="`在地图中定位干扰设备${jammer.id}`" @click="focusInterferenceOnMap(jammer.id, jammer.platformId)">
                    <span>{{ jammerTypeLabel(jammer.id, jammer.platformId) }}</span><small>暂无数据</small>
                  </button>
                </li>
              </ul>
            </div>
          </template>
          <template v-else-if="activeTab === 'nodes'">
            <div class="summary-group">
              <h3>信息节点 · {{ initialSnapshot?.nodes.length ?? situationMetrics?.businessNodeCount }} 个</h3>
              <ul>
                <li v-for="(platform, index) in displayedBusinessPlatforms" :key="platform.platformId">
                  <button
                    type="button"
                    class="summary-focus-button"
                    :data-testid="`focus-node-${platform.platformId}`"
                    :aria-label="`在地图中定位${summaryNodeName(platform, index)}`"
                    :aria-pressed="selectedNodeId === platform.platformId"
                    @click="focusNodeOnMap(platform.platformId)"
                  >
                    <span>{{ summaryNodeName(platform, index) }}</span><small>{{ summaryNodeSublabel(platform, liveNodeSublabels) }}</small>
                  </button>
                </li>
              </ul>
            </div>
            <div v-if="!initialSnapshot" class="summary-group">
              <h3>支撑实体</h3>
              <ul>
                <li v-for="(platform, index) in supportingPlatforms" :key="platform.platformId">
                  <button
                    type="button"
                    class="summary-focus-button"
                    :data-testid="`focus-node-${platform.platformId}`"
                    :aria-label="`在地图中定位${summaryNodeName(platform, index)}`"
                    @click="focusNodeOnMap(platform.platformId)"
                  >
                    <span>{{ summaryNodeName(platform, index) }}</span><small>{{ summaryNodeSublabel(platform, liveNodeSublabels) }}</small>
                  </button>
                </li>
              </ul>
            </div>
          </template>

          <div v-else-if="activeTab === 'links'" class="summary-group">
            <template v-if="sourceState === 'FILE'">
              <ul v-if="fileLinksForSummary.length">
                <li v-for="link in fileLinksForSummary" :key="link.linkId">
                  <button
                    type="button"
                    class="summary-focus-button"
                    :data-testid="`focus-link-${link.linkId}`"
                    :aria-label="`在地图中定位${link.typeLabel} ${link.sourceName}至${link.destinationName}`"
                    @click="focusLinkOnMap(link.linkId)"
                  >
                    <span>{{ link.sourceName }} → {{ link.destinationName }}</span>
                    <small>{{ link.typeLabel }}</small>
                  </button>
                </li>
              </ul>
              <p v-else class="summary-empty-caption">暂无文件链路数据</p>
            </template>
            <ul v-else>
              <li v-for="link in situationLinks" :key="link.linkId">
                <button
                  type="button"
                  class="summary-focus-button"
                  :data-testid="`focus-link-${link.linkId}`"
                  :aria-label="`在地图中定位${LINK_TYPE_LABELS[link.type]} ${link.sourceName}至${link.destinationName}`"
                  @click="focusLinkOnMap(link.linkId)"
                >
                  <span>{{ link.sourceName }} → {{ link.destinationName }}</span><small>{{ LINK_TYPE_LABELS[link.type] }}</small>
                </button>
              </li>
            </ul>
          </div>

          <div v-else-if="activeTab === 'interference'" class="summary-group">
            <ul v-if="displayedJammers.length">
              <li v-for="jammer in displayedJammers" :key="jammer.jammerId">
                <button
                  type="button"
                  class="summary-focus-button"
                  :data-testid="`focus-interference-${jammer.jammerId}`"
                  :aria-label="`在地图中定位${jammerTypeLabel(jammer.jammerId, jammer.platformId)}`"
                  @click="focusInterferenceOnMap(jammer.jammerId, jammer.platformId)"
                >
                  <span>{{ jammerTypeLabel(jammer.jammerId, jammer.platformId) }}</span>
                  <small>{{ jammer.active === null ? '暂无数据' : jammer.active ? '活动' : '待机' }} · {{ jammer.power }} W</small>
                </button>
              </li>
            </ul>
            <p v-else class="summary-empty-caption">暂无干扰设备数据</p>
          </div>
        </div>

      </aside>

      <main class="situation-center" data-testid="situation-center" :aria-label="!hasMapData ? '无业务数据的态势底图' : undefined">
        <OfflineSituationMap
          :data-testid="selectedScene ? 'saved-scene-preview' : undefined"
          :source-key="!hasMapData ? 'empty' : selectedScene ? `${selectedScene.config.scenario.id}:${selectedScene.revision}` : initialSnapshot?.sha256 ?? frame?.runId"
          :frame="hasMapData ? frame : null"
          :engine-frame="hasMapData && !showInitialSceneMap ? runtimeQualityStore.engineFrame : null"
          :viewport-key="selectedScene ? `${auth.principal?.userId}:${selectedScene.config.scenario.id}:${selectedScene.revision}` : undefined"
          :trail-source-key="showInitialSceneMap ? '' : `${simulationRun?.runId ?? ''}:${simulationRun?.startedAt ?? ''}:${missionPositions?.positions?.generation ?? ''}`"
          :position-replay="sourceState === 'FILE' && ownsFilePlayback && !fileSourceMismatch ? filePlayback.localSnapshot : null"
          :initial-nodes="mapNodes"
          :configured-links="mapConfiguredLinks"
          :focus-links="mapFocusLinks"
          :configured-scenario="selectedScene?.config"
          :configured-link-statuses="mapConfiguredLinkStatuses"
          :configured-link-switches="engineSwitchMap"
          :latest-switch="runtimeQualityStore.engineSwitches.at(-1)"
          :recent-switches="runtimeQualityStore.engineSwitches"
          :configured-jammers="selectedScene?.config.jammers"
          :configured-environment="selectedScene?.config.scenario.environment"
          :link-calc-thresholds="selectedScene?.config.linkSettings?.linkCalc"
          :live-message-flows="hasMapData && sourceState === 'SCENE' && !showInitialSceneMap ? (liveMessageState?.lanes ?? []) : []"
          :live-flow-playing="sourceState === 'SCENE' && simulationRun?.uiStatus === 'RUNNING' && !pausedMission && !stopPending"
          :live-flow-key="missionMessageSource ?? ''"
          :file-links="hasMapData && sourceState === 'FILE' ? fileLinks : []"
          :file-message-links="hasMapData && sourceState === 'FILE' ? fileMessageLinks : []"
          :file-device-events="hasMapData && sourceState === 'FILE' ? initialSnapshot?.deviceEvents : []"
          :file-time="fileTime"
          :file-playing="sourceState === 'FILE' && (combinedPlayback ? displayMoving : fileStatus === 'RUNNING')"
          :file-speed="filePlayback.speed"
          :file-seek-revision="fileSeekRevision"
          :links="hasMapData ? mapLiveLinks : []"
          select-nearby-links
          separate-link-directions
          :selected-node-id="hasMapData ? selectedNodeId : ''"
          :focus-target="hasMapData ? mapFocusTarget : null"
          @select-node="selectedNodeId = $event"
          @select-link="openLinkDetails"
          @select-configured-link="openConfiguredLinkDetails"
          @fullscreen-change="mapFullscreen = $event"
        >
          <template #topbar>
            <MetricPanel v-if="hasMapData && situationMetrics" :metrics="situationMetrics" />
          </template>
          <template #engine-source>
            <span v-if="!activeEngineFrameRun" class="offline-map__engine-source" role="status" data-testid="engine-map-source">历史数据</span>
          </template>
        </OfflineSituationMap>
      </main>

      <aside
        v-if="hasMapData"
        class="telemetry-panel"
        :class="{ 'is-collapsed': telemetryPanelCollapsed }"
        aria-label="链路、干扰与事件"
        :data-collapsed="telemetryPanelCollapsed"
      >
        <button
          type="button"
          class="floating-panel__toggle floating-panel__toggle--right"
          data-testid="toggle-telemetry-panel"
          :aria-expanded="!telemetryPanelCollapsed"
          :aria-label="telemetryPanelCollapsed ? '展开链路、干扰与事件' : '折叠链路、干扰与事件'"
          @click="toggleTelemetryPanel"
        ><span aria-hidden="true">{{ telemetryPanelCollapsed ? '‹' : '›' }}</span></button>
        <el-tabs v-model="telemetryTab" class="telemetry-tabs">
          <el-tab-pane label="链路状态" name="status" class="telemetry-status-pane">
        <section class="telemetry-section telemetry-section--links" :data-frame-id="frame?.frameId">
          <div class="panel-heading">
            <div><strong>全链路状态</strong></div>
          </div>
          <div class="link-table-wrap">
            <table class="link-table" :class="{ 'link-table--quality': MAP_CONFIG.showLinkQualityColumns }">
              <thead><tr><th>链路</th><th>体制</th><th v-if="MAP_CONFIG.showLinkQualityColumns">SNR</th><th v-if="MAP_CONFIG.showLinkQualityColumns">误码率(BER)</th><th>状态</th></tr></thead>
              <tbody>
                <tr
                  v-for="link in displayedStatusLinks"
                  :key="link.linkId"
                  tabindex="0"
                  role="button"
                  :data-link-id="link.linkId"
                  title="单击定位链路，双击查看详情"
                  :class="{ 'is-exception': link.status === 'DOWN', 'is-switch-before': engineSwitchMap.get(link.linkId) === 'BEFORE', 'is-switch-after': engineSwitchMap.get(link.linkId) === 'AFTER', 'is-switch-both': engineSwitchMap.get(link.linkId) === 'BOTH' }"
                  @click="handleLinkRowClick(link)"
                  @dblclick="handleLinkRowDblClick(link)"
                  @keydown.enter="handleLinkRowDblClick(link)"
                >
                  <td><strong>{{ link.relayName ? `${link.sourceName}→${link.relayName}→${link.destinationName}` : `${link.sourceName}→${link.destinationName}` }}</strong><small v-if="link.dynamic">引擎动态路由</small><small v-if="engineSwitchMap.get(link.linkId)">最近一次切换：{{ engineSwitchMap.get(link.linkId) === 'BEFORE' ? '前' : engineSwitchMap.get(link.linkId) === 'AFTER' ? '后' : '前后' }}路径</small></td>
                  <td>{{ link.file ? (link.type === 'DATALINK' ? '数传' : (FILE_COMMUNICATION_LABELS[link.type as keyof typeof FILE_COMMUNICATION_LABELS] ?? link.type).replace('通信', '')) : (link.type === 'DATALINK' ? '数传' : LINK_TYPE_LABELS[link.type].replace('链路', '')) }}</td>
                  <td v-if="MAP_CONFIG.showLinkQualityColumns">{{ link.live ? link.live.snrDb.toFixed(2) : link.file ? '--' : '暂无数据' }}</td>
                  <td v-if="MAP_CONFIG.showLinkQualityColumns">{{ link.live ? formatBer(link.live.ber) : link.file ? '--' : '暂无数据' }}</td>
                  <td>
                    <LinkStateBadge :status="link.status" :title="link.title"
                      :data-runtime-link-status="link.live ? undefined : link.status" :data-status="link.file?.status"
                      :data-canonical-status="link.live?.canonicalStatus" :data-threshold-version="link.live?.thresholdVersion" />
                  </td>
                </tr>
              </tbody>
            </table>
            <el-empty v-if="displayedLinks.length === 0" :description="sourceState === 'FILE' ? '当前时刻暂无通信关联' : '暂无链路数据'" :image-size="48" />
          </div>
        </section>

        <section class="telemetry-section telemetry-section--events">
          <div class="panel-heading">
            <div><strong>同帧事件</strong></div>
            <span class="panel-heading__more">累计 {{ runtimeQualityStore.engineFrame ? `${runtimeQualityStore.engineEvents.length} 条` : allDisplayedEvents.length ? `${allDisplayedEvents.length} 条` : '暂无数据' }}</span>
          </div>
          <div class="telemetry-section__body">
            <EngineFramePanel v-if="runtimeQualityStore.engineFrame" section="events" :source-label="engineSourceLabel" />
            <ol v-if="allDisplayedEvents.length && (combinedPlayback || !runtimeQualityStore.engineFrame)" class="event-list">
              <li v-for="event in allDisplayedEvents" :key="event.eventId">
                <div><time>{{ formatSimulationTime(event.time) }}</time><strong>{{ event.displayType }}</strong></div>
                <p>{{ event.description }}</p><small>{{ event.eventId }}{{ event.frameId ? ` · ${event.frameId}` : '' }}</small>
              </li>
            </ol>
            <el-empty v-if="!runtimeQualityStore.engineFrame && !allDisplayedEvents.length" class="telemetry-empty-state" description="暂无数据" :image-size="48" />
            <p v-if="latestEngineSwitchTopic" class="panel-caption" data-testid="engine-switch-topic-status">切换数据更新：帧 {{ latestEngineSwitchTopic.sourceFrameId }} · {{ latestEngineSwitchTopic.switches.length }} 条切换</p>
          </div>
        </section>
          </el-tab-pane>
          <el-tab-pane label="干扰侦测" name="jammers" class="telemetry-jammers-pane">
        <section class="telemetry-section telemetry-section--jammer">
          <div class="panel-heading">
            <div><strong>干扰 / 侦测设备</strong></div>
            <div class="panel-heading__actions">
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
              <span class="panel-heading__more">{{ runtimeQualityStore.engineFrame ? `${runtimeQualityStore.engineFrame.jammers.length} 台` : sourceState === 'FILE' ? (displayedJammers.length ? `${displayedJammers.length} 台` : '暂无数据') : `${displayedJammers.length} 台` }}</span>
            </div>
          </div>
          <div class="telemetry-section__body">
            <EngineFramePanel v-if="runtimeQualityStore.engineFrame" section="jammers" :source-label="engineSourceLabel" hide-power-unit-toggle />
            <div v-else-if="displayedJammers.length" class="jammer-list">
              <p v-if="selectedScene" class="panel-caption">已保存配置；暂无当前运行数据</p>
              <p v-else-if="sourceState === 'FILE'" class="panel-caption">文件设备启停与干扰请求请在地图节点详情查看</p>
              <article v-for="jammer in displayedJammers" :key="jammer.jammerId" :class="{ active: jammer.active }">
                <div><strong>{{ jammerTypeLabel(jammer.jammerId, jammer.platformId) }}</strong><span>{{ jammer.active === null ? '暂无数据' : jammer.active ? '活动' : '待机' }}</span></div>
                <small>搭载平台：{{ jammer.platformName }} · {{ jammer.platformId }}</small>
                <dl>
                  <div><dt>功率</dt><dd>{{ formatSituationJammerPower(jammer.power) }}</dd></div>
                  <div><dt>频率</dt><dd>{{ jammer.frequency }} MHz</dd></div>
                  <div><dt>带宽</dt><dd>{{ jammer.bandwidth }} MHz</dd></div>
                </dl>
                <div v-if="!selectedScene" class="power-bar"><i :style="{ width: `${Math.min(jammer.power, 100)}%` }"></i></div>
              </article>
            </div>
            <el-empty v-else class="telemetry-empty-state" :description="initialSnapshot?.deviceEvents?.length ? '文件设备启停与干扰请求请在地图节点详情查看' : '暂无数据'" :image-size="48" />
            <p v-if="latestEngineJammerTopic" class="panel-caption" data-testid="engine-jammer-topic-status">干扰数据更新：帧 {{ latestEngineJammerTopic.sourceFrameId }} · {{ latestEngineJammerTopic.jammers.length }} 台设备 · {{ latestEngineJammerTopic.events.length }} 条事件</p>
            <p v-if="detectionEvent && !runtimeQualityStore.engineFrame" class="detection-state">
              {{ detectionEvent.sensorId }} {{ detectionEvent.detected === false ? '未发现' : '已发现' }} {{ detectionEvent.targetPlatformId }} · 发现概率 {{ (detectionEvent.detectionProbability * 100).toFixed(0) }}%
            </p>
          </div>
        </section>
          </el-tab-pane>
          <el-tab-pane label="质量指标" name="quality" lazy class="telemetry-quality-pane">
            <div v-if="qualityDownloadFiles.length || !runtimeQualityStore.engineFrame" class="quality-import-bar">
              <el-dropdown v-if="qualityDownloadFiles.length" trigger="click">
                <el-button size="small" data-testid="quality-download-button">下载规范文件</el-button>
                <template #dropdown><el-dropdown-menu><el-dropdown-item v-for="item in qualityDownloadFiles" :key="item.name" :disabled="!item.enabled" @click="downloadQualityFile(item.name)">{{ item.name }}{{ item.enabled ? '' : '（缺少源数据）' }}</el-dropdown-item></el-dropdown-menu></template>
              </el-dropdown>
              <span v-if="!runtimeQualityStore.engineFrame && qualitySourceLabel" data-testid="quality-source">{{ qualitySourceLabel }}</span>
              <span v-else-if="!runtimeQualityStore.engineFrame">{{ qualityLoadMessage || '暂无当前运行质量数据。' }}</span>
            </div>
            <div v-if="runtimeQualityStore.state === 'ERROR'" class="runtime-quality-feedback" role="alert" data-testid="runtime-quality-error">
              <p v-for="(issue, index) in runtimeQualityStore.errors" :key="index">{{ issue.code }} · {{ issue.fieldPath }}：{{ issue.message }}</p>
            </div>
            <EngineFramePanel v-if="runtimeQualityStore.engineFrame" section="quality" :ber-thresholds="selectedScene?.config.linkSettings?.linkCalc" :source-label="engineSourceLabel" :selected-link-id="selectedLinkId" :links="combinedPlayback ? fileLinks : undefined" :node-platforms="mapNodes" />
            <QualityMetricPanel v-else
              :links="qualityLinks"
              :nodes="[...new Set(displayedLinks.flatMap(link => [link.sourceName, link.destinationName]))]"
              :node-platforms="frame?.platforms ?? mapNodes"
              :source-key="qualitySourceKey"
              :selected-link-id="selectedLinkId"
            />
            <section v-if="runtimeQualityStore.importedSwitchEvents.length" class="quality-source-events" aria-label="导入质量文件中的切换事件">
              <strong>导入文件记录的切换事件</strong><span>仅展示文件明确记录，未将本机选路判定标为实际执行。</span>
              <ol>
                <li v-for="item in runtimeQualityStore.importedSwitchEvents" :key="item.eventId">{{ formatSimulationTime(item.time) }} · {{ item.oldLinkId }} → {{ item.newLinkId }} · {{ item.decision }}</li>
              </ol>
            </section>
          </el-tab-pane>
        </el-tabs>
      </aside>
      <div v-if="!hasMapData" class="telemetry-empty" role="status" aria-label="态势数据加载状态" aria-live="polite">
        <strong>{{ sourceState === 'LOADING' || telemetryCapabilityState === 'LOADING' || telemetryCapabilityState === 'VALIDATING' ? '正在加载态势遥测' : '暂无可用态势遥测' }}</strong>
        <p>{{ sourceState === 'MOCK' ? telemetryFeedback : sourceMessage }}</p>
        <el-button v-if="sourceState === 'ERROR' || sourceState === 'EMPTY' || telemetryCapabilityState === 'ERROR'" link type="primary" @click="retryTelemetry">重新加载</el-button>
      </div>
    </div>

    <footer v-if="frame" class="situation-footer" :data-frame-id="frame.frameId">
      <span><i class="footer-dot"></i>{{ connectionLabel }}</span>
      <span class="situation-footer__sequence">帧序号 {{ frame.sequence }}</span>
      <span data-testid="frame-freshness">最大数据年龄 {{ maximumLinkAgeMs }} ms · {{ frameFreshnessLabel }}</span>
    </footer>
    <footer v-else-if="!selectedScene && sourceState === 'FILE' && initialSnapshot" class="situation-footer">
      <span>来源：{{ initialSnapshot.fileName }}</span>
      <span>{{ fileTimeLabel(fileTime) }} · 节点 {{ fileNodes.length }} 个 · 点击左侧节点可定位</span>
    </footer>
    <footer v-else-if="remoteEngineMode" class="situation-footer" role="status">
      <span>{{ simulationRun?.configLocked ? '远端数据接收会话' : '远端接收未开启或已结束' }} · 发送方执行状态未确认</span>
      <span>仅显示场景中的节点位置，暂无实时位置。</span>
    </footer>
    <footer v-else-if="missionPositionSource" class="situation-footer" role="status">
      <span>本次仿真位置</span>
      <span>{{ missionPositionMessage || '正在读取本次位置数据。' }}</span>
    </footer>

    <LinkQualityDialog v-model="linkDialogVisible" :old-path-quality="selectedOldPathQuality" :link="selectedLink" :configured-link="selectedConfiguredLink" :directions="linkDetailDirections" :file-link="selectedFileLink" :runtime-quality="selectedRuntimeQuality" :engine-segments="selectedEngineSegments" :engine-frame="runtimeQualityStore.engineFrame" :run-ports="runPortSettings" :engine-source-label="engineSourceLabel" :node-positions="linkFramePositions" :platforms="selectedScene?.config.platforms ?? []" @select-direction="selectLinkDetailDirection" />
  </section>
</template>

<style scoped>
.toolbar-timeline {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 22rem;
  max-width: 38rem;
  width: clamp(22rem, 28vw, 38rem);
  margin-left: 8px;
}

.toolbar-timeline__time {
  color: var(--console-text-muted);
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 12px;
  white-space: nowrap;
}

.toolbar-timeline :deep(.el-slider) {
  --el-slider-main-bg-color: var(--console-cyan, #42d8ff);
  --el-slider-runway-bg-color: #16283c;
  --el-slider-stop-bg-color: #27435f;
  flex: 1;
  min-width: 12rem;
}

@media (max-width: 1400px) {
  .toolbar-timeline {
    min-width: 16rem;
    max-width: 26rem;
    width: clamp(16rem, 22vw, 26rem);
  }
}

.toolbar-timeline--progress {
  min-width: 16rem;
  max-width: 30rem;
  width: clamp(16rem, 22vw, 30rem);
}

.simulation-progress-bar {
  flex: 1;
  min-width: 8rem;
}

.simulation-progress-bar :deep(.el-progress-bar__outer) {
  background: #16283c;
}

.situation-page {
  display: grid;
  width: 100%;
  height: 100%;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: hidden;
  border: 1px solid var(--console-border);
  border-radius: var(--console-radius);
  color: var(--console-text);
  background: var(--console-bg-elevated);
  box-shadow: var(--console-shadow);
}
.situation-page--map-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 1500;
  width: 100vw;
  height: 100dvh;
  border: 0;
  border-radius: 0;
}
/* 全屏时让地图占满工作区，只保留顶部控制栏；播放/暂停/停止仍可见。 */
.situation-page--map-fullscreen .scene-summary,
.situation-page--map-fullscreen .telemetry-panel {
  display: none;
}
.situation-page--map-fullscreen .situation-page__workspace {
  --scene-panel-clearance: 0.75rem;
  --telemetry-panel-clearance: 0.75rem;
}
.situation-page__semantic-title { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.engine-rejection-detail { min-width: 0; margin: 0 .7rem .5rem; padding: .5rem .65rem; border: 1px solid var(--console-border); border-radius: 4px; font-size: 12px; }
.engine-rejection-detail summary { cursor: pointer; color: var(--console-danger); }
.engine-rejection-detail pre { max-height: 10rem; margin: .5rem 0 0; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 Consolas, "Microsoft YaHei", monospace; }
.situation-empty-map { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
.telemetry-empty { display: flex; align-items: center; flex-wrap: wrap; gap: .35rem .75rem; min-width: 0; padding: .4rem .75rem; border-top: 1px solid var(--console-border); background: var(--console-bg-elevated); color: var(--console-text-muted); font-size: 12px; }
.telemetry-empty strong { flex-shrink: 0; color: var(--console-text); }
.telemetry-empty p { flex: 1; min-width: 0; margin: 0; overflow-wrap: anywhere; }
.telemetry-empty .el-button { flex-shrink: 0; }
.situation-page__workspace {
  --scene-panel-clearance: 17.5rem;
  --telemetry-panel-clearance: 24rem;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.scene-summary, .telemetry-panel { position: absolute; z-index: 1100; top: .75rem; bottom: .75rem; min-width: 0; min-height: 0; overflow: hidden; border: 1px solid var(--console-border); border-radius: 8px; background: rgba(8,25,39,.96); box-shadow: var(--console-shadow); transition: width .18s ease; }
.scene-summary { left: .75rem; display: grid; width: 16rem; grid-template-rows: auto auto minmax(0, 1fr); }
.scene-summary--decisions { width: 22.5rem; }
.situation-page__workspace--summary-decisions { --scene-panel-clearance: 24rem; }
.telemetry-panel { right: .75rem; display: flex; flex-direction: column; width: 22.5rem; border-color: #1e3448; background: #0f1f30; }
.telemetry-tabs { flex: 1; min-width: 0; min-height: 0; }
.telemetry-tabs :deep(.el-tabs__header) { flex: 0 0 auto; margin: 0; padding: 0 .65rem 0 2.45rem; }
.telemetry-tabs :deep(.el-tabs__item) { padding: 0 8px; font-size: 13px; }
.telemetry-tabs :deep(.el-tabs__item.is-top:nth-child(2)) { padding-left: 0; }
.telemetry-tabs :deep(.el-tabs__item.is-top:last-child) { padding-right: 0; }
.telemetry-tabs :deep(.el-tabs__content) { min-height: 0; overflow: hidden; }
.telemetry-status-pane { display: grid; height: 100%; min-height: 0; grid-template-rows: minmax(0, 1.45fr) minmax(0, 1fr); }
.telemetry-jammers-pane { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; }
.telemetry-jammers-pane > .telemetry-section--jammer { flex: 1; min-height: 0; border-bottom: 0; }
.telemetry-quality-pane { display: flex; flex-direction: column; height: 100%; min-height: 0; padding: .65rem; box-sizing: border-box; overflow: hidden; }
.telemetry-quality-pane > .engine-evidence, .telemetry-quality-pane .quality-metric-panel { flex: 1; min-height: 0; height: auto; }
.telemetry-tab-dot { display: inline-block; width: 6px; height: 6px; margin-left: 5px; border-radius: 50%; background: #f5b942; vertical-align: middle; box-shadow: 0 0 6px rgba(245, 185, 66, .65); }
.quality-import-bar { display: flex; flex-wrap: wrap; flex: 0 0 auto; align-items: center; gap: .5rem; margin-bottom: .5rem; min-width: 0; font-size: var(--console-font-size-min); color: var(--console-text-muted); overflow-wrap: anywhere; }
.quality-import-bar > span { flex: 1 1 8rem; min-width: 0; }
.quality-source-events { flex: 0 1 auto; max-height: 7rem; overflow: auto; margin-top: .5rem; font-size: var(--console-font-size-min); color: var(--console-text-muted); }
.quality-source-events strong, .quality-source-events span { display: block; }
.quality-source-events ol { margin: .3rem 0 0; padding-left: 1.2rem; }
.runtime-quality-feedback { flex: 0 1 auto; max-height: 30%; overflow: auto; overflow-wrap: anywhere; font-size: var(--console-font-size-min); color: var(--console-danger); }
.runtime-quality-feedback p { margin: 0 0 .4rem; }
.floating-panel__toggle { position: absolute; z-index: 2; top: .3rem; display: grid; width: 1.75rem; height: 1.75rem; place-items: center; padding: 0; border: 1px solid var(--console-border-strong); border-radius: 5px; color: var(--console-cyan); background: rgba(7,21,34,.96); font-size: 1.1rem; line-height: 1; cursor: pointer; }
.floating-panel__toggle--left { right: .35rem; }
.floating-panel__toggle--right { left: .35rem; }
.scene-summary > .panel-heading { padding-right: 2.65rem; }
.scene-summary.is-collapsed > :not(.floating-panel__toggle), .telemetry-panel.is-collapsed > :not(.floating-panel__toggle) { display: none; }
.scene-summary.is-collapsed .floating-panel__toggle, .telemetry-panel.is-collapsed .floating-panel__toggle { top: 0; right: auto; left: 0; font-size: 1.5rem; font-weight: 700; text-shadow: 0 0 2px #06111d, 0 0 5px #06111d; }
.panel-heading { display: flex; min-height: 2.25rem; align-items: center; justify-content: space-between; gap: .5rem; padding: .4rem .65rem; border-bottom: 1px solid var(--console-border); background: rgba(16,40,58,.72); }
.panel-heading>div { display: flex; min-width: 0; align-items: center; gap: .45rem; }
.panel-heading strong { font-size: .76rem; }
.panel-heading span, .panel-heading small, .panel-heading a { color: var(--console-text-muted); font-size: var(--console-font-size-min); }
.panel-heading a { color: var(--console-cyan); text-decoration: none; }
.telemetry-panel .panel-heading { min-height: 2.35rem; padding: .55rem .85rem; border-bottom-color: #1e3448; color: #e8f0f8; background: transparent; }
.telemetry-panel .panel-heading strong { color: #e8f0f8; font-size: 13px; }
.telemetry-panel .panel-heading__more { color: #4fd6ff; font-size: 12px; font-weight: 400; }
.telemetry-panel .panel-heading__actions { display: flex; align-items: center; gap: .6rem; flex-shrink: 0; }
.telemetry-panel .panel-heading .el-button { height: auto; padding: 0; font-size: 12px; }
.scene-summary__tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.45fr); margin: .5rem .6rem 0; border: 1px solid var(--console-border); border-radius: 5px; overflow: hidden; }
.scene-summary__tabs button { display: inline-flex; min-height: 1.75rem; align-items: center; justify-content: center; padding: 0 4px; border: 0; border-right: 1px solid var(--console-border); color: var(--console-text-muted); background: var(--console-bg-elevated); font-size: var(--console-font-size-min); white-space: nowrap; cursor: pointer; }
.scene-summary__tabs button:last-child { border-right: 0; }
.scene-summary__tabs button.active { color: var(--console-cyan); background: rgba(66,216,255,.1); }
.scene-summary__content { min-height: 0; overflow-y: auto; padding: .5rem .6rem; }
.scene-summary__content--decisions { padding: .55rem .65rem; }
.scene-summary__decisions { min-width: 0; }
.summary-empty-caption { margin: 0; padding: .6rem .85rem; color: var(--console-text-muted); font-size: var(--console-font-size-min); }
.summary-group + .summary-group { margin-top: .55rem; }
.summary-group h3 { margin: 0 0 .3rem; color: var(--console-text-muted); font-size: var(--console-font-size-min); font-weight: 600; }
.summary-group ul, .event-list { display: grid; gap: .28rem; margin: 0; padding: 0; list-style: none; }
.summary-group li { border-left: 2px solid var(--console-border-strong); background: rgba(16,40,58,.48); }
.summary-focus-button { display: grid; width: 100%; gap: .12rem; padding: .38rem .45rem; border: 0; color: var(--console-text); background: transparent; font: inherit; font-size: var(--console-font-size-min); text-align: left; cursor: pointer; }
.summary-focus-button:hover { background: rgba(66,216,255,.08); }
.summary-focus-button[aria-pressed="true"] { box-shadow: inset 2px 0 #f5b942; background: rgba(245,185,66,.1); }
.scene-summary__tabs button:disabled { opacity: .45; cursor: not-allowed; }
.summary-focus-button:focus-visible { outline: 1px solid var(--console-cyan); outline-offset: -1px; background: rgba(66,216,255,.1); }
.summary-group li small { color: var(--console-text-muted); font-family: Consolas,monospace; font-size: var(--console-font-size-min); }
.situation-center { position: relative; display: grid; width: 100%; height: 100%; min-width: 0; min-height: 0; grid-template-rows: minmax(0,1fr); }
.situation-center :deep(.offline-map__layer-status) { display: flex; flex: 0 0 100%; flex-wrap: wrap; justify-content: flex-end; gap: .25rem; }
.offline-map__engine-source { color: var(--console-text-muted); font-size: var(--console-font-size-min); }
.telemetry-section { min-height: 0; overflow: hidden; border-bottom: 1px solid #1e3448; }
.telemetry-section:last-child { border-bottom: 0; }
.telemetry-section--links, .telemetry-section--jammer, .telemetry-section--events { display: grid; grid-template-rows: auto minmax(0,1fr); }
.telemetry-section__body { min-width: 0; min-height: 0; overflow: auto; scrollbar-gutter: stable; overflow-wrap: anywhere; }
.telemetry-section__body > .engine-evidence { padding: .4rem .75rem; }
.telemetry-section__body > .panel-caption { margin: 0; padding: .4rem .85rem; color: #829db3; font-size: 12px; }
.telemetry-section__body > .event-list { margin: 0; }
.telemetry-empty-state { min-height: 0; overflow-y: auto; padding: .5rem; }
.telemetry-empty-state :deep(.el-empty__description) { margin-top: .6rem; }
.telemetry-empty-state :deep(.el-empty__description p) { color: #829db3; font-size: 12px; line-height: 1.5; text-align: center; }
.jammer-list > .panel-caption { margin: 0; padding: .6rem .85rem; color: #829db3; font-size: 12px; }
.link-table-wrap, .event-list, .jammer-list { min-height: 0; overflow-y: auto; }
.link-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.link-table th { position: sticky; z-index: 1; top: 0; padding: .45rem .5rem; color: #8fb6d9; background: #102a40; font-size: 12px; font-weight: 600; text-align: left; }
.link-table th:nth-child(1) { width: 58%; }
.link-table th:nth-child(2) { width: 20%; }
.link-table th:last-child { width: 22%; }
.link-table--quality th:nth-child(1) { width: 36%; }
.link-table--quality th:nth-child(2) { width: 16%; }
.link-table--quality th:nth-child(3), .link-table--quality th:nth-child(4) { width: 14%; }
.link-table--quality th:last-child { width: 20%; }
.link-table td { padding: .4rem .5rem; border-bottom: 1px solid #16283c; color: #a8bfd4; font-family: Consolas,"Microsoft YaHei",monospace; font-size: 12px; cursor: pointer; }
.link-table tr.is-exception td { color: #ff7b7b; background: #3a1620; }
.link-table tr.is-switch-before td { box-shadow: inset 3px 0 #f5b942; }
.link-table tr.is-switch-after td { box-shadow: inset 3px 0 #4bd9f2; }
.link-table tr.is-switch-both td { box-shadow: inset 3px 0 #b58cff; }
.link-table tr:hover td, .link-table tr:focus td { background: #16283c; }
.link-table tr.is-exception:hover td, .link-table tr.is-exception:focus td { background: #4a1b27; }
.link-table td strong { display: block; white-space: normal; overflow-wrap: anywhere; }
.link-table td small { display: block; margin-top: .2rem; color: #829db3; font-size: 11px; }
.jammer-list { display: block; padding: 0; }
.jammer-unit-switch :deep(.el-radio-button__inner) { padding: 2px 8px; font-size: 11px; line-height: 1.3; }
.jammer-list article { padding: .6rem .85rem; border-bottom: 1px solid #1e3448; color: #a8bfd4; background: transparent; }
.jammer-list article>div:first-child { display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: .45rem; }
.jammer-list article>div:first-child::before { width: .55rem; height: .55rem; border-radius: 50%; background: #6b8299; content: ""; }
.jammer-list article.active>div:first-child::before { background: #ff5b5b; box-shadow: 0 0 6px rgba(255,91,91,.65); }
.jammer-list article strong { color: #e8f0f8; font-size: 12px; }
.jammer-list article span { color: #8fb6d9; font-size: 12px; }
.jammer-list article>small { display: block; margin-top: .35rem; color: #6b8299; font-size: 12px; }
.jammer-list article.active span { color: #ff7b7b; }
.jammer-list dl { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: .5rem; margin: .5rem 0; }
.jammer-list dt { color: #6b8299; font-size: 12px; }
.jammer-list dd { margin: .1rem 0 0; color: #a8bfd4; font-family: Consolas,monospace; font-size: 12px; font-variant-numeric: tabular-nums; }
.power-bar { height: .35rem; overflow: hidden; border-radius: 999px; background: #16283c; }
.power-bar i { display: block; height: 100%; border-radius: inherit; background: #ff5b5b; }
.detection-state { margin: 0; padding: .5rem .85rem; border-top: 1px solid #1e3448; color: #ff7b7b; font-size: 12px; }
.event-list { display: block; padding: .5rem .85rem; }
.event-list li { padding: .4rem 0; border-bottom: 1px dashed #16283c; background: transparent; }
.event-list li:last-child { border-bottom: 0; }
.event-list li>div { display: flex; justify-content: space-between; gap: .5rem; }
.event-list time { color: #4fd6ff; font-family: Consolas,monospace; font-size: 12px; }
.event-list small { color: #6b8299; font-family: Consolas,monospace; font-size: 12px; }
.event-list strong { color: #ffb84d; font-size: 12px; }
.event-list p { margin: .2rem 0; color: #a8bfd4; font-size: 12px; line-height: 1.5; }
.situation-footer { display: flex; min-height: 2rem; align-items: center; gap: 1rem; padding: .35rem .7rem; border-top: 1px solid var(--console-border); color: var(--console-text-muted); background: #06131f; font-family: Consolas,"Microsoft YaHei",monospace; font-size: var(--console-font-size-min); white-space: nowrap; }
.situation-footer span:first-child { display: inline-flex; align-items: center; gap: .3rem; }
.footer-dot { width: .42rem; height: .42rem; border-radius: 50%; background: var(--console-text-dim); }
.scene-summary .node-jammer-count{ position: absolute;  top:9px; left:62px; color: var(--console-cyan); font-size: var(--console-font-size-min);}
@media (max-width: 1500px) {
  .situation-page__workspace { --scene-panel-clearance: 15.5rem; --telemetry-panel-clearance: 21.5rem; }
  .situation-page__workspace--summary-decisions { --scene-panel-clearance: 21.5rem; }
  .scene-summary { width: 14rem; }
  .scene-summary--decisions { width: 20rem; }
  .telemetry-panel { width: 20rem; }
  .situation-footer { gap: .65rem; }
}
@media (max-width: 1100px) {
  .situation-page__workspace { --scene-panel-clearance: 13.5rem; --telemetry-panel-clearance: 19.5rem; }
  .situation-page__workspace--summary-decisions { --scene-panel-clearance: 19.5rem; }
  .scene-summary { width: 12rem; }
  .scene-summary--decisions { width: 18rem; }
  .telemetry-panel { width: 18rem; }
  .situation-footer__sequence { display: none; }
}
.situation-page__workspace--scene-collapsed { --scene-panel-clearance: 3.25rem; --legend-clearance: .75rem; }
.situation-page__workspace--telemetry-collapsed { --telemetry-panel-clearance: 3.25rem; --view-controls-clearance: .75rem; }
.situation-page__workspace.situation-empty-map { --legend-clearance: .75rem; --view-controls-clearance: .75rem; }
.scene-summary.is-collapsed, .telemetry-panel.is-collapsed { bottom: auto; width: 1.75rem; height: 1.75rem; overflow: visible; border-color: transparent; background: transparent; box-shadow: none; }
@media (max-width: 760px) {
  .situation-page { height: auto; min-height: 38rem; }
}
.parameter-reference { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 8px 12px; font-size: 12px; }
</style>
