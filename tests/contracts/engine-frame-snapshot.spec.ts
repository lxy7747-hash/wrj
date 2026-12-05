// @vitest-environment node
import { describe, expect, it } from 'vitest'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import sample from '../fixtures/engine-frame/params_check.json'
import emptyIds from '../fixtures/engine-frame/params_check.empty-ids.json'
import initial from '../fixtures/engine-frame/websocket-new/fream001.json'
import changed from '../fixtures/engine-frame/websocket-new/fream_chenge1.json'
import detected from '../fixtures/engine-frame/websocket-new/fream_chenge2.json'
import alarm from '../fixtures/engine-frame/websocket-new/fream_chenge3.json'
import { adaptEngineFrameSnapshot, isEngineFrameSnapshot } from '../../src/features/data-exchange/engine-frame-snapshot'
const { loadContractDocuments } = await import('../../scripts/contracts/contract-' + 'documents.js')
const ajv = new Ajv2020({ strict: false }); addFormats(ajv)
ajv.addSchema(loadContractDocuments().openApi, 'engine')
const validate = ajv.compile({ $ref: 'engine#/components/schemas/LinkMetricPayload' })
const adapt = (input: unknown = sample) => { const result = adaptEngineFrameSnapshot(input); expect(result.data).not.toBeNull(); return { ...result.data!, runId: 'RUN-ENGINE' } }

describe('引擎帧归一化及合同', () => {
  it('通信参数与干扰参数保留回传单位，旧速率按 bit/s 换算，新速率直接读 Mbit/s', () => {
    const trace = {
      bandwidth_mhz: '12.5', eirp_dBW: -3, peak_gain_dB: 0, noise_figure_dB: '2.5', link_rps: 4.25,
      jammers: [{ jammer_name: 'J', power_w: 0, antenna_gain_dbi: -1, bandwidth_mhz: 3, mode: 'spot', spot_bandwidth_mhz: 1, sweep_duty_cycle: 0 }],
    }
    const frame = adapt({ frame_id: 1, link_calc: { links: [
      { distance_km: 0, quality: { input_trace: trace } },
      { quality: { input_trace: { data_rate_bps: 4250000, noise_figure_db: '未知' } } },
      { quality: { input_trace: { data_rate_bps: 0, link_rps: 99 } } },
    ] }, jammer_params: [{ jammer_name: 'J', rf_jammer: { active_params: {
      bandwidth_mhz: 10, spot_bandwidth_mhz: '0', sweep_duty_cycle: 0.25,
      freq_band: [{ frequency_ghz: 2, bandwidth_mhz: 3, mode: 'sweep', spot_bandwidth_mhz: 0, sweep_duty_cycle: 0.5 }],
    } } }] })
    expect(frame.links[0]).toMatchObject({ distanceM: 0, inputTrace: {
      bandwidthMHz: 12.5, eirpDbw: -3, peakGainDb: 0, noiseFigureDb: 2.5, dataRateMbps: 4.25,
      jammers: [{ powerW: 0, antennaGainDbi: -1, bandwidthMHz: 3, engineMode: 'spot', spotBandwidthMHz: 1, sweepDutyCycle: 0 }],
    } })
    expect(frame.links[1]!.inputTrace).toMatchObject({ dataRateMbps: 4.25, noiseFigureDb: null })
    expect(frame.links[2]!.inputTrace.dataRateMbps).toBe(0)
    expect(frame.jammers[0]).toMatchObject({ bandwidthMHz: 10, spotBandwidthMHz: 0, sweepDutyCycle: 0.25,
      freqBands: [{ spotBandwidthMHz: 0, sweepDutyCycle: 0.5 }] })
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)

    for (const mutate of [
      (f: any) => { f.links[0].inputTrace.peakGainDb = '0' },
      (f: any) => { f.links[0].inputTrace.jammers[0].engineMode = 4 },
      (f: any) => { f.links[0].inputTrace.jammers[0].powerW = true },
      (f: any) => { f.jammers[0].spotBandwidthMHz = [] },
      (f: any) => { f.jammers[0].freqBands[0].sweepDutyCycle = '0.5' },
    ]) {
      const invalid = structuredClone(frame)
      mutate(invalid)
      expect(isEngineFrameSnapshot(invalid)).toBe(false)
      expect(validate(invalid)).toBe(false)
    }
  })

  it('分别读取设备段和整条热链质量，保留单位、零值和缺测值', () => {
    const first = sample.link_calc.links[0]!
    const frame = adapt({ ...sample, link_calc: {
      ...sample.link_calc,
      links: [{ ...first, quality: { ...first.quality, delay: 3, margin_db: 0, delay_ms: '1.369' } }],
      path_quality: [
        { path_id: 'PATH-1', gxb_db: 9.5, ber: 1.2e-7, margin_db: 26.3, delay_ms: 1.26, rate_bps: 2356 },
        { path_id: '', gxb_db: 'unknown', ber: 0, delay_ms: 0, rate_bps: 0 },
      ],
    } })
    expect(frame.links[0]!.quality).toMatchObject({ delay: 3, marginDb: 0, delayMs: 1.369 })
    expect(frame.pathQuality).toEqual([
      { pathId: 'PATH-1', gxbDb: 9.5, ber: 1.2e-7, marginDb: 26.3, delayMs: 1.26, rateBps: 2356 },
      { pathId: null, gxbDb: null, ber: 0, marginDb: null, delayMs: 0, rateBps: 0 },
    ])
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)

    const invalidFrames = [
      { ...frame, links: frame.links.map(link => ({ ...link, quality: { ...link.quality, delayMs: '1.369' } })) },
      { ...frame, pathQuality: { pathId: 'PATH-1' } },
      { ...frame, pathQuality: frame.pathQuality!.map(quality => ({ ...quality, rateBps: '2356' })) },
    ]
    for (const invalid of invalidFrames) {
      expect(isEngineFrameSnapshot(invalid)).toBe(false)
      expect(validate(invalid)).toBe(false)
    }
  })

  it('旧报文继续通过适配和校验，缺测字段不补值', () => {
    const frame = adapt()
    expect(frame.links[0]!.inputTrace).not.toHaveProperty('bandwidthMHz')
    expect(frame.links[0]!.inputTrace.jammers[0]).not.toHaveProperty('powerW')
    expect(frame.jammers[0]).not.toHaveProperty('spotBandwidthMHz')
    expect(frame.links[0]!.quality).not.toHaveProperty('marginDb')
    expect(frame.links[0]!.quality).not.toHaveProperty('delayMs')
    expect(frame).not.toHaveProperty('pathQuality')
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
  })

  it('保留事件新旧路径并兼容旧 pathId，新增字段可选且严格校验', () => {
    const frame = adapt({ ...sample, events: [
      { events_type: 'beyond_weitch', events_new_pathid: 'new', events_old_pathid: 'old' },
      { events_type: 'legacy', events_pathid: 'legacy', events_new_pathid: 'new' },
      { events_type: 'old-only', events_old_pathid: 'old' },
    ] })
    expect(frame.events).toMatchObject([
      { pathId: 'new', newPathId: 'new', oldPathId: 'old' },
      { pathId: 'legacy', newPathId: 'new' },
      { pathId: 'old', oldPathId: 'old' },
    ])
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
    const bad = structuredClone(frame) as any
    bad.events[0].oldPathId = 123
    expect(isEngineFrameSnapshot(bad)).toBe(false)
    expect(validate(bad)).toBe(false)
  })
  it.each([0, 0.25, 0.5, 12.75, 5, 10, 3770.0])('无 sim_time_s 的帧 %s 直接按帧号提供秒制时间', frame_id => {
    const { sim_time_s: _legacyTime, ...raw } = sample
    const frame = adapt({ ...raw, frame_id })
    expect(frame).toMatchObject({ frameId: frame_id, simulationTime: frame_id })
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
  })
  it.each([5000, null, -1, false, '5000ms', [5000], { value: 5000 }])('旧 sim_time_s=%j 不再参与校验或时间计算', sim_time_s => {
    expect(adapt({ ...sample, frame_id: 3770, sim_time_s })).toMatchObject({ frameId: 3770, simulationTime: 3770 })
  })
  it.each([initial, changed, detected, alarm])('websocketNew 帧 $frame_id 按帧号生成秒值，忽略旧时间字段，新增字段通过合同', raw => {
    const frame = adapt(raw)
    expect(frame.frameId).toBe(raw.frame_id)
    expect(frame.simulationTime).toBe(raw.frame_id)
    expect(frame.wallTimeMs).toBe(raw.wall_time_ms)
    frame.links.forEach((link, index) => {
      const source = raw.link_calc.links[index]!
      expect(link.inputTrace.frequencyGHz).toBe(source.quality.input_trace.frequency_ghz)
      expect(link.losses).toMatchObject({ rainDb: source.losses.atten_rain_db, cloudDb: source.losses.atten_cloud_db, totalDb: source.losses.total_composite_db, cloudRainDb: null })
      expect(link.quality).toMatchObject({ delay: source.quality.delay, rxPowerDbw: null, rxPowerDbm: null })
    })
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
    expect(isEngineFrameSnapshot(JSON.parse(JSON.stringify(frame)))).toBe(true)
    expect(frame.simulationTime).toBe(raw.frame_id)
  })
  it('探测频率从 GHz 转 Hz，干扰机同名字段保持 Hz；不补造概率或启停事件', () => {
    const frame = adapt(detected)
    expect(frame.jammers[0]).toMatchObject({ position: { longitude: 121.55, latitude: 25.15, altitudeM: 0 }, engineMode: 'broadband',
      frequencyHz: 2400000000, detections: [{ frequencyHz: 2400000000, probability: null }], actions: [{ action: 'JAM_ON' }] })
    expect(frame.events.map(event => event.type)).toEqual(['into_jamm', 'esm_info'])
    const again = adapt({ ...detected, frame_id: detected.frame_id + 1, events: [] })
    expect(again.jammers[0]!.actions[0]!.action).toBe('JAM_ON')
    expect(again.events).toEqual([])
    expect(adapt(alarm).jammers).toEqual([])
  })
  it('从 path_params 读取业务与原始路径参数，未提供的旧路径保持空', () => {
    const frame = adapt(initial), route = initial.link_manager.init_routing_result.forward[0]!
    expect(frame.initRouting![0]).toMatchObject({ transTypes: route.path_params.trans_type,
      parameters: { delay: route.path_params.delay, transFrequency: 10, dataContent: 102 } })
    expect(adapt(changed).routing.switches[0]).toMatchObject({ transTypes: ['kForwardSituation', 'kForwardTarget'], oldNodes: [], parameters: { transFrequency: 10, dataContent: 64 } })
  })
  it('缺少新增可选字段的旧归档仍有效且保持秒值，畸形新字段被拒绝', () => {
    const old = adapt(detected)
    delete old.wallTimeMs
    old.links.forEach(link => { delete link.losses.rainDb; delete link.losses.cloudDb; delete link.quality.delay })
    old.jammers.forEach(jammer => { delete jammer.position; delete jammer.engineMode })
    old.simulationTime = 350.625
    expect(isEngineFrameSnapshot(old)).toBe(true); expect(validate(old)).toBe(true)
    expect(old.simulationTime).toBe(350.625)
    const cases: Array<(value: any) => void> = [
      value => { value.wallTimeMs = '1' }, value => { value.links[0].losses.rainDb = '1' },
      value => { value.links[0].quality.delay = {} }, value => { value.jammers[0].position.longitude = '121.55' },
      value => { value.jammers[0].engineMode = [] }, value => { value.initRouting = [{ ...adapt(initial).initRouting![0], parameters: { delay: 1 } }] },
    ]
    for (const mutate of cases) { const frame = adapt(detected); mutate(frame); expect(isEngineFrameSnapshot(frame)).toBe(false); expect(validate(frame)).toBe(false) }
  })
  it('严格 JSON 夹具保留数字字符串，归一化单位后通过运行时和 OpenAPI', () => {
    const frame = adapt()
    expect(frame.engineEpoch).toBe(0)
    expect(frame.links[0]).toMatchObject({ status: 'UP', distanceM: 120500, quality: { rxPowerDbw: -112.3, rxPowerDbm: -82.3 },
      inputTrace: { frequencyGHz: 4.5, jammers: [{ distanceM: 18300 }, { distanceM: 18300 }] } })
    expect(frame.links[0]!.inputTrace.dataRateMbps).toBeCloseTo(1.6)
    expect(frame.jammers[0]).toMatchObject({ rangeM: 111120, detections: [{ rangeM: 111120, probability: 0.92 }], actions: [{ mode: 'BARRAGE' }, { mode: 'BARRAGE' }] })
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
  })
  it('空 ID 按端点与端口、路径节点生成稳定备用身份；不合并不同路径', () => {
    const frame = adapt(emptyIds)
    expect(frame.links[0]!.linkId).toBe(JSON.stringify(['UAV1', 'sat_link_a', 'shentong_sat', 'sat_link']))
    expect(frame.initRouting![0]!.pathId).toContain('rear')
    expect(frame.routing.switches[0]!.pathId).not.toBe(frame.routing.switches[1]!.pathId)
    expect(frame.routing.switches[0]!.oldPathId).toBeNull()
    expect(frame.routing.switches[1]!.oldNodes).toHaveLength(3)
    expect(isEngineFrameSnapshot(frame)).toBe(true)
  })
  it.each(['reason_change', 'reason_chenge', 'ln_chenge'])('兼容 %s 和 pathid，原因与业务类型不限定枚举', key => {
    const raw: any = structuredClone(sample)
    const route = raw.link_manager.routing_result.forward[0]
    route.pathid = 'alternate-id'; delete route.path_id; delete route.reason_chenge
    route[key] = [{ linkid: 'segment-1', reason: ['引擎自定义原因'] }]; route.trans_type = ['新业务']
    expect(adapt(raw).routing.switches[0]).toMatchObject({ pathId: 'alternate-id', transTypes: ['新业务'], reasons: [{ linkId: 'segment-1', reasons: ['引擎自定义原因'] }] })
  })
  it.each([['AVAILABLE','UP'],['RISK','DEGRADED'],['INVALID','DOWN'],['other','UNKNOWN']])('状态 %s 直接映射为 %s', (status, result) => {
    const raw = structuredClone(sample); raw.link_calc.links[0]!.status = status
    expect(adapt(raw).links[0]!.status).toBe(result)
  })
  it.each([['broadband','BARRAGE'],['spot','SPOT'],['sweep','SWEEP'],['other',null]])('干扰模式 %s 映射为 %s', (mode, result) => {
    const raw = structuredClone(sample); raw.jammer_params[0]!.closed_loop[0]!.jam_mode = mode!
    expect(adapt(raw).jammers[0]!.actions[0]!.mode).toBe(result)
  })
  it('单段报错和缺测不影响其他链路，缺少可选消息块仍可用', () => {
    const bad = { ...sample.link_calc.links[0], quality: { error_msg: '模型输入缺失' }, status: 'INVALID' }
    const frame = adapt({ frame_id: '0', sim_time_s: '0', link_calc: { links: [bad, sample.link_calc.links[0]] } })
    expect(frame.links[0]).toMatchObject({ error: '模型输入缺失', status: 'DOWN', quality: { gxbDb: null, ber: null, rxPowerDbm: null } })
    expect(frame.links[1]!.quality.gxbDb).toBe(9.5)
    expect(frame).toMatchObject({ jammers: [], events: [], initRouting: null, routing: { switches: [], alarms: [] } })
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)
  })
  it.each([{ frame_id: undefined }, { frame_id: -1 }, { frame_id: Number.MAX_SAFE_INTEGER + 1 }, { frame_id: '' }, { link_calc: {} }])('必要帧头不合法拒绝并定位 %j', change => {
    const result = adaptEngineFrameSnapshot({ ...sample, ...change })
    expect(result.data).toBeNull(); if (!result.data) expect(result.errors[0]!.fieldPath).toMatch(/frame_id|link_calc.links/)
  })
  it.each([undefined, null, -1, 0.5, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('运行时和 OpenAPI 拒绝非法 engineEpoch：%s', engineEpoch => {
    const frame = { ...adapt(), engineEpoch }
    expect(isEngineFrameSnapshot(frame)).toBe(false)
    expect(validate(frame)).toBe(false)
  })
  it('engineEpoch 必填且由服务端赋值，不采信上游同名字段', () => {
    const frame: any = adapt({ ...sample, engineEpoch: 99 })
    expect(frame.engineEpoch).toBe(0)
    frame.engineEpoch = 1
    expect(isEngineFrameSnapshot(frame)).toBe(true); expect(validate(frame)).toBe(true)
    delete frame.engineEpoch
    expect(isEngineFrameSnapshot(frame)).toBe(false); expect(validate(frame)).toBe(false)
  })
  it('归一化载荷拒绝数组枚举、非有限值及缺失嵌套字段', () => {
    const frame: any = adapt()
    frame.initRouting[0].direction = ['FORWARD']
    expect(isEngineFrameSnapshot(frame)).toBe(false); expect(validate(frame)).toBe(false)
    frame.initRouting = null; frame.links[0].quality.ber = '0.1'
    expect(isEngineFrameSnapshot(frame)).toBe(false); expect(validate(frame)).toBe(false)
    frame.links[0].quality.ber = NaN; expect(isEngineFrameSnapshot(frame)).toBe(false)
    delete frame.links[0].quality; expect(isEngineFrameSnapshot(frame)).toBe(false)
  })
  it('完整支持第 5 版引擎报文新增与迁移字段，并严格校验畸形值', () => {
    const raw: any = structuredClone(sample)
    raw.link_calc.links[0].quality.input_trace.jammers[0].frequency_ghz = 4.5
    raw.link_calc.links[0].quality.input_trace.jammers[1].frequency_ghz = '2.5'
    delete raw.jammer_params[0].jammer_sensor.events[0].detect_prob
    raw.jammer_params[0].jammer_sensor.events[0].target_pos[0].detect_prob = 0.92
    raw.jammer_params[0].jammer_sensor.events[0].target_pos[1].detect_prob = 0.85
    delete raw.jammer_params[0].rf_jammer.mode
    delete raw.jammer_params[0].rf_jammer.active_params.freq_band_hz
    raw.jammer_params[0].rf_jammer.active_params.antenna_gain_dbi = 25
    raw.jammer_params[0].rf_jammer.active_params.eirp_dbw = 30
    raw.jammer_params[0].rf_jammer.active_params.freq_band = [
      { frequency_ghz: 4.5, bandwidth_mhz: 10, mode: 'broadband' },
      { frequency_ghz: 2.5, bandwidth_mhz: 20, mode: 'sweep' },
    ]
    raw.jammer_params[0].closed_loop[0].jam_freq_hz = 4.5
    raw.jammer_params[0].closed_loop[1].jam_freq_hz = 2.5

    const frame = adapt(raw)
    expect(frame.links[0]!.inputTrace.jammers).toMatchObject([{ frequencyGHz: 4.5 }, { frequencyGHz: 2.5 }])
    expect(frame.jammers[0]).toMatchObject({
      antennaGainDbi: 25,
      eirpDbw: 30,
      engineMode: 'broadband',
      frequencyHz: 4.5e9,
      freqBands: [
        { frequencyGHz: 4.5, bandwidthMHz: 10, mode: 'BARRAGE', engineMode: 'broadband' },
        { frequencyGHz: 2.5, bandwidthMHz: 20, mode: 'SWEEP', engineMode: 'sweep' },
      ],
      detections: [{
        probability: null,
        targets: [{ name: 'UAV3', probability: 0.92 }, { name: 'UAV2', probability: 0.85 }],
      }],
      actions: [
        { targetName: 'UAV3', jamFreqHz: 4.5, mode: 'BARRAGE' },
        { targetName: 'UAV2', jamFreqHz: 2.5, mode: 'BARRAGE' },
      ],
    })
    expect(isEngineFrameSnapshot(frame)).toBe(true)
    expect(validate(frame), JSON.stringify(validate.errors)).toBe(true)

    const mutations: Array<(v: any) => void> = [
      v => { v.links[0].inputTrace.jammers[0].frequencyGHz = '4.5' },
      v => { v.jammers[0].antennaGainDbi = '25' },
      v => { v.jammers[0].eirpDbw = '30' },
      v => { v.jammers[0].freqBands = [{ frequencyGHz: '4.5', bandwidthMHz: 10, mode: 'BARRAGE', engineMode: 'broadband' }] },
      v => { v.jammers[0].detections[0].targets[0].probability = '0.92' },
      v => { v.jammers[0].actions[0].jamFreqHz = '4.5' },
    ]
    for (const mutate of mutations) {
      const bad = structuredClone(frame)
      mutate(bad)
      expect(isEngineFrameSnapshot(bad)).toBe(false)
      expect(validate(bad)).toBe(false)
    }
  })

  it('兼容解析 candi_paths 候选路径比选、承载业务与干扰背景，并校验结构契约', () => {
    const rawCandiPaths = [{
      sim_time_s: 125.3,
      uav_name: 'UAV-01',
      direction: 'FW',
      traffic_type: ['kForwardSituation', 'kForwardTarget'],
      candidate_count: 2,
      candidates: [
        {
          path_nodes: [
            { plat_name: 'REAR-01', in_port: '', out_port: 'laser_link' },
            { plat_name: 'RELAY-01', in_port: 'laser_link', out_port: 'mw_link' },
            { plat_name: 'UAV-01', in_port: 'mw_link', out_port: '' },
          ],
          path_id: 'a1a5335a353a535',
          hops: 2,
          ber: 0.000123,
          gxb_db: -2.7,
          margin_db: 4.32,
          delay_ms: 12.45,
          rate_bps: 2000000,
        },
        {
          path_nodes: [
            { plat_name: 'REAR-01', in_port: '', out_port: 'sat_link' },
            { plat_name: 'UAV-01', in_port: 'sat_link', out_port: '' },
          ],
          path_id: 'b2b6446b464b646',
          hops: 1,
          ber: 0.00001,
          gxb_db: -999,
          margin_db: 8.5,
          delay_ms: 42.1,
          rate_bps: 1000000,
        },
      ],
      new_selected: 'a1a5335a353a535',
      switch_reason: 'BER',
      jammer_context: [{
        jammer_name: 'JAM-01',
        power_w: 150,
        eirp_dbw: 52.4,
        jam_freq_ghz: 8.2,
        jam_bandwidth_hz: 10000000,
      }],
    }]
    const topLevelFrame = adapt({ frame_id: 125.3, link_calc: { links: [] }, candi_paths: rawCandiPaths })
    expect(topLevelFrame.candiPaths).toEqual([{
      simTimeS: 125.3,
      uavName: 'UAV-01',
      direction: 'FORWARD',
      trafficTypes: ['kForwardSituation', 'kForwardTarget'],
      candidateCount: 2,
      candidates: [
        {
          pathId: 'a1a5335a353a535',
          nodes: [
            { platformName: 'REAR-01', platformId: 'REAR-01', inPort: null, outPort: 'laser_link' },
            { platformName: 'RELAY-01', platformId: 'RELAY-01', inPort: 'laser_link', outPort: 'mw_link' },
            { platformName: 'UAV-01', platformId: 'UAV-01', inPort: 'mw_link', outPort: null },
          ],
          hops: 2,
          ber: 0.000123,
          gxbDb: -2.7,
          marginDb: 4.32,
          delayMs: 12.45,
          rateBps: 2000000,
        },
        {
          pathId: 'b2b6446b464b646',
          nodes: [
            { platformName: 'REAR-01', platformId: 'REAR-01', inPort: null, outPort: 'sat_link' },
            { platformName: 'UAV-01', platformId: 'UAV-01', inPort: 'sat_link', outPort: null },
          ],
          hops: 1,
          ber: 0.00001,
          gxbDb: -999,
          marginDb: 8.5,
          delayMs: 42.1,
          rateBps: 1000000,
        },
      ],
      newSelected: 'a1a5335a353a535',
      switchReason: 'BER',
      jammerContext: [{
        jammerName: 'JAM-01',
        powerW: 150,
        eirpDbw: 52.4,
        jamFreqGHz: 8.2,
        jamBandwidthHz: 10000000,
      }],
    }])
    expect(isEngineFrameSnapshot(topLevelFrame)).toBe(true)
    expect(validate(topLevelFrame), JSON.stringify(validate.errors)).toBe(true)

    const nestedCalcFrame = adapt({
      frame_id: 126,
      link_calc: { links: [], candi_paths: [{ ...rawCandiPaths[0], direction: 'RT' }] },
    })
    expect(nestedCalcFrame.candiPaths?.[0]?.direction).toBe('REVERSE')
    expect(isEngineFrameSnapshot(nestedCalcFrame)).toBe(true)

    const nestedManagerFrame = adapt({
      frame_id: 127,
      link_calc: { links: [] },
      link_manager: { candi_paths: [{ ...rawCandiPaths[0], direction: 'RT' }] },
    })
    expect(nestedManagerFrame.candiPaths?.[0]?.direction).toBe('REVERSE')
    expect(isEngineFrameSnapshot(nestedManagerFrame)).toBe(true)

    const bad = structuredClone(topLevelFrame) as any
    bad.candiPaths[0].candidates[0].ber = '0.000123'
    expect(isEngineFrameSnapshot(bad)).toBe(false)
    expect(validate(bad)).toBe(false)
  })
})
