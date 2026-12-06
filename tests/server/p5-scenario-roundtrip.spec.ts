// @vitest-environment node
import { expect, it } from 'vitest'
import { createTemplateScenario } from '../fixtures/template-scenario'
import legacy50Nodes from '../fixtures/SCN-TYPICAL-20261113-50NODES.json'
import type { ScenarioDraft } from '../../src/contracts/domain-models'
import { createScenarioSnapshot, parseScenarioSnapshot, previewLaserLinkImport } from '../../src/features/scenarios/scenario-snapshot'
import { readDeviceParameters } from '../../src/features/scenarios/template-defaults'
import { withScenarioBasicDefaults } from '../../src/features/scenarios/scenario-basic'
const { mkdtemp, rm } = await import('node:fs/' + 'promises')
const { join } = await import('node:' + 'path')
const { tmpdir } = await import('node:' + 'os')
const { once } = await import('node:' + 'events')
const { default: request } = await import('super' + 'test')
const { createMockServer } = await import('../../server/' + 'app')
const { ScenarioSqliteStorage } = await import('../../server/local/' + 'scenario-sqlite')
const { TemplateSqliteStorage } = await import('../../server/local/' + 'template-sqlite')

it('旧场景导入只跳过神通及依赖它的热链和业务，其他配置仍可校验和保存', async () => {
  const server = createMockServer({ port: 0 })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(server.httpServer)
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const keepId = 'laser_mission_uav_47_mission_uav_48'
    const selected = (file: unknown) => previewLaserLinkImport(file)!.select(keepId)!.value
    const direct = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [legacy50Nodes] }).expect(422)
    expect(direct.body.error.message).toContain('最多只能配置 1 条激光链路')
    const imported = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [selected(legacy50Nodes)] }).expect(200)
    let draft: ScenarioDraft = imported.body.data.drafts[0]
    expect(draft.config.links.filter(link => link.type === 'LASER').map(link => link.id)).toEqual([keepId])
    expect(legacy50Nodes.config.links.filter(link => link.type === 'LASER')).toHaveLength(46)
    expect(draft.config.platforms.filter(p => p.type === 'COMMUNICATION_SATELLITE').map(p => p.satelliteType)).toEqual(['TIANTONG'])
    expect(draft.config.linkSettings!.enabledSatellites).toEqual({ TIANTONG: true })
    const path = `/api/v1/scenarios/${draft.config.scenario.id}`
    const baseline = draft.config
    const snapshot = structuredClone(legacy50Nodes)
    const config = snapshot.config
    const sat = config.links.find(link => link.id === 'sat_forward')!
    const retiredLinks = (['forward', 'reverse'] as const).map(direction => {
      const chain = [...config.linkSettings.hotLinks[direction][0]!]
      const hop = direction === 'forward' ? chain.length - 1 : 0
      const original = config.links.find(link => link.id === chain[hop])!
      const link = { ...sat, id: `legacy-sat-${direction}`, direction: original.direction,
        sourcePlatformId: original.sourcePlatformId, targetPlatformId: original.targetPlatformId, relayPlatformId: 'shentong_sat' }
      for (const platform of config.platforms) {
        if ([link.sourcePlatformId, link.targetPlatformId, link.relayPlatformId].includes(platform.id)) platform.linkIds = [...platform.linkIds, link.id]
      }
      chain[hop] = link.id
      config.linkSettings.hotLinks[direction].push(chain)
      const demand = { ...config.informationDemand.find(d => d.direction === original.direction)!, id: `business-${link.id}`,
        sourcePlatformId: link.sourcePlatformId, destinationPlatformIds: [link.targetPlatformId], linkId: link.id }
      config.informationDemand.push(demand)
      return link
    })
    const file = { ...snapshot, config: { ...config, links: [...config.links, ...retiredLinks] } }
    for (const item of [file, file.config]) {
      const migrated = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [selected(item)] }).expect(200)
      draft = migrated.body.data.drafts[0]
      expect(draft.config).toEqual(baseline)
    }
    file.config.linkSettings.hotLinks.forward.push(['unrelated-missing-link'])
    const bad = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [selected(file)] }).expect(422)
    expect(bad.body.error.message).toContain('unrelated-missing-link')
    expect((await api.get(path).set(headers).expect(200)).body.data).toEqual(draft)
    for (const enabled of [false, true]) {
      const config = structuredClone(draft.config)
      Object.assign(config.linkSettings!.enabledSatellites, { TIANTONG: enabled, SHENTONG: !enabled })
      const validation = await api.post(`${path}/validate`).set(headers).send({ config }).expect(200)
      expect(validation.body.data.valid).toBe(true)
      const saved = await api.put(path).set(headers).send({ config, uiExtensions: draft.uiExtensions, expectedRevision: draft.revision }).expect(200)
      draft = saved.body.data
      expect(draft.config.linkSettings!.enabledSatellites).toEqual({ TIANTONG: enabled })
    }
  } finally {
    await server.close()
  }
})

it('P5 场景JSON导入、SQLite重载及模板HTTP往返保留全部新字段', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrj-p5-roundtrip-'))
  const scenarios = new ScenarioSqliteStorage(join(directory, 'scenarios.db'))
  const templates = new TemplateSqliteStorage(join(directory, 'templates.db'))
  const server = createMockServer({ port: 0, scenarioStorage: scenarios, templateStorage: templates })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const draft = createTemplateScenario()
    draft.config.scenario.id = 'SCN-P5-ROUNDTRIP'
    draft.config.scenario.realtime = false
    draft.config.deviceParameters = readDeviceParameters(draft.config)
    draft.config.deviceParameters.ports!.MISSION_UAV_PLATFORM!.microwave_link!.noiseFigureDb = 4
    Object.assign(draft.config.deviceParameters.ports!.MISSION_UAV_PLATFORM!.microwave_link!, { eirpDbw: -5, gtDbk: -10 })
    draft.config.linkSettings!.messageIntervalS = 7
    draft.config.linkSettings!.linkCalc!.jammingRangeKm = 31
    draft.config = withScenarioBasicDefaults(draft.config)
    const snapshot = JSON.parse(JSON.stringify(createScenarioSnapshot(draft)))
    expect(parseScenarioSnapshot(snapshot)?.config).toEqual(draft.config)
    const imported = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [snapshot] }).expect(200)
    expect(imported.body.data.drafts[0].config).toEqual(draft.config)
    expect(scenarios.load(draft.config.scenario.id)?.config).toEqual(draft.config)
    const loaded = await api.get(`/api/v1/scenarios/${draft.config.scenario.id}`).set(headers).expect(200)
    expect(loaded.body.data.config).toEqual(draft.config)
    const template = await api.post('/api/v1/templates').set(headers).send({ name: 'P5新字段往返', config: loaded.body.data.config, uiExtensions: draft.uiExtensions }).expect(201)
    const reread = await api.get(`/api/v1/templates/${template.body.data.templateId}`).set(headers).expect(200)
    expect(reread.body.data.config).toEqual(draft.config)
    expect(templates.load()[0]?.config).toEqual(draft.config)
    expect(draft.config.platforms.some(platform => platform.loiterWaypoints && platform.returnPlan)).toBe(true)
    expect(draft.config.jammers.every(jammer => jammer.detectionMinimumRange === 1000)).toBe(true)
  } finally {
    await server.close()
    templates.close()
    scenarios.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('场景导入独立校验非负整数文件版本和 x.x 配置版本，按 1.0 保存', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrj-scenario-import-versions-'))
  const storage = new ScenarioSqliteStorage(join(directory, 'scenarios.db'))
  const server = createMockServer({ port: 0, scenarioStorage: storage })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const draft = createTemplateScenario()
    const scenarioId = 'SCN-IMPORT-VERSIONS'
    draft.config.scenario.id = scenarioId
    draft.config = withScenarioBasicDefaults(draft.config)
    const path = `/api/v1/scenarios/${scenarioId}`
    const v1 = createScenarioSnapshot(draft)
    const configV2 = { ...v1.config, schemaVersion: '2.0' }
    const v2 = { ...v1, version: 2, config: configV2 }
    const arbitrary = { ...v1, version: 17, config: { ...v1.config, schemaVersion: '003.5' } }
    const accepted = [v1.config, v1, configV2, { ...v1, config: configV2 }, v2, { ...v1, version: 2 },
      { ...v1.config, schemaVersion: '23.5' }, { ...v1, version: 0, config: { ...v1.config, schemaVersion: '0.0' } }, arbitrary]
    for (const [index, item] of accepted.entries()) {
      const response = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [item] }).expect(200)
      const saved = response.body.data.drafts[0]
      expect(saved.revision).toBe(index + 1)
      expect(saved.config).toEqual(draft.config)
    }
    const original = (await api.get(path).set(headers).expect(200)).body.data
    expect(original.uiExtensions).toEqual(draft.uiExtensions)
    expect(storage.load(scenarioId)).toEqual(original)
    expect(createScenarioSnapshot(original)).toEqual(v1)
    expect(arbitrary.config.schemaVersion).toBe('003.5')

    const badImports = [
      { item: { ...arbitrary, config: { ...v1.config, schemaVersion: null } }, field: 'items[0].config.schemaVersion' },
      { item: { ...arbitrary, config: { ...v1.config, schemaVersion: 2.5 } }, field: 'items[0].config.schemaVersion' },
      { item: { ...arbitrary, config: { ...v1.config, schemaVersion: '-2.5' } }, field: 'items[0].config.schemaVersion' },
      { item: { ...v1.config, schemaVersion: 'v3' }, field: 'items[0].schemaVersion' },
      { item: { ...arbitrary, version: -1 }, field: 'items[0]' },
      { item: { ...arbitrary, version: 2.5 }, field: 'items[0]' },
      { item: { ...arbitrary, version: '3' }, field: 'items[0]' },
      { item: { ...arbitrary, config: { ...arbitrary.config, scenario: { ...arbitrary.config.scenario, name: '' } } }, field: 'items[0].config.scenario.name' },
      { item: { ...arbitrary, uiExtensions: null }, field: 'items[0].uiExtensions' },
    ]
    for (const { item, field } of badImports) {
      const response = await api.post('/api/v1/scenarios/import').set(headers).send({ items: [item] }).expect(422)
      expect(response.body.error.fieldPath).toBe(field)
      expect((await api.get(path).set(headers).expect(200)).body.data).toEqual(original)
    }
    await api.put(path).set(headers).send({ config: configV2, uiExtensions: v2.uiExtensions, expectedRevision: original.revision }).expect(422)
    expect(storage.load(scenarioId)).toEqual(original)
  } finally {
    await server.close()
    storage.close()
    await rm(directory, { recursive: true, force: true })
  }
})
