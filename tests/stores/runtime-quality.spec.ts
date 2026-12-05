import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import engineSample from '../fixtures/engine-frame/params_check.json'
import newEngineSample from '../fixtures/engine-frame/websocket-new/fream_chenge2.json'
import { adaptEngineFrameSnapshot } from '../../src/features/data-exchange/engine-frame-snapshot'
import { RuntimeLinkDecisionTracker } from '../../src/features/data-exchange/runtime-link-decisions'
import type { Principal, SimulationRun } from '../../src/contracts/domain-models'
import { useAuthStore } from '../../src/stores/auth'
import { useRuntimeQualityStore, type RuntimeQualityBinding, type RuntimeQualityScope } from '../../src/stores/runtime-quality'
import { useSimulationStore } from '../../src/stores/simulation'

const OPERATOR: Principal = { userId: 'USR-OPERATOR', username: 'operator', role: 'OPERATOR', permissions: ['BUSINESS_READ', 'SIMULATION_CONTROL'] }
const scope = (): RuntimeQualityScope => ({ taskId: 'TASK-001', runId: 'RUN-001', scenarioId: 'SCN-001', revision: 1, startedAt: '2026-10-31T01:00:00Z' })
const binding = (): RuntimeQualityBinding => ({
  linkId: 'L-001', sourceLinkId: 'source-link-001', sourcePlatformId: 'UAV-001', destinationPlatformId: 'SAT-001', sourcePortId: 'comm_l001_src', destinationPortId: 'comm_l001_dst',
})

function sourceCalc(overrides: Record<string, unknown> = {}) {
  const bind = binding()
  return {
    links: [{ link_id: bind.sourceLinkId, tx_platform: bind.sourcePlatformId, rx_platform: bind.destinationPlatformId, tx_port: bind.sourcePortId, rx_port: bind.destinationPortId, distance_km: 12.5,
      losses: { free_space_db: 12, sea_multipath_db: 0, atmospheric_db: 1, cloud_rain_db: 0, jamming_loss_db: 2, total_composite_db: 15 },
      quality: { ber: 1e-6, gxb_db: 3, rx_power_dbw: -100, input_trace: { data_rate_bps: 1e6 }, error_msg: '' },
    }], ...overrides,
  }
}

function importedDataset(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: '1.0', scope: scope(),
    source: { kind: 'FILE_IMPORT', fileName: 'quality.json', sha256: 'a'.repeat(64), importedAt: '2026-10-31T01:02:00Z', frameIdKind: 'PROVIDED' },
    expectedStepS: 1,
    samples: [{
      time: 5, frameId: 7, linkId: 'L-001', sourcePlatform: 'UAV-001', destPlatform: 'SAT-001', linkType: 'SAT',
      frequency: 2200, bandwidth: 40, distance: 12_500, txPower: 10, txAntennaGain: 2, rxAntennaGain: 3,
      pathLoss: 102, jammingPower: -89, receivedPower: -70, snr: 12, modulation: 'QPSK', ber: 1e-6,
      linkStatus: 'UP', berThreshold: 1e-5, dataRate: 1, jsrDb: 8, interferenceActive: true,
    }],
    switchEvents: [],
    ...overrides,
  }
}

function prepare(activeScope = scope()) {
  const auth = useAuthStore()
  const simulation = useSimulationStore()
  auth.$patch({ principal: structuredClone(OPERATOR), role: OPERATOR.role, permissions: [...OPERATOR.permissions], runtimeMode: 'LOCAL' })
  simulation.$patch({
    run: { taskId: activeScope.taskId, runId: activeScope.runId, scenarioId: activeScope.scenarioId, startedAt: activeScope.startedAt } as SimulationRun,
    selectedScene: { config: { scenario: { id: activeScope.scenarioId }, links: [{ id: 'L-001' }] }, revision: activeScope.revision } as any,
  })
  const store = useRuntimeQualityStore()
  const activationEpoch = store.activate(activeScope, ['L-001'])
  expect(store.bindLinks(activationEpoch, [binding()])).toBe(true)
  return store
}

describe('运行质量 Store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('旧链路缺报时保留最后一次有效质量及原帧时刻，新的引擎轮次清空旧值', () => {
    const store = prepare()
    const base = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    const segment = { ...base.links[0]!, linkIds: ['L-001'], status: 'DOWN' as const, error: null }
    const measured = { ...base, frameId: 5, simulationTime: 5, links: [segment] }
    expect(store.acceptEngineFrame(store.epoch, measured)).toBe(true)
    expect(store.acceptEngineFrame(store.epoch, { ...measured, frameId: 6, simulationTime: 6, links: [] })).toBe(true)
    expect(store.engineConfiguredStatuses.has('L-001')).toBe(false)
    expect(store.lastReportedQuality.get('L-001')).toMatchObject({ status: 'DOWN', frameId: 5, simulationTime: 5, ber: segment.quality.ber })
    expect(store.lastReportedSegments.get('L-001')).toMatchObject({ frameId: 5, simulationTime: 5 })
    expect(store.lastReportedSegments.get('L-001')?.segments[0]?.quality.ber).toBe(segment.quality.ber)
    expect(store.acceptEngineFrame(store.epoch, { ...measured, engineEpoch: base.engineEpoch + 1, frameId: 0, simulationTime: 0, links: [] })).toBe(true)
    expect(store.lastReportedQuality.size).toBe(0)
    expect(store.lastReportedSegments.size).toBe(0)
  })

  it('切出当帧已无旧链路段时，切换记录仍冻结切换前最后一帧的旧链路完整段级快照', () => {
    const store = prepare()
    const base = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    const oldSeg = {
      ...base.links[0]!,
      linkId: 'seg-old',
      linkIds: ['L-001'],
      sourcePlatformId: 'TX',
      sourcePort: 'old_port',
      targetPlatformId: 'RX',
      targetPort: 'old_port',
      status: 'DOWN' as const,
      error: null,
      quality: { ...base.links[0]!.quality, gxbDb: -10.5, ber: 0.028 },
    }
    const newSeg = {
      ...oldSeg,
      linkId: 'seg-new',
      linkIds: ['L-002'],
      sourcePort: 'new_port',
      targetPort: 'new_port',
      status: 'UP' as const,
      quality: { ...base.links[0]!.quality, gxbDb: 12.5, ber: 0 },
    }
    expect(store.acceptEngineFrame(store.epoch, {
      ...base,
      frameId: 10,
      simulationTime: 10,
      links: [oldSeg],
      routing: { switches: [], alarms: [] },
    })).toBe(true)
    expect(store.acceptEngineFrame(store.epoch, {
      ...base,
      frameId: 11,
      simulationTime: 11,
      links: [newSeg],
      routing: {
        switches: [{
          pathId: 'P-NEW',
          oldPathId: 'P-OLD',
          direction: 'FORWARD',
          sourceName: 'TX',
          sourcePlatformId: 'TX',
          targetName: 'RX',
          targetPlatformId: 'RX',
          transTypes: [],
          oldNodes: [
            { platformId: 'TX', platformName: 'TX', inPort: null, outPort: 'old_port' },
            { platformId: 'RX', platformName: 'RX', inPort: 'old_port', outPort: null },
          ],
          nodes: [
            { platformId: 'TX', platformName: 'TX', inPort: null, outPort: 'new_port' },
            { platformId: 'RX', platformName: 'RX', inPort: 'new_port', outPort: null },
          ],
          reasons: [{ linkId: 'seg-old', reasons: ['ber_switch'] }],
        }],
        alarms: [],
      },
    })).toBe(true)

    const sw = store.engineSwitches.at(-1)!
    expect(sw.beforeSnapshots?.['L-001']?.frameId).toBe(10)
    expect(sw.beforeSnapshots?.['L-001']?.segments[0]?.quality).toMatchObject({ gxbDb: -10.5, ber: 0.028 })
    expect(sw.resolution?.beforeHopStatuses).toEqual({ 'TX->RX': 'DOWN' })
  })

  it('只有整条热链质量的帧也有数据，下一帧缺项时清空热链质量', () => {
    const store = prepare()
    const frame = adaptEngineFrameSnapshot({ frame_id: 5, link_calc: {
      links: [],
      path_quality: [{ path_id: 'PATH-1', rate_bps: 2356 }],
    } }).data!
    expect(store.acceptEngineFrame(store.epoch, { ...frame, runId: scope().runId })).toBe(true)
    expect(store.state).toBe('SUCCESS')
    expect(store.engineFrame?.pathQuality).toEqual([
      { pathId: 'PATH-1', gxbDb: null, ber: null, marginDb: null, delayMs: null, rateBps: 2356 },
    ])
    const oldFrame = adaptEngineFrameSnapshot({ frame_id: 10, link_calc: { links: [] } }).data!
    expect(store.acceptEngineFrame(store.epoch, { ...oldFrame, runId: scope().runId })).toBe(true)
    expect(store.state).toBe('EMPTY')
    expect(store.engineFrame?.pathQuality).toBeUndefined()
  })

  it('本机位置与链路按共同时间推进，保留缓存帧事件，解除限时后收齐末帧', () => {
    const store = prepare()
    const base = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    store.setPresentationTimes([1])
    for (let i = 1; i <= 8; i++) expect(store.acceptEngineFrame(store.epoch, { ...base, frameId: i / 4, simulationTime: i / 4,
      events: [{ type: 'TEST', pathId: String(i), uavNames: [], jammerNames: [], uavIds: [], jammerIds: [] }] })).toBe(true)
    expect(store.engineFrame?.simulationTime).toBe(1)
    expect(store.engineEvents).toHaveLength(4)
    store.setPresentationTimes([1, 3])
    expect(store.engineFrame?.simulationTime).toBe(1)
    store.setPresentationTimes([1, 1.75])
    expect(store.engineFrame?.simulationTime).toBe(1.75)
    expect(store.engineEvents).toHaveLength(7)
    store.setPresentationTimes(null)
    expect(store.engineFrame?.simulationTime).toBe(2)
    expect(store.engineEvents.map(item => item.event.pathId)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
  })

  it('暂停冻结展示并有界缓存，恢复只接受新帧，切换运行不会带回暂停期间旧数据', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(100)
    const store = prepare()
    const frame = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId, frameId: 5 }
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(true)
    expect(store.engineFrameReceivedAt).toBe(100)
    store.setPresentationPaused(true)
    now.mockReturnValue(200)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: 10 })).toBe(true)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: 10 })).toBe(false)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: 15, runId: 'RUN-OTHER' })).toBe(false)
    expect(store.engineFrame?.frameId).toBe(5)
    now.mockReturnValue(20_000)
    store.setPresentationPaused(false)
    expect(store.engineFrame?.frameId).toBe(10)
    expect(store.engineFrameReceivedAt).toBe(200)
    store.setPresentationPaused(true)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: 15 })).toBe(true)
    store.resetToSafeEmpty()
    store.setPresentationPaused(false)
    expect(store.engineFrame).toBeNull()
    expect(store.engineFrameReceivedAt).toBeNull()
    expect(store.engineEvents).toEqual([])
  })

  it('帧号对应的秒值直接用于展示，重复 JAM_ON 状态不生成额外事件或本机决策', () => {
    const store = prepare(), tracker = vi.spyOn(RuntimeLinkDecisionTracker.prototype, 'accept')
    const frame = { ...adaptEngineFrameSnapshot(newEngineSample).data!, runId: scope().runId }
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(true)
    expect(store.engineFrame?.simulationTime).toBe(375)
    expect(store.engineEvents).toHaveLength(2)
    const next = { ...frame, frameId: frame.frameId + 5, simulationTime: frame.simulationTime + 5, events: [] }
    expect(store.acceptEngineFrame(store.epoch, next)).toBe(true)
    expect(store.engineFrame?.jammers[0]?.actions[0]?.action).toBe('JAM_ON')
    expect(store.engineEvents).toHaveLength(2)
    expect(store.decisionEvents).toEqual([]); expect(tracker).not.toHaveBeenCalled()
    expect(store.acceptEngineFrame(store.epoch, next)).toBe(false)
    tracker.mockRestore()
  })

  it('引擎状态不经过本机判定，历史各限 200 条；重复帧、错运行和旧 epoch 不回写', () => {
    const store = prepare(), tracker = vi.spyOn(RuntimeLinkDecisionTracker.prototype, 'accept')
    const frame = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    frame.links[0]!.status = 'DOWN'
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(true)
    expect(store.source).toBe('ENGINE_FRAME'); expect(store.snapshot).toBeNull()
    expect(store.linkStatuses[0]).toMatchObject({ status: 'DOWN', source: 'ENGINE_FRAME' })
    expect(tracker).not.toHaveBeenCalled()
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(false)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: 0 })).toBe(false)
    expect(store.acceptEngineFrame(store.epoch, { ...frame, runId: 'RUN-OTHER', frameId: 9999 })).toBe(false)
    for (let i = 1; i < 105; i++) expect(store.acceptEngineFrame(store.epoch, { ...frame, frameId: frame.frameId + i })).toBe(true)
    expect(store.engineEvents).toHaveLength(200); expect(store.engineSwitches).toHaveLength(200); expect(store.engineAlarms).toHaveLength(200)
    const epoch = store.epoch; store.resetToSafeEmpty()
    expect(store.engineFrame).toBeNull(); expect(store.engineEvents).toEqual([]); expect(store.engineSwitches).toEqual([]); expect(store.engineAlarms).toEqual([])
    expect(store.acceptEngineFrame(epoch, { ...frame, frameId: 9999 })).toBe(false)
    tracker.mockRestore()
  })

  it('engineEpoch 增大时接受归零帧并清空旧事件、切换和告警；旧轮次及同轮倒序帧不回写', () => {
    const store = prepare(), frame = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(true)
    expect(store.engineEvents.length).toBeGreaterThan(0)
    expect(store.engineSwitches.length).toBeGreaterThan(0)
    expect(store.engineAlarms.length).toBeGreaterThan(0)
    const restarted = { ...frame, engineEpoch: 1, frameId: 0, simulationTime: 0, initRouting: null, events: [], routing: { switches: [], alarms: [] } }
    expect(store.acceptEngineFrame(store.epoch, restarted)).toBe(true)
    expect(store.engineFrame).toEqual(restarted)
    expect(store.engineEvents).toEqual([]); expect(store.engineSwitches).toEqual([]); expect(store.engineAlarms).toEqual([])
    const next = { ...frame, engineEpoch: 1, frameId: 2, simulationTime: 2, initRouting: null }
    expect(store.acceptEngineFrame(store.epoch, next)).toBe(true)
    expect(store.engineEvents).toHaveLength(frame.events.length)
    expect(store.engineSwitches).toHaveLength(frame.routing.switches.length)
    expect(store.engineAlarms).toHaveLength(frame.routing.alarms.length)
    const retained = { frame: store.engineFrame, events: store.engineEvents, switches: store.engineSwitches, alarms: store.engineAlarms }
    for (const stale of [{ ...frame, frameId: 9999 }, next, { ...next, frameId: 1 }, { ...next, engineEpoch: -1 }]) {
      expect(store.acceptEngineFrame(store.epoch, stale)).toBe(false)
      expect(store.engineFrame).toBe(retained.frame); expect(store.engineEvents).toBe(retained.events)
      expect(store.engineSwitches).toBe(retained.switches); expect(store.engineAlarms).toBe(retained.alarms)
    }
  })

  it('新运行与登出清理引擎帧及历史，同一运行可继续接收', () => {
    const store = prepare(), frame = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    expect(store.acceptEngineFrame(store.epoch, frame)).toBe(true)
    useSimulationStore().run!.runId = 'RUN-NEXT'
    expect(store.engineFrame).toBeNull(); expect(store.engineEvents).toEqual([])
    const next = { ...scope(), runId: 'RUN-NEXT' }; store.activate(next, ['L-001'])
    expect(store.acceptEngineFrame(store.epoch, { ...frame, runId: next.runId, frameId: 0 })).toBe(true)
    useAuthStore().principal = null
    expect(store.engineFrame).toBeNull(); expect(store.linkStatuses).toEqual([])
  })

  it('通过公开动作接收已绑定快照，并按源帧和源时刻隔离重复或过期帧', () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 10, simulationTime: 50 }, sourceCalc())).toBe(true)
    expect(store).toMatchObject({ state: 'SUCCESS', errors: [], snapshot: { frameId: 10, simulationTime: 50, data: { links: [{ quality: { snrDb: null, receivedPowerDbm: -70 } }] } } })
    const snapshot = store.snapshot
    expect(store.acceptFrame(epoch, { frameId: 10, simulationTime: 51 }, sourceCalc({ model_version: 'late' }))).toBe(false)
    expect(store.acceptFrame(epoch, { frameId: 11, simulationTime: 50 }, sourceCalc({ model_version: 'late' }))).toBe(false)
    expect(store.snapshot).toBe(snapshot)
    expect(store.acceptFrame(epoch, { frameId: 11, simulationTime: 51 }, sourceCalc({ model_version: 'new' }))).toBe(true)
    expect(store.snapshot?.data.modelVersion).toBe('new')
  })

  it('接收规范文件测量时不伪造端口，并保留文件给出的 SNR、干扰功率和帧号类型', () => {
    const store = prepare()
    expect(store.acceptDataset(store.epoch, importedDataset())).toBe(true)
    expect(store).toMatchObject({
      state: 'SUCCESS', importedDataset: { source: { kind: 'FILE_IMPORT', frameIdKind: 'PROVIDED' } },
      snapshot: { frameId: 7, simulationTime: 5, source: 'FILE_IMPORT', frameIdKind: 'PROVIDED', data: { links: [{
        linkId: 'L-001', sourcePortId: null, destinationPortId: null,
        quality: { snrDb: 12, interferencePowerDbm: -89, gxbDb: 8, inputTrace: { frequencyGHz: 2.2, bandwidthMHz: 40, eirpDbw: null } },
      }] } },
    })
    expect(store.acceptDataset(store.epoch, importedDataset({ source: { kind: 'FILE_IMPORT', fileName: 'quality.json', sha256: 'b'.repeat(64), importedAt: '2026-10-31T01:02:00Z', frameIdKind: 'IMPORT_SEQUENCE' } }))).toBe(true)
    expect(store.snapshot?.frameIdKind).toBe('IMPORT_SEQUENCE')
  })

  it('导入序号相邻但真实采样时间断档时不累计稳定帧，0.1 秒浮点误差仍连续', () => {
    const store = prepare()
    useSimulationStore().$patch({ selectedScene: { config: { scenario: { id: scope().scenarioId }, platforms: [], links: [{ id: 'L-001', type: 'SAT', direction: 'FORWARD' }] }, revision: scope().revision } as any })
    const base = importedDataset() as any
    const sample = base.samples[0]
    base.samples = [0, 100, 200].map((time, frameId) => ({ ...sample, time, frameId }))
    expect(store.acceptDataset(store.epoch, base)).toBe(true)
    expect(store.linkStatuses.find(item => item.linkId === 'L-001')?.stableFrames).toBe(1)

    const continuous = importedDataset({ expectedStepS: 0.1, source: { ...base.source, sha256: 'c'.repeat(64) } }) as any
    continuous.samples = [0, 0.1, 0.20000000001].map((time, frameId) => ({ ...sample, time, frameId }))
    expect(store.acceptDataset(store.epoch, continuous)).toBe(true)
    expect(store.linkStatuses.find(item => item.linkId === 'L-001')?.stableFrames).toBe(3)
  })

  it('运行时钟刷新不作废质量域，但认证或选中场景身份不匹配会拒绝激活', async () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 10, simulationTime: 50 }, sourceCalc())).toBe(true)
    useSimulationStore().$patch({ run: { ...(useSimulationStore().run as SimulationRun), canonical: { ...(useSimulationStore().run as SimulationRun).canonical, currentTime: 10 } } })
    await nextTick()
    expect(store.snapshot?.frameId).toBe(10)

    useSimulationStore().$patch({ selectedScene: { config: { scenario: { id: 'SCN-OTHER' } }, revision: 1 } as any })
    await nextTick()
    expect(store.scope).toBeNull()
    expect(store.activate(scope(), ['L-001'])).toBe(store.epoch)
    expect(store.scope).toBeNull()
  })

  it('只接受当前会话、运行及已保存场景对应的 scope', async () => {
    const store = prepare()
    const currentEpoch = store.epoch
    expect(store.activate({ ...scope(), taskId: 'TASK-OTHER' }, ['L-001'])).not.toBe(currentEpoch)
    expect(store.scope).toBeNull()
    const next = prepare()
    expect(next.acceptFrame(next.epoch - 1, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(false)
    useSimulationStore().$patch({ run: { ...(useSimulationStore().run as SimulationRun), taskId: 'TASK-OTHER' } })
    await nextTick()
    expect(next.snapshot).toBeNull()
    expect(next.acceptFrame(next.epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(false)
  })

  it('激活集合只能包含当前已保存场景链路，不能由调用方伪造', () => {
    const store = prepare()
    const rejectedEpoch = store.activate(scope(), ['L-NOT-IN-SCENE'])
    expect(store).toMatchObject({ scope: null, bindings: [], snapshot: null, state: 'EMPTY', epoch: rejectedEpoch })
    expect(store.bindLinks(rejectedEpoch, [{ ...binding(), linkId: 'L-NOT-IN-SCENE' }])).toBe(false)
  })

  it('认证主体、会话 epoch 或运行模式变化均使旧质量帧失效；同会话权限刷新保留结果', async () => {
    const store = prepare()
    const token = store.epoch
    expect(store.acceptFrame(token, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    useAuthStore().$patch({ permissions: ['BUSINESS_READ'] })
    await nextTick()
    expect(store.snapshot?.frameId).toBe(1)

    const auth = useAuthStore()
    auth.$patch({ requestEpoch: auth.requestEpoch + 1 })
    await nextTick()
    expect(store.scope).toBeNull()
    expect(store.acceptFrame(token, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(false)

    prepare()
    auth.$patch({ principal: { ...OPERATOR, userId: 'USR-OTHER' } })
    await nextTick()
    expect(store.scope).toBeNull()

    prepare()
    auth.$patch({ runtimeMode: 'MOCK' })
    await nextTick()
    expect(store.scope).toBeNull()
  })

  it('运行实例、场景修订和会话改变都会清空质量结果并淘汰旧 token', async () => {
    const store = prepare()
    const firstEpoch = store.epoch
    expect(store.acceptFrame(firstEpoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    useSimulationStore().$patch({ run: { ...(useSimulationStore().run as SimulationRun), startedAt: '2026-10-31T02:00:00Z' } })
    await nextTick()
    expect(store).toMatchObject({ scope: null, bindings: [], snapshot: null, state: 'EMPTY' })
    expect(store.acceptFrame(firstEpoch, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(false)

    const secondScope = { ...scope(), startedAt: '2026-10-31T02:00:00Z' }
    const activated = store.activate(secondScope, ['L-001'])
    expect(store.bindLinks(activated, [binding()])).toBe(true)
    expect(store.acceptFrame(store.epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    useSimulationStore().$patch({ selectedScene: { ...(useSimulationStore().selectedScene as any), revision: 2 } })
    await nextTick()
    expect(store.snapshot).toBeNull()

    const thirdScope = { ...secondScope, revision: 2 }
    const thirdEpoch = store.activate(thirdScope, ['L-001'])
    expect(store.bindLinks(thirdEpoch, [binding()])).toBe(true)
    expect(store.acceptFrame(store.epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    useAuthStore().resetToSafeEmpty()
    await nextTick()
    expect(store.scope).toBeNull()
    expect(store.acceptFrame(store.epoch - 1, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(false)
    useAuthStore().$patch({ principal: structuredClone(OPERATOR), role: OPERATOR.role, permissions: [...OPERATOR.permissions], runtimeMode: 'LOCAL' })
    await nextTick()
    expect(store.snapshot).toBeNull()
  })

  it('绑定只能来自当前保存场景，源身份和场景链路均不可重复；合法绑定变化淘汰旧帧', () => {
    const store = prepare()
    const oldEpoch = store.epoch
    expect(store.acceptFrame(oldEpoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    expect(store.bindLinks(oldEpoch, [{ ...binding(), linkId: 'L-OTHER' }])).toBe(false)
    expect(store.snapshot).not.toBeNull()
    expect(store.bindLinks(oldEpoch, [binding(), { ...binding(), linkId: 'L-001' }])).toBe(false)
    expect(store.bindLinks(oldEpoch, [{ ...binding(), linkId: 'L-001', sourcePortId: 'new_port' }])).toBe(true)
    expect(store.epoch).toBeGreaterThan(oldEpoch)
    expect(store.snapshot).toBeNull()
    expect(store.acceptFrame(oldEpoch, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(false)

    useSimulationStore().$patch({ selectedScene: { config: { scenario: { id: scope().scenarioId }, links: [{ id: 'L-001' }, { id: 'L-002' }] }, revision: scope().revision } as any })
    const twoLinkEpoch = store.activate(scope(), ['L-001', 'L-002'])
    expect(store.bindLinks(twoLinkEpoch, [binding(), { ...binding(), linkId: 'L-002' }])).toBe(false)
  })

  it('非法新帧与未绑定链路清除旧成功结果，下一有效帧可恢复', () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    expect(store.acceptFrame(epoch, { frameId: 2, simulationTime: 2 }, { links: 'invalid' })).toBe(false)
    expect(store).toMatchObject({ snapshot: null, state: 'ERROR', errors: [{ fieldPath: 'link_calc.links' }] })
    expect(store.acceptFrame(epoch, { frameId: 3, simulationTime: 3 }, { links: [{ ...sourceCalc().links[0], tx_port: 'unbound' }] })).toBe(false)
    expect(store.errors[0]).toMatchObject({ code: 'RUNTIME_QUALITY_UNBOUND_LINK', fieldPath: 'link_calc.links[0]' })
    expect(store.acceptFrame(epoch, { frameId: 4, simulationTime: 4 }, sourceCalc())).toBe(true)
    expect(store).toMatchObject({ state: 'SUCCESS', errors: [], snapshot: { frameId: 4 } })
  })

  it('较新非法帧保留处理水位，迟到的旧成功帧不能覆盖 ERROR', () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 10, simulationTime: 65.5 }, sourceCalc())).toBe(true)
    expect(store.acceptFrame(epoch, { frameId: 11, simulationTime: 66 }, { links: 'invalid' })).toBe(false)
    expect(store).toMatchObject({ state: 'ERROR', snapshot: null })
    expect(store.acceptFrame(epoch, { frameId: 10, simulationTime: 65.5 }, sourceCalc())).toBe(false)
    expect(store).toMatchObject({ state: 'ERROR', snapshot: null })
    expect(store.acceptFrame(epoch, { frameId: 12, simulationTime: 67 }, sourceCalc())).toBe(true)
  })

  it('合法空集合是 EMPTY 快照；非法元信息清除旧数据并保留定位错误', () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    expect(store.acceptFrame(epoch, { frameId: -1, simulationTime: 2 }, sourceCalc())).toBe(false)
    expect(store).toMatchObject({ state: 'ERROR', snapshot: null, errors: [{ code: 'RUNTIME_QUALITY_META_INVALID', fieldPath: 'meta' }] })
    expect(store.acceptFrame(epoch, { frameId: 2, simulationTime: 2 }, { links: [] })).toBe(true)
    expect(store).toMatchObject({ state: 'EMPTY', errors: [], snapshot: { frameId: 2, simulationTime: 2, data: { links: [] } } })
  })

  it('将已绑定质量身份映射到场景链路，维护本地状态但不把缺失的干扰功率伪造成前向选路结果', () => {
    const store = prepare()
    const scene = useSimulationStore().selectedScene as any
    scene.config.platforms = []
    scene.config.links = [{
      id: 'L-001', type: 'MICROWAVE', sourcePlatformId: 'UAV-001', targetPlatformId: 'SAT-001', enabled: true,
      frequency: 8200, bandwidth: 40, txPower: 20, antennaGain: { tx: 10, rx: 10 }, modulation: 'BPSK', berThreshold: 1e-5, dataRate: 1, direction: 'FORWARD',
    }]
    scene.config.linkSettings = {
      enabledSatellites: { TIANTONG: false, SHENTONG: false }, switchCooldownS: 0, switchStableChecks: 3,
      switchCooldownFrames: 0,
      minimumGxbDb: 6, maximumBer: 1e-5, minimumGxbImprovementDb: 3, minimumBerImprovementFactor: 10, minimumSpatialIsolationDb: 0,
    }
    const calc = () => {
      const result = sourceCalc()
      ;(result.links[0]!.quality as any).gxb_db = 9
      ;(result.links[0]!.quality as any).ber = 1e-7
      return result
    }
    for (const frameId of [1, 2, 3]) expect(store.acceptFrame(store.epoch, { frameId, simulationTime: frameId }, calc())).toBe(true)
    expect(store.linkStatuses).toMatchObject([{ linkId: 'L-001', status: 'UP', available: true }])
    expect(store.routeCandidates).toMatchObject([{ linkId: 'L-001', eligible: false, eliminationReason: 'INTERFERENCE_POWER_MISSING' }])
    expect(store.routeDecisions).toMatchObject([{ selectedLinkId: null, execution: 'LOCAL_DECISION' }])
    expect(store.decisionEvents).toEqual([])
  })

  it('同一 scope 和已保存链路集合保留结果；重置后不接受迟到帧', () => {
    const store = prepare()
    const epoch = store.epoch
    expect(store.acceptFrame(epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    expect(store.activate(scope(), ['L-001'])).toBe(epoch)
    expect(store.snapshot).not.toBeNull()
    store.resetToSafeEmpty()
    expect(store).toMatchObject({ scope: null, bindings: [], snapshot: null, errors: [], state: 'EMPTY' })
    expect(store.acceptFrame(epoch, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(false)
  })

  it('不同 Pinia 的质量域和 token 不互相污染', () => {
    const firstPinia = createPinia()
    setActivePinia(firstPinia)
    const first = prepare()
    expect(first.acceptFrame(first.epoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)

    const secondPinia = createPinia()
    setActivePinia(secondPinia)
    const second = prepare()
    expect(second.snapshot).toBeNull()
    expect(second.acceptFrame(second.epoch, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(true)

    setActivePinia(firstPinia)
    expect(first.snapshot?.frameId).toBe(1)
  })

  it('另一个 Pinia 活跃时，原实例的会话变化仍清空原实例，不能误读另一账号', () => {
    const firstPinia = createPinia()
    setActivePinia(firstPinia)
    const first = prepare()
    const firstAuth = useAuthStore()
    const oldEpoch = first.epoch
    expect(first.acceptFrame(oldEpoch, { frameId: 1, simulationTime: 1 }, sourceCalc())).toBe(true)
    setActivePinia(createPinia())
    const second = prepare()
    expect(second.acceptFrame(second.epoch, { frameId: 2, simulationTime: 2 }, sourceCalc())).toBe(true)
    firstAuth.$patch({ principal: { ...OPERATOR, userId: 'USR-OTHER' } })
    expect(first.snapshot).toBeNull()
    expect(first.scope).toBeNull()
    expect(second.snapshot?.frameId).toBe(2)
    expect(first.acceptFrame(oldEpoch, { frameId: 3, simulationTime: 3 }, sourceCalc())).toBe(false)
  })
})

describe('引擎切换前历史路由证据（整改10）', () => {
  beforeEach(() => setActivePinia(createPinia()))

  const node = (platformId: string, inPort: string, outPort: string) => ({ platformName: platformId, platformId, inPort, outPort })

  it('旧段只在事件前帧出现时，接收切换帧即冻结解析出切换前路线；事件帧提供切换后路线', () => {
    const store = prepare()
    const base = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    const segment = (linkId: string, linkIds: string[], sp: string, spPort: string, tp: string, tpPort: string) =>
      ({ ...base.links[0]!, linkId, linkIds, sourcePlatformId: sp, sourcePort: spPort, targetPlatformId: tp, targetPort: tpPort, error: null })
    const oldNodes = [node('N1', '', 'n1-out'), node('N2', 'n2-in', '')]
    const newNodes = [node('N1', '', 'n1-out'), node('N3', 'n3-in', '')]
    const switchRoute = { pathId: 'p2', direction: 'FORWARD', sourceName: 'N1', targetName: 'N3', sourcePlatformId: 'N1', targetPlatformId: 'N3',
      transTypes: [], nodes: newNodes, oldPathId: 'p1', oldNodes, reasons: [] }

    const f1 = { ...base, frameId: 5, simulationTime: 5, links: [segment('seg-old', ['L-OLD'], 'N1', 'n1-out', 'N2', 'n2-in')],
      routing: { switches: [], alarms: [] }, events: [], initRouting: null }
    expect(store.acceptEngineFrame(store.epoch, f1)).toBe(true)
    const f2 = { ...base, frameId: 6, simulationTime: 6, links: [segment('seg-new', ['L-NEW'], 'N1', 'n1-out', 'N3', 'n3-in')],
      routing: { switches: [switchRoute], alarms: [] }, events: [], initRouting: null }
    expect(store.acceptEngineFrame(store.epoch, f2)).toBe(true)

    const item = store.engineSwitches.at(-1)!
    expect(item.resolution).toMatchObject({ before: { linkIds: ['L-OLD'], resolvedHops: 1, totalHops: 1 }, after: { linkIds: ['L-NEW'], resolvedHops: 1, totalHops: 1 } })
    // 后续新帧到达不改变已冻结的旧切换解析。
    expect(store.acceptEngineFrame(store.epoch, { ...f2, frameId: 7, simulationTime: 7, links: [segment('seg-new2', ['L-NEW'], 'N1', 'n1-out', 'N3', 'n3-in')], routing: { switches: [], alarms: [] } })).toBe(true)
    expect(store.engineSwitches.at(-1)!.resolution).toEqual(item.resolution)
  })

  it('较新的歧义证据使旧唯一映射失效，切换前路线保持未解析', () => {
    const store = prepare()
    const base = { ...adaptEngineFrameSnapshot(engineSample).data!, runId: scope().runId }
    const segment = (linkId: string, linkIds: string[], sp: string, spPort: string, tp: string, tpPort: string) =>
      ({ ...base.links[0]!, linkId, linkIds, sourcePlatformId: sp, sourcePort: spPort, targetPlatformId: tp, targetPort: tpPort, error: null })
    const oldNodes = [node('N1', '', 'n1-out'), node('N2', 'n2-in', '')]
    const newNodes = [node('N1', '', 'n1-out'), node('N3', 'n3-in', '')]
    const switchRoute = { pathId: 'p2', direction: 'FORWARD', sourceName: 'N1', targetName: 'N3', sourcePlatformId: 'N1', targetPlatformId: 'N3',
      transTypes: [], nodes: newNodes, oldPathId: 'p1', oldNodes, reasons: [] }
    expect(store.acceptEngineFrame(store.epoch, { ...base, frameId: 5, simulationTime: 5,
      links: [segment('seg-old', ['L-OLD'], 'N1', 'n1-out', 'N2', 'n2-in')], routing: { switches: [], alarms: [] }, events: [], initRouting: null })).toBe(true)
    // 前一帧对同一跳出现歧义（两段同端口），必须使更早的唯一映射失效。
    expect(store.acceptEngineFrame(store.epoch, { ...base, frameId: 6, simulationTime: 6,
      links: [segment('a', ['L-A', 'L-B'], 'N1', 'n1-out', 'N2', 'n2-in'), segment('b', ['L-C'], 'N1', 'n1-out', 'N2', 'n2-in')],
      routing: { switches: [], alarms: [] }, events: [], initRouting: null })).toBe(true)
    expect(store.acceptEngineFrame(store.epoch, { ...base, frameId: 7, simulationTime: 7,
      links: [segment('seg-new', ['L-NEW'], 'N1', 'n1-out', 'N3', 'n3-in')], routing: { switches: [switchRoute], alarms: [] }, events: [], initRouting: null })).toBe(true)
    const item = store.engineSwitches.at(-1)!
    expect(item.resolution!.before).toMatchObject({ linkIds: [], resolvedHops: 0, totalHops: 1 })
    expect(item.resolution!.after).toMatchObject({ linkIds: ['L-NEW'], resolvedHops: 1 })
  })
})
