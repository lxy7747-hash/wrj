import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useReplayStore } from '../../src/stores/replay'
import { useRuntimeQualityStore } from '../../src/stores/runtime-quality'
import { isEngineReplaySnapshot } from '../../src/features/replays/engine-replay'
import { isMissionResultReplayView, isMissionResultSnapshot } from '../../src/features/results/mission-result'
import { snapshotReplayMap } from '../../src/features/replays/replay-map-config'
import { createTemplateScenario } from '../fixtures/template-scenario'
import { ENGINE_RESULT, ENGINE_RESULT_ID, engineReplayAt } from '../fixtures/engine-frame/replay'
const success = (data: unknown) => ({ ok: true, json: async () => ({ ok: true, data }) }) as Response
beforeEach(() => { setActivePinia(createPinia()); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }) })
afterEach(() => { useReplayStore().resetToSafeEmpty(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
function source() {
  const fetch = vi.fn(async (url: string) => url.includes('/engine-replay?')
    ? success(engineReplayAt(Number(new URL(url).searchParams.get('time'))))
    : url.includes('/api/v1/scenarios/') ? success({ config: { jammers: [] } })
      : success(structuredClone(ENGINE_RESULT)))
  vi.stubGlobal('fetch', fetch); return fetch
}

it('运行回放只接受完整的轨迹快照', () => {
  const { record, replay } = ENGINE_RESULT
  expect(isMissionResultReplayView({ record, replay })).toBe(true)
  expect(isMissionResultReplayView({ record, replay: null })).toBe(false)
  expect(isMissionResultReplayView({ record, replay: { ...replay, waitingForLine: true } })).toBe(false)
})

it('优先用运行当时的地图，老结果只接受同场景、同修订的配置', async () => {
  const store = useReplayStore()
  const config = createTemplateScenario().config
  config.scenario.id = 'SCN-HISTORY'
  const legacySettings = { ...config.linkSettings!, priority: ['SAT', 'MICROWAVE', 'DATALINK', 'LASER'] }
  const replayMap = snapshotReplayMap({ ...config, linkSettings: legacySettings })
  expect(replayMap.linkSettings).toEqual(config.linkSettings)
  expect(isMissionResultSnapshot({ ...ENGINE_RESULT, replayMap: { ...replayMap, linkSettings: legacySettings } })).toBe(true)
  expect(isMissionResultSnapshot({ ...ENGINE_RESULT, replayMap: { ...replayMap, scenario: { ...replayMap.scenario, id: 'SCN-OTHER' } } })).toBe(false)
  expect(isMissionResultSnapshot({ ...ENGINE_RESULT, replayMap: { ...replayMap, links: [{ ...replayMap.links[0], type: 'invalid' }] } })).toBe(false)
  const savedName = replayMap.platforms[0]!.name
  config.platforms[0]!.name = '场景修改后的名字'
  let result: typeof ENGINE_RESULT = { ...ENGINE_RESULT, replayMap }
  let revision = ENGINE_RESULT.record.revision + 1
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('/engine-replay?')) return success(engineReplayAt(0))
    if (url.includes('/api/v1/scenarios/')) return success({ config, revision })
    return success(result)
  })
  vi.stubGlobal('fetch', fetch)
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.scenarioConfig?.platforms[0]?.name).toBe(savedName)
  expect(fetch.mock.calls.some(([url]) => url.includes('/api/v1/scenarios/'))).toBe(false)

  result = ENGINE_RESULT
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.scenarioConfig).toBeNull()
  expect(store.localSnapshot).toBeTruthy()
  revision = ENGINE_RESULT.record.revision
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.scenarioConfig?.platforms[0]?.name).toBe('场景修改后的名字')
  config.scenario.id = 'SCN-OTHER'
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.scenarioConfig).toBeNull()
})

it('回放兼容旧事件，校验切换的两侧段数和链路编号', () => {
  const data = engineReplayAt(10)
  const latest = data.engineSwitches.at(-1)!
  expect(isEngineReplaySnapshot(data)).toBe(true)
  latest.resolution = {
    before: { totalHops: Math.max(0, latest.route.oldNodes.length - 1), resolvedHops: 0, linkIds: [] },
    after: { totalHops: Math.max(0, latest.route.nodes.length - 1), resolvedHops: 0, linkIds: [] },
  }
  expect(isEngineReplaySnapshot(data)).toBe(true)
  latest.resolution.before.linkIds.push('unresolved')
  expect(isEngineReplaySnapshot(data)).toBe(false)
})

it('回放校验切换前的完整链路段及可选元数据', () => {
  const replay = engineReplayAt(10)
  const latest = replay.engineSwitches.at(-1)!
  const prior = engineReplayAt(5).engineFrame!
  const segment = prior.links[0]!
  const snapshot = { frameId: prior.frameId, simulationTime: prior.simulationTime, segments: [segment] }
  const withSnapshot = (value: unknown) => ({
    ...replay,
    engineSwitches: [{ ...latest, beforeSnapshots: { [segment.linkId]: value } }],
  })
  expect(isEngineReplaySnapshot(withSnapshot(snapshot))).toBe(true)
  expect(isEngineReplaySnapshot(withSnapshot({ ...snapshot, modelVersion: null, modulation: 'QPSK' }))).toBe(true)
  for (const patch of [
    { segments: [null] },
    { segments: [{ ...segment, quality: null }] },
    { modelVersion: 1 },
    { modulation: [] },
  ]) {
    expect(isEngineReplaySnapshot(withSnapshot({ ...snapshot, ...patch }))).toBe(false)
  }
})

it('历史质量、选路、告警随时间推进和回退，暂停冻结，不连接实时引擎', async () => {
  const fetch = source(), store = useReplayStore(), live = useRuntimeQualityStore()
  expect(isMissionResultSnapshot(ENGINE_RESULT)).toBe(true)
  expect(isEngineReplaySnapshot(engineReplayAt(10))).toBe(true)
  live.engineFrame = engineReplayAt(10).engineFrame
  const liveBefore = JSON.stringify(live.engineFrame)
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.replay?.durationS).toBe(10)
  expect(store.engineHistory?.engineFrame).toBeNull()
  await store.play(); await vi.advanceTimersByTimeAsync(4000)
  expect(store.replay?.currentTimeS).toBe(4)
  expect(fetch).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1000)
  expect(store.engineHistory?.engineFrame?.frameId).toBe(5)
  expect(fetch).toHaveBeenCalledTimes(4)
  await store.pause(); await vi.advanceTimersByTimeAsync(5000)
  expect(store.replay?.currentTimeS).toBe(5)
  await store.seek(10)
  expect(store.engineHistory?.engineAlarms[0]?.alarm.message).toBe('历史链路告警')
  expect(store.engineHistory?.engineSwitches.length).toBeGreaterThan(0)
  await store.seek(7)
  expect(store.engineHistory).toMatchObject({ engineFrame: { frameId: 5 }, engineAlarms: [], engineSwitches: [], engineEvents: [] })
  await store.seek(0)
  expect(store.engineHistory?.engineFrame).toBeNull()
  expect(JSON.stringify(live.engineFrame)).toBe(liveBefore)
  expect(fetch.mock.calls.every(([url]) => url.includes('/mission-results/') || url.includes('/api/v1/scenarios/'))).toBe(true)
})

it('拖动回退或暂停时迟到的历史请求不覆盖游标和当前帧', async () => {
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID); await store.seek(5)
  let finish!: (response: Response) => void
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const future = store.seek(10)
  await Promise.resolve()
  await store.seek(6)
  finish(success(engineReplayAt(10)))
  expect(await future).toBe(false)
  expect(store.replay?.currentTimeS).toBe(6)
  expect(store.engineHistory?.engineFrame?.frameId).toBe(5)
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = store.seek(10)
  await Promise.resolve(); await store.pause()
  finish(success(engineReplayAt(10)))
  expect(await pending).toBe(false)
  expect(store).toMatchObject({ state: 'PAUSED', replay: { currentTimeS: 6 } })
})

it('播放中连续松开进度条时，以最后一次定位为准', async () => {
  source()
  const store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  await store.play()
  const first = store.seek(10)
  const last = store.seek(5)
  await Promise.all([first, last])
  expect(store).toMatchObject({ state: 'PAUSED', replay: { currentTimeS: 5 }, engineHistory: { time: 5 } })
})

it('定位途中断连时停在最后一次已加载的画面，服务恢复后可直接拖动重试', async () => {
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  await store.seek(5)
  await store.play()
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await store.seek(10)).toBe(false)
  expect(store).toMatchObject({ state: 'PAUSED', resultCode: 'NETWORK_ERROR',
    replay: { currentTimeS: 5 }, engineHistory: { time: 5 } })
  await vi.advanceTimersByTimeAsync(3000)
  expect(store.replay?.currentTimeS).toBe(5)
  expect(await store.seek(10)).toBe(true)
  expect(store).toMatchObject({ resultCode: 'SUCCESS', replay: { currentTimeS: 10 }, engineHistory: { time: 10 } })
})

it('自动播放遇到网关 503 时冻结最后一帧和游标，另选时刻后清除重试目标', async () => {
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  await store.seek(5)
  await store.seek(9)
  const snapshot = store.localSnapshot, history = store.engineHistory
  await store.play()
  fetch.mockClear()
  fetch.mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(store).toMatchObject({ state: 'PAUSED', failedSeekTimeS: 10, replay: { currentTimeS: 9 } })
  expect(store.engineHistory).toBe(history)
  expect(store.localSnapshot).toBe(snapshot)
  await store.setSpeed(2)
  await vi.advanceTimersByTimeAsync(3000)
  expect(store.failedSeekTimeS).toBe(10)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(await store.seek(8)).toBe(true)
  expect(store).toMatchObject({ state: 'PAUSED', failedSeekTimeS: null, replay: { currentTimeS: 8 } })
})

it('首帧 503 或已加载后收到 403 时显示整页错误，不提供旧帧重试', async () => {
  const fetch = source(), store = useReplayStore()
  fetch.mockResolvedValueOnce(success({ record: ENGINE_RESULT.record, replay: ENGINE_RESULT.replay }))
    .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(false)
  expect(store).toMatchObject({ state: 'ERROR', replay: null, failedSeekTimeS: null })

  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  await store.seek(5)
  fetch.mockResolvedValueOnce(Response.json({ ok: false, error: { code: 'PERMISSION_DENIED', message: '无权读取。' } }, { status: 403 }))
  expect(await store.seek(10)).toBe(false)
  expect(store).toMatchObject({ state: 'ERROR', resultCode: 'PERMISSION_DENIED', engineHistory: null, failedSeekTimeS: null })
})

it('首次读取回放时断连提示服务不可用', async () => {
  const fetch = source(), store = useReplayStore()
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(false)
  expect(store.state).toBe('ERROR')
  expect(store.resultMessage).not.toContain('Failed to fetch')
})

it('定位响应体读取超时会暂停，忽略迟到响应并可重试', async () => {
  vi.useFakeTimers()
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  await store.seek(5)
  let finish!: () => void
  fetch.mockResolvedValueOnce({ ok: true, json: () => new Promise(resolve => {
    finish = () => resolve({ ok: true, data: engineReplayAt(10) })
  }) } as Response)
  const seek = store.seek(10)
  await vi.advanceTimersByTimeAsync(10_000)
  finish()
  expect(await seek).toBe(false)
  expect(store).toMatchObject({ resultCode: 'NETWORK_ERROR', state: 'PAUSED', replay: { currentTimeS: 5 } })
  expect(await store.seek(10)).toBe(true)
})

it('切换运行时清空旧历史，旧运行响应不能混入新运行', async () => {
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  let finish!: (response: Response) => void
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = store.seek(10); await Promise.resolve()
  const nextId = 'RESULT-22222222-2222-4222-8222-222222222222', next = structuredClone(ENGINE_RESULT)
  Object.assign(next.record, { resultId: nextId, runId: 'RUN-SECOND' })
  fetch.mockResolvedValueOnce(success(next)).mockResolvedValueOnce(success({ config: { jammers: [] } })).mockResolvedValueOnce(success(engineReplayAt(0, 'RUN-SECOND')))
  await store.loadLocalFile(undefined, nextId)
  finish(success(engineReplayAt(10))); await pending
  expect(store.engineHistory).toMatchObject({ runId: 'RUN-SECOND', engineFrame: null })
  expect(store.replay?.currentTimeS).toBe(0)
})

it('切换引擎轮次时暂停并归零，不沿用前一轮的质量和告警', async () => {
  const fetch = source(), store = useReplayStore()
  fetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/v1/scenarios/')) return success({ config: { jammers: [] } })
    if (!url.includes('/engine-replay?')) return success(structuredClone(ENGINE_RESULT))
    const params = new URL(url).searchParams, data = engineReplayAt(Number(params.get('time')))
    data.epochs.push({ engineEpoch: 1, frameCount: 2, firstTime: 5, lastTime: 10 }); data.frameCount = 4
    data.engineEpoch = Number(params.get('epoch') ?? 0)
    if (data.engineFrame) data.engineFrame.engineEpoch = data.engineEpoch
    return success(data)
  })
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID); await store.seek(10); await store.play()
  expect(await store.selectEngineEpoch(1)).toBe(true)
  expect(store).toMatchObject({ state: 'PAUSED', replay: { currentTimeS: 0 }, engineHistory: { engineEpoch: 1, engineFrame: null, engineAlarms: [] } })
  await store.seek(5)
  expect(store.engineHistory!.engineFrame).toMatchObject({ engineEpoch: 1, frameId: 5 })
  expect(await store.selectEngineEpoch(99)).toBe(false)
})

it('历史查询错误或运行串线时清空旧质量并停止播放，旧文件无帧仍可回放', async () => {
  const fetch = source(), store = useReplayStore()
  await store.loadLocalFile(undefined, ENGINE_RESULT_ID)
  fetch.mockResolvedValueOnce(success(engineReplayAt(5, 'RUN-OTHER')))
  expect(await store.seek(5)).toBe(false)
  expect(store.engineHistory).toBeNull()
  expect(store.state).toBe('CORRUPT')
  fetch.mockResolvedValueOnce(success(ENGINE_RESULT)).mockResolvedValueOnce(success({ config: { jammers: [] } })).mockResolvedValueOnce(success(null))
  expect(await store.loadLocalFile(undefined, ENGINE_RESULT_ID)).toBe(true)
  expect(store.engineResultId).toBeNull()
  expect(await store.play()).toBe(true)
  expect(store.replay?.durationS).toBe(3)
})
