import { describe, expect, it } from 'vitest'
import type { EngineFrameSnapshot, EngineLinkSegment, Link, Platform, UiLinkStatus } from '../../src/contracts/domain-models'
import { createEngineLinkHoverLookup } from '../../src/features/situation/engine-link-hover'
import { appendUncoveredActiveRouteMapLinks, appendUncoveredEngineMapLinks, appendUncoveredLiveMessageMapLinks, resolveEngineFrameConfiguredLinks, selectVisibleMapLinks } from '../../src/features/situation/engine-link-statuses'
import {
  OUTAGE_LINK_RETENTION_FRAMES,
  resolveEngineSwitchHighlights,
  resolveMapSwitchStates,
  resolveRetainedOutageDetails,
  resolveRetainedOutageHopStatuses,
  resolveRetainedOutageStatuses,
  type EngineSwitchEntry,
} from '../../src/features/situation/engine-route-highlights'

function makeLink(id: string, sourcePlatformId: string, targetPlatformId: string, relayPlatformId: string | null = null): Link {
  return {
    id,
    type: 'MICROWAVE',
    sourcePlatformId,
    targetPlatformId,
    relayPlatformId,
    enabled: true,
    frequency: 15000,
    bandwidth: 20,
    txPower: 10,
    antennaGain: { tx: 15, rx: 15 },
    modulation: 'QPSK',
    berThreshold: 1e-5,
    dataRate: 20,
    direction: 'FORWARD',
  }
}

function makeSegment(overrides: Partial<EngineLinkSegment> & Pick<EngineLinkSegment, 'linkId' | 'linkIds' | 'sourcePlatformId' | 'targetPlatformId'>): EngineLinkSegment {
  return {
    sourceName: overrides.sourcePlatformId,
    sourcePort: 'port',
    targetName: overrides.targetPlatformId,
    targetPort: 'port',
    status: 'UP',
    engineStatus: 'NORMAL',
    error: null,
    distanceM: 1000,
    losses: { freeSpaceDb: 90, seaMultipathDb: 0, atmosphericDb: 0, cloudRainDb: 0, jammingDb: 0, totalDb: 90 },
    quality: { gxbDb: 14, ber: 1e-6, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 },
    inputTrace: { eirpDbw: 40, gtDbk: 0, dataRateMbps: 20, frequencyGHz: 15, jammers: [] },
    ...overrides,
  }
}

function makeFrame(links: EngineLinkSegment[]): EngineFrameSnapshot {
  return {
    kind: 'ENGINE_FRAME',
    runId: 'RUN-TEST',
    engineEpoch: 0,
    frameId: 5,
    simulationTime: 5,
    modelVersion: 'test',
    modulation: null,
    links,
    jammers: [],
    routing: { switches: [], alarms: [] },
    events: [],
    initRouting: null,
  }
}

describe('resolveEngineFrameConfiguredLinks', () => {
  it('分段按场景 BER 门限显示，保留引擎上报与更严重的故障', () => {
    const link = makeLink('L-1', 'A', 'B')
    const segment = makeSegment({ linkId: 'SEG-1', linkIds: [link.id], sourcePlatformId: 'A', targetPlatformId: 'B' })
    const frame = makeFrame([segment])
    const display = (thresholds?: { warningThreshold: number; emergencyThreshold: number }) =>
      resolveEngineFrameConfiguredLinks(frame, [link], thresholds).get(link.id)?.status

    expect(display()).toBe('DEGRADED') // BER 恰好为 1e-6。
    segment.quality.ber = 1e-5
    expect(display()).toBe('DOWN')
    const custom = { warningThreshold: 0.1, emergencyThreshold: 0.9 }
    expect(display(custom)).toBe('UP')
    segment.quality.ber = 0.1
    expect(display(custom)).toBe('DEGRADED')
    expect(display({ warningThreshold: 0.1, emergencyThreshold: 0.1 })).toBe('DOWN')
    segment.quality.ber = 0.9
    expect(display(custom)).toBe('DOWN')
    expect(segment.status).toBe('UP')
    segment.quality.ber = null
    expect(display()).toBe('UP')
    segment.status = 'DOWN'
    segment.quality.ber = 0
    expect(display()).toBe('DOWN')
    segment.status = 'UNKNOWN'
    expect(display()).toBeUndefined()
  })

  it('聚合正常/劣化/中断两跳中继且不伪造多跳数值，拒绝缺测与错误段', () => {
    const links = [
      makeLink('L-DEG', 'CMD', 'U1', 'RELAY'),
      makeLink('L-DOWN', 'CMD', 'U2', 'RELAY'),
      makeLink('L-UNK', 'CMD', 'U3', 'RELAY'),
      makeLink('L-ERR', 'CMD', 'U4', 'RELAY'),
    ]
    const secondHop = makeSegment({ linkId: 'H2-U2', linkIds: ['L-DOWN'], sourcePlatformId: 'RELAY', targetPlatformId: 'U2', status: 'UP', distanceM: null })
    secondHop.quality.ber = 1e-5
    const resolved = resolveEngineFrameConfiguredLinks(makeFrame([
      makeSegment({ linkId: 'TRUNK', linkIds: ['L-DEG', 'L-DOWN', 'L-UNK', 'L-ERR'], sourcePlatformId: 'CMD', targetPlatformId: 'RELAY', status: 'DEGRADED', distanceM: 2400 }),
      makeSegment({ linkId: 'H2-U1', linkIds: ['L-DEG'], sourcePlatformId: 'RELAY', targetPlatformId: 'U1', status: 'UP' }),
      secondHop,
      makeSegment({ linkId: 'H2-U3', linkIds: ['L-UNK'], sourcePlatformId: 'RELAY', targetPlatformId: 'U3', status: 'UNKNOWN' }),
      makeSegment({ linkId: 'H2-U4', linkIds: ['L-ERR'], sourcePlatformId: 'RELAY', targetPlatformId: 'U4', status: 'UP', error: 'missing_snr' }),
    ]), links)

    expect(resolved.get('L-DEG')).toMatchObject({ status: 'DEGRADED', relayBypassed: false, gxbDb: null, ber: null, receivedPowerDbm: null, distanceM: 3400 })
    expect(resolved.get('L-DOWN')).toMatchObject({ status: 'DOWN', relayBypassed: false, gxbDb: null, ber: null, receivedPowerDbm: null, distanceM: null })
    expect(resolved.has('L-UNK')).toBe(false)
    expect(resolved.has('L-ERR')).toBe(false)
  })

  it('在存在专属未分流单跳、同时存在两跳与直连或无中继多链共享时拒绝歧义绑定', () => {
    const links = [
      makeLink('L-CONFLICT', 'CMD', 'U1', 'RELAY'),
      makeLink('L-BOTH', 'CMD', 'U2', 'RELAY'),
      makeLink('L-DIRECT-SHARED', 'CMD', 'U1', null),
      makeLink('L-DIRECT-DUP', 'CMD', 'U2', null),
      makeLink('L-BYPASS-OK', 'CMD', 'U3', 'RELAY'),
    ]
    const resolved = resolveEngineFrameConfiguredLinks(makeFrame([
      makeSegment({ linkId: 'S1', linkIds: ['L-CONFLICT'], sourcePlatformId: 'CMD', targetPlatformId: 'RELAY', status: 'UP' }),
      makeSegment({ linkId: 'S2', linkIds: ['L-CONFLICT'], sourcePlatformId: 'CMD', targetPlatformId: 'U1', status: 'UP' }),
      makeSegment({ linkId: 'B-TRUNK', linkIds: ['L-BOTH', 'L-BYPASS-OK'], sourcePlatformId: 'CMD', targetPlatformId: 'RELAY', status: 'UP' }),
      makeSegment({ linkId: 'B-H2', linkIds: ['L-BOTH'], sourcePlatformId: 'RELAY', targetPlatformId: 'U2', status: 'UP' }),
      makeSegment({ linkId: 'B-DIR', linkIds: ['L-BOTH'], sourcePlatformId: 'CMD', targetPlatformId: 'U2', status: 'UP' }),
      makeSegment({ linkId: 'D-SH', linkIds: ['L-DIRECT-SHARED', 'OTHER'], sourcePlatformId: 'CMD', targetPlatformId: 'U1', status: 'UP' }),
      makeSegment({ linkId: 'D-1', linkIds: ['L-DIRECT-DUP'], sourcePlatformId: 'CMD', targetPlatformId: 'U2', status: 'UP' }),
      makeSegment({ linkId: 'D-2', linkIds: ['L-DIRECT-DUP'], sourcePlatformId: 'CMD', targetPlatformId: 'U2', status: 'UP' }),
      makeSegment({ linkId: 'BYP-OK', linkIds: ['L-BYPASS-OK'], sourcePlatformId: 'CMD', targetPlatformId: 'U3', status: 'DEGRADED' }),
    ]), links)

    expect(resolved.has('L-CONFLICT')).toBe(false)
    expect(resolved.has('L-BOTH')).toBe(false)
    expect(resolved.has('L-DIRECT-SHARED')).toBe(false)
    expect(resolved.has('L-DIRECT-DUP')).toBe(false)
    expect(resolved.get('L-BYPASS-OK')).toMatchObject({ status: 'DEGRADED', relayBypassed: true, gxbDb: 14, ber: 1e-6, receivedPowerDbm: -50, distanceM: 1000 })
  })

  it('受扰/误码切换切出旧链路后保留其 DOWN/DEGRADED 标红状态，超视距交接不滞留，切回后清除', () => {
    const makeSwitch = (frameId: number, t: number, target: string, beforeIds: string[], afterIds: string[], reasons: string[]): EngineSwitchEntry => ({
      frameId,
      simulationTime: t,
      route: {
        pathId: `P-${frameId}-${target}`,
        direction: 'FORWARD',
        sourceName: 'rear_comm_vehicle',
        targetName: target,
        sourcePlatformId: 'rear_comm_vehicle',
        targetPlatformId: target,
        transTypes: [],
        oldPathId: `OLD-${frameId}-${target}`,
        oldNodes: [],
        nodes: [],
        reasons: [{ linkId: null, reasons }],
      },
      resolution: {
        before: { linkIds: beforeIds, totalHops: beforeIds.length, resolvedHops: beforeIds.length },
        after: { linkIds: afterIds, totalHops: afterIds.length, resolvedHops: afterIds.length },
      },
    })

    const switches: EngineSwitchEntry[] = [
      // 1152s 超视距交接（bey_switch + ber_switch）：不保留旧 C 波段红线
      makeSwitch(1152, 1152, 'mission_uav_02', ['c_uav02'], ['sat_uav02'], ['bey_switch', 'ber_switch']),
      // 1202s 进入干扰圈导致卫星受扰中断（仅 ber_switch）切微波：两架机的卫星链路均应保持 DOWN 标红
      makeSwitch(1202, 1202, 'mission_uav_02', ['sat_uav02'], ['mw_uav02'], ['ber_switch']),
      makeSwitch(1202, 1202, 'mission_uav_03', ['sat_uav03'], ['mw_uav03'], ['ber_switch']),
    ]

    const frameAfterSwitch = { ...makeFrame([]), frameId: 1205, simulationTime: 1205 }
    const retained = resolveRetainedOutageStatuses(frameAfterSwitch, switches)
    expect(retained.has('c_uav02')).toBe(false)
    expect(retained.get('sat_uav02')).toBe('DOWN')
    expect(retained.get('sat_uav03')).toBe('DOWN')

    // 15 帧内多次切换的旧链路均在地图切换态中标为 BEFORE，且按帧数边界驻留（第 15 帧仍在，第 16 帧消失）
    const frameAt15 = { ...makeFrame([]), frameId: 1202 + OUTAGE_LINK_RETENTION_FRAMES, simulationTime: 1202 + OUTAGE_LINK_RETENTION_FRAMES * 2 }
    expect(resolveRetainedOutageStatuses(frameAt15, switches).get('sat_uav02')).toBe('DOWN')
    expect(resolveRetainedOutageStatuses(frameAt15, switches).get('sat_uav03')).toBe('DOWN')
    const mapSwitchesAt15 = resolveMapSwitchStates(frameAt15, switches)
    expect(mapSwitchesAt15.get('sat_uav02')).toBe('BEFORE')
    expect(mapSwitchesAt15.get('sat_uav03')).toBe('BEFORE')
    expect(mapSwitchesAt15.get('mw_uav03')).toBe('AFTER')

    const frameExitedWindow = { ...makeFrame([]), frameId: 1202 + OUTAGE_LINK_RETENTION_FRAMES + 1, simulationTime: 1202 + 5 }
    expect(resolveRetainedOutageStatuses(frameExitedWindow, switches).size).toBe(0)
    expect(resolveMapSwitchStates(frameExitedWindow, switches).has('sat_uav03')).toBe(false)

    // 即使干扰机仍在持续压制，超过 15 帧后旧红线也必须自动消失，不再无限驻留
    const activeJammerFrame: EngineFrameSnapshot = {
      ...makeFrame([]),
      frameId: 1260,
      simulationTime: 1260,
      jammers: [{
        name: 'jammer_station_01',
        platformId: 'jammer_station_01',
        detectStatus: 'DETECTED',
        deviceStatus: 'ON',
        powerW: 200,
        frequencyHz: 4.5e9,
        rangeM: 30000,
        detections: [],
        actions: [{ action: 'JAM_ON', targetName: 'mission_uav_03', targetPlatformId: 'mission_uav_03', mode: 'BARRAGE', engineMode: 'broadband', jamFreqHz: 4.5e9 }],
      }],
    }
    expect(resolveRetainedOutageStatuses(activeJammerFrame, switches).size).toBe(0)

    // 1300 帧 uav02 微波受扰切回卫星：sat_uav02 清除标红，仅刚切出的 mw_uav02 标红驻留 15 帧（1202 的 sat_uav03 已过期）
    const mwBeforeSeg = makeSegment({
      linkId: 'seg-mw-uav02',
      linkIds: ['mw_uav02'],
      sourcePlatformId: 'rear_comm_vehicle',
      targetPlatformId: 'mission_uav_02',
      status: 'DOWN',
      quality: { gxbDb: -9.5, ber: 0.031, marginDb: -5.2, rxPowerDbw: -115, rxPowerDbm: -85, delayMs: 4.2 },
      losses: { freeSpaceDb: 120, seaMultipathDb: null, atmosphericDb: null, cloudRainDb: null, jammingDb: 18.5, totalDb: 138.5 },
    })
    switches.push({
      ...makeSwitch(1300, 1300, 'mission_uav_02', ['mw_uav02'], ['sat_uav02'], ['ber_switch']),
      beforeSnapshots: {
        mw_uav02: { frameId: 1299, simulationTime: 1299, segments: [mwBeforeSeg] },
      },
    })
    const frameBack = { ...activeJammerFrame, frameId: 1305, simulationTime: 1305 }
    const retainedBack = resolveRetainedOutageStatuses(frameBack, switches)
    expect(retainedBack.has('sat_uav02')).toBe(false)
    expect(retainedBack.get('mw_uav02')).toBe('DOWN')
    expect(retainedBack.has('sat_uav03')).toBe(false)
    const detail = resolveRetainedOutageDetails(frameBack, switches).get('mw_uav02')
    expect(detail?.snapshot?.frameId).toBe(1299)
    expect(detail?.snapshot?.segments[0]?.quality.ber).toBe(0.031)
    expect(detail?.snapshot?.segments[0]?.losses.jammingDb).toBe(18.5)
  })

  it('补齐引擎帧中未被配置链路覆盖的动态路由段（如天通卫星连中继机），并避免与已覆盖跳段重复', () => {
    const platforms: Platform[] = [
      { id: 'rear_comm_vehicle', name: '后方指挥节点', type: 'REAR_COMMAND_NODE', category: 'ground', initialPosition: { longitude: 118.5, latitude: 24.8, altitude: 0 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'tiantong_sat', name: '天通卫星', type: 'COMMUNICATION_SATELLITE', satelliteType: 'TIANTONG', category: 'space', initialPosition: { longitude: 120, latitude: 0, altitude: 35786000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_01', name: '高空前出中继节点', type: 'FORWARD_RELAY_NODE', category: 'air', initialPosition: { longitude: 119.5, latitude: 24.7, altitude: 5000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_02', name: '任务无人机 02', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 120.2, latitude: 24.7, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_04', name: '任务无人机 04', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 120.1, latitude: 24.5, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
    ]
    const configuredLinks: Link[] = [
      { ...makeLink('sat_forward_04', 'rear_comm_vehicle', 'mission_uav_04', 'tiantong_sat'), type: 'SAT', direction: 'FORWARD' },
      { ...makeLink('sat_return_04', 'mission_uav_04', 'rear_comm_vehicle', 'tiantong_sat'), type: 'SAT', direction: 'REVERSE' },
      { ...makeLink('mw_forward_02', 'mission_uav_01', 'mission_uav_02', null), type: 'MICROWAVE', direction: 'FORWARD' },
    ]
    const frame = makeFrame([
      makeSegment({ linkId: 'seg-rear-sat', linkIds: ['sat_forward_04'], sourcePlatformId: 'rear_comm_vehicle', sourcePort: 'sat_link_a', targetPlatformId: 'tiantong_sat', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      makeSegment({ linkId: 'seg-sat-uav04', linkIds: ['sat_forward_04'], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'mission_uav_04', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      makeSegment({ linkId: 'seg-uav04-sat', linkIds: ['sat_return_04'], sourcePlatformId: 'mission_uav_04', sourcePort: 'sat_link', targetPlatformId: 'tiantong_sat', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      makeSegment({ linkId: 'seg-sat-rear-b', linkIds: ['sat_return_04'], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'rear_comm_vehicle', targetPort: 'sat_link_b', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      // 同向备用端口 sat_link_a：已被 sat_return_04 的 tiantong_sat->rear_comm_vehicle 覆盖，不应重复生成。
      makeSegment({ linkId: 'seg-sat-rear-a-dup', linkIds: [], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'rear_comm_vehicle', targetPort: 'sat_link_a', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      // 场景未配置但引擎已连通的天通卫星 -> 中继机段：应作为动态 SAT 链路补齐。
      makeSegment({ linkId: 'seg-sat-relay', linkIds: [], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'mission_uav_01', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      makeSegment({ linkId: 'seg-mw-02', linkIds: ['mw_forward_02'], sourcePlatformId: 'mission_uav_01', sourcePort: 'microwave_link', targetPlatformId: 'mission_uav_02', targetPort: 'microwave_link', status: 'UP', distanceM: 79000, quality: { gxbDb: 18, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
    ])

    const config = { platforms, linkSettings: undefined }
    const engineStatuses = resolveEngineFrameConfiguredLinks(frame, configuredLinks)
    const baseStatuses = new Map<string, UiLinkStatus>([...engineStatuses.entries()].map(([id, value]) => [id, value.status]))
    const hoverFor = createEngineLinkHoverLookup(frame)
    const visibleConfigured = selectVisibleMapLinks(config, configuredLinks, baseStatuses, engineStatuses, hoverFor)
    const merged = appendUncoveredEngineMapLinks(config, visibleConfigured, baseStatuses, frame, hoverFor)

    expect(merged.links.map(link => link.id)).toEqual(['sat_forward_04', 'sat_return_04', 'mw_forward_02', 'seg-sat-relay'])
    const dynamicSat = merged.links.find(link => link.id === 'seg-sat-relay')
    expect(dynamicSat).toMatchObject({
      type: 'SAT',
      direction: 'FORWARD',
      sourcePlatformId: 'tiantong_sat',
      targetPlatformId: 'mission_uav_01',
      relayPlatformId: null,
      displayLabel: '动态链路',
      distanceM: 300000,
    })
    expect(dynamicSat?.hover?.segments[0]?.linkId).toBe('seg-sat-relay')
    expect(merged.statuses.get('seg-sat-relay')).toBe('UP')
    expect(merged.links.some(link => link.id === 'seg-sat-rear-a-dup')).toBe(false)
  })

  it('当全部配置卫星链路因末跳中断未被解析时，仍保留干线后方→天通卫星动态段以完整呈现路径', () => {
    const platforms: Platform[] = [
      { id: 'rear_comm_vehicle', name: '后方指挥节点', type: 'REAR_COMMAND_NODE', category: 'ground', initialPosition: { longitude: 118.5, latitude: 24.8, altitude: 0 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'tiantong_sat', name: '天通卫星', type: 'COMMUNICATION_SATELLITE', satelliteType: 'TIANTONG', category: 'space', initialPosition: { longitude: 120, latitude: 0, altitude: 35786000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_01', name: '高空前出中继节点', type: 'FORWARD_RELAY_NODE', category: 'air', initialPosition: { longitude: 119.5, latitude: 24.7, altitude: 5000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
    ]
    const configuredLinks: Link[] = [
      { ...makeLink('sat_forward_02', 'rear_comm_vehicle', 'mission_uav_02', 'tiantong_sat'), type: 'SAT', direction: 'FORWARD' },
    ]
    const frame = makeFrame([
      makeSegment({ linkId: 'seg-trunk', linkIds: ['sat_forward_02'], sourcePlatformId: 'rear_comm_vehicle', sourcePort: 'sat_link_a', targetPlatformId: 'tiantong_sat', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
      makeSegment({ linkId: 'seg-sat-relay', linkIds: [], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'mission_uav_01', targetPort: 'sat_link', status: 'UP', distanceM: 300000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
    ])

    const config = { platforms, linkSettings: undefined }
    const engineStatuses = resolveEngineFrameConfiguredLinks(frame, configuredLinks)
    const baseStatuses = new Map<string, UiLinkStatus>([...engineStatuses.entries()].map(([id, value]) => [id, value.status]))
    const hoverFor = createEngineLinkHoverLookup(frame)
    const visibleConfigured = selectVisibleMapLinks(config, configuredLinks, baseStatuses, engineStatuses, hoverFor)
    const merged = appendUncoveredEngineMapLinks(config, visibleConfigured, baseStatuses, frame, hoverFor)

    expect(merged.links.map(link => `${link.sourcePlatformId}->${link.targetPlatformId}`)).toEqual([
      'rear_comm_vehicle->tiantong_sat',
      'tiantong_sat->mission_uav_01',
    ])
    expect(merged.statuses.get('seg-trunk')).toBe('UP')
    expect(merged.statuses.get('seg-sat-relay')).toBe('UP')
  })

  it('卫星两跳中仅末跳受扰切出且后续帧无卫星段时，保留逐跳状态避免把后方→卫星干线染红', () => {
    const oldNodes = [
      { platformName: 'rear_comm_vehicle', platformId: 'rear_comm_vehicle', inPort: null, outPort: 'sat_link_b' },
      { platformName: 'tiantong_sat', platformId: 'tiantong_sat', inPort: 'sat_link', outPort: 'sat_link' },
      { platformName: 'mission_uav_03', platformId: 'mission_uav_03', inPort: 'sat_link', outPort: null },
    ]
    const newNodes = [
      { platformName: 'rear_comm_vehicle', platformId: 'rear_comm_vehicle', inPort: null, outPort: 'fiber_link' },
      { platformName: 'mission_uav_03', platformId: 'mission_uav_03', inPort: 'microwave_link', outPort: null },
    ]
    const switchFrame: EngineFrameSnapshot = {
      ...makeFrame([
        makeSegment({ linkId: 'seg-rear-sat-b', linkIds: [], sourcePlatformId: 'rear_comm_vehicle', sourcePort: 'sat_link_b', targetPlatformId: 'tiantong_sat', targetPort: 'sat_link', status: 'UP', distanceM: 35800000, quality: { gxbDb: 20, ber: 0, rxPowerDbw: -80, rxPowerDbm: -50, delay: 1 } }),
        makeSegment({ linkId: 'seg-sat-uav03', linkIds: ['sat_forward_03'], sourcePlatformId: 'tiantong_sat', sourcePort: 'sat_link', targetPlatformId: 'mission_uav_03', targetPort: 'sat_link', status: 'DOWN', distanceM: 35800000, quality: { gxbDb: -12, ber: 0.022, rxPowerDbw: -120, rxPowerDbm: -90, delay: 1 } }),
      ]),
      frameId: 1333,
      simulationTime: 1333,
    }
    const resolution = resolveEngineSwitchHighlights(switchFrame, oldNodes, newNodes)
    expect(resolution.before.linkIds).toEqual(['sat_forward_03'])
    expect(resolution.beforeHopStatuses).toEqual({
      'rear_comm_vehicle->tiantong_sat': 'UP',
      'tiantong_sat->mission_uav_03': 'DOWN',
    })

    const switchEntry: EngineSwitchEntry = {
      frameId: 1333,
      simulationTime: 1333,
      route: {
        pathId: 'p-new', oldPathId: 'p-old', direction: 'FORWARD',
        sourceName: 'rear_comm_vehicle', targetName: 'mission_uav_03',
        sourcePlatformId: 'rear_comm_vehicle', targetPlatformId: 'mission_uav_03',
        transTypes: [], nodes: newNodes, oldNodes,
        parameters: { delay: null, transFrequency: null, dataContent: null },
        reasons: [{ linkId: null, reasons: ['ber_switch'] }],
      },
      resolution,
    }
    // 后续第 1340 帧卫星段已全部退出 frame.links，仍处于 15 秒短时保留窗口内。
    const nextFrame: EngineFrameSnapshot = { ...makeFrame([]), frameId: 1340, simulationTime: 1340 }
    expect(resolveRetainedOutageStatuses(nextFrame, [switchEntry]).get('sat_forward_03')).toBe('DOWN')
    expect(resolveRetainedOutageHopStatuses(nextFrame, [switchEntry]).get('sat_forward_03')).toEqual({
      'rear_comm_vehicle->tiantong_sat': 'UP',
      'tiantong_sat->mission_uav_03': 'DOWN',
    })
  })

  it('实时事件日志出现未预配的机间激光转发时，在活跃窗内动态补齐地图激光链路，静默超时后自动退出', () => {
    const platforms: Platform[] = [
      { id: 'mission_uav_05', name: '无人机-05', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 118.5581, latitude: 24.74156, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_03', name: '无人机-03', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 118.5661, latitude: 24.74156, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
    ]
    const config = { platforms, linkSettings: undefined }
    const active = appendUncoveredLiveMessageMapLinks(
      config,
      [],
      new Map(),
      {
        latestSimTime: 1350,
        lanes: [{
          id: '["LASER","mission_uav_05","mission_uav_03","FORWARD"]',
          type: 'LASER',
          sourcePlatformId: 'mission_uav_05',
          targetPlatformId: 'mission_uav_03',
          sourceDeviceId: 'lazer_link',
          targetDeviceId: 'lazer_link',
          direction: 'FORWARD',
          messageTypes: ['kForwardSituation', 'kForwardTarget'],
          records: [],
          firstTimeS: 1338.21,
          lastTimeS: 1348.21,
          messageCount: 6,
          latestDeliveryTimeS: 1348.21,
          latestDelayS: 0.001,
        }],
      },
    )
    expect(active.links).toHaveLength(1)
    expect(active.links[0]).toMatchObject({
      type: 'LASER',
      direction: 'FORWARD',
      sourcePlatformId: 'mission_uav_05',
      targetPlatformId: 'mission_uav_03',
      displayLabel: '动态转发链路',
    })
    expect(active.statuses.get(active.links[0]!.id)).toBe('UP')

    // 静默超过 15 秒后不再驻留
    const expired = appendUncoveredLiveMessageMapLinks(
      config,
      [],
      new Map(),
      {
        latestSimTime: 1370,
        lanes: [{
          id: '["LASER","mission_uav_05","mission_uav_03","FORWARD"]',
          type: 'LASER',
          sourcePlatformId: 'mission_uav_05',
          targetPlatformId: 'mission_uav_03',
          sourceDeviceId: 'lazer_link',
          targetDeviceId: 'lazer_link',
          direction: 'FORWARD',
          messageTypes: ['kForwardSituation'],
          records: [],
          firstTimeS: 1338.21,
          lastTimeS: 1348.21,
          messageCount: 6,
          latestDeliveryTimeS: 1348.21,
          latestDelayS: 0.001,
        }],
      },
    )
    expect(expired.links).toEqual([])
  })

  it('LinkCalcManager 未在 link_calc.links 上报激光段时，从生效切换路由补齐激光链路并复用场景配置 ID', () => {
    const platforms: Platform[] = [
      { id: 'rear_comm_vehicle', name: '后方', type: 'REAR_COMMAND_NODE', category: 'ground', initialPosition: { longitude: 118.5, latitude: 24.8, altitude: 0 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'tiantong_sat', name: '天通卫星', type: 'COMMUNICATION_SATELLITE', satelliteType: 'TIANTONG', category: 'space', initialPosition: { longitude: 120, latitude: 0, altitude: 35786000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_05', name: '无人机-05', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 121.3, latitude: 24.539, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
      { id: 'mission_uav_03', name: '无人机-03', type: 'AIRBORNE_MISSION_CLUSTER', category: 'air', initialPosition: { longitude: 121.3, latitude: 24.519, altitude: 3000 }, waypoints: [], linkIds: [], sensorIds: [], jammerIds: [] },
    ]
    const configuredLaser: Link = {
      ...makeLink('laser_mission_uav_05_mission_uav_03', 'mission_uav_05', 'mission_uav_03'),
      type: 'LASER',
      direction: 'FORWARD',
    }
    const frame = makeFrame([])
    const sw: EngineSwitchEntry = {
      frameId: 110,
      simulationTime: 110,
      route: {
        pathId: 'P-LASER-1',
        oldPathId: 'P-SAT-1',
        direction: 'FORWARD',
        sourceName: 'rear_comm_vehicle',
        targetName: 'mission_uav_03',
        sourcePlatformId: 'rear_comm_vehicle',
        targetPlatformId: 'mission_uav_03',
        transTypes: ['kForwardSituation'],
        oldNodes: [],
        nodes: [
          { platformName: 'rear_comm_vehicle', platformId: 'rear_comm_vehicle', inPort: null, outPort: 'sat_link_a' },
          { platformName: 'tiantong_sat', platformId: 'tiantong_sat', inPort: 'sat_link', outPort: 'sat_link' },
          { platformName: 'mission_uav_05', platformId: 'mission_uav_05', inPort: 'sat_link', outPort: 'lazer_link' },
          { platformName: 'mission_uav_03', platformId: 'mission_uav_03', inPort: 'lazer_link', outPort: null },
        ],
        parameters: { delay: null, transFrequency: null, dataContent: null },
        reasons: [{ linkId: null, reasons: ['ber_switch'] }],
      },
    }
    const withConfigured = appendUncoveredActiveRouteMapLinks(
      { platforms, links: [configuredLaser], linkSettings: undefined },
      [],
      new Map(),
      frame,
      [sw],
    )
    expect(withConfigured.links).toHaveLength(1)
    expect(withConfigured.links[0]).toMatchObject({
      id: 'laser_mission_uav_05_mission_uav_03',
      type: 'LASER',
      sourcePlatformId: 'mission_uav_05',
      targetPlatformId: 'mission_uav_03',
    })
    expect(withConfigured.statuses.get('laser_mission_uav_05_mission_uav_03')).toBe('UP')
  })
})
