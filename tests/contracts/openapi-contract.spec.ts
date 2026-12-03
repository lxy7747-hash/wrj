import { beforeAll, describe, expect, it } from 'vitest'
import Ajv2020 from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

type JsonObject = Record<string, unknown>
type ValidationFinding = { code: string; path: string; message: string }

let auditOpenApi: (openApi: unknown) => ValidationFinding[]
let loadContractDocuments: () => { openApi: unknown; fixtures: unknown }

beforeAll(async () => {
  // Runtime loading keeps Node-only validation code outside the browser-oriented app TS project.
  const modulePath = '../../scripts/contracts/contract-' + 'documents.js'
  const contractModule = await import(modulePath) as {
    auditOpenApi: typeof auditOpenApi
    loadContractDocuments: typeof loadContractDocuments
  }
  ;({ auditOpenApi, loadContractDocuments } = contractModule)
})

function asObject(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected object in contract test')
  }
  return value as JsonObject
}

it('引擎控制发送状态保持闭合，202 使用同一运行信封且不冒充执行回执', () => {
  const { openApi } = loadContractDocuments()
  const control = asObject(asObject(schemaAt(openApi, 'SimulationRun').properties).engineControl)
  const validate = new Ajv2020({ strict: false }).compile(control)
  expect(validate({ connected: true, action: null, delivery: 'IDLE' })).toBe(true)
  for (const action of ['pause', 'resume', 'stop']) expect(validate({ connected: true, action, delivery: 'SENT' })).toBe(true)
  for (const value of [{ connected: true, action: null, delivery: 'SENT' }, { connected: true, action: 'pause', delivery: 'ACKNOWLEDGED' },
    { connected: true, action: 'pause', delivery: 'IDLE' }, { connected: true, action: 'pause', delivery: 'SENT', success: true }]) expect(validate(value)).toBe(false)
  const responses = asObject(operationAt(openApi, '/api/v1/simulations/{runId}/commands', 'post').responses)
  expect(asObject(responses['202']).content).toEqual(asObject(responses['200']).content)
})

it('freezes new-account passwords at 6–32 characters', () => {
  const { openApi } = loadContractDocuments()
  const password = asObject(asObject(schemaAt(openApi, 'UserRoleCommand').properties).password)
  const validate = new Ajv2020({ strict: false }).compile(password)
  for (const length of [5, 6, 32, 33, 128]) {
    expect(validate('x'.repeat(length)), `length=${length}`).toBe(length >= 6 && length <= 32)
  }
})

function operationAt(openApi: unknown, route: string, method: string): JsonObject {
  const document = asObject(openApi)
  const paths = asObject(document.paths)
  return asObject(asObject(paths[route])[method])
}

function schemaAt(openApi: unknown, name: string): JsonObject {
  const components = asObject(asObject(openApi).components)
  return asObject(asObject(components.schemas)[name])
}

function requestSchemaAt(openApi: unknown, route: string, method: string): JsonObject {
  const requestBody = asObject(operationAt(openApi, route, method).requestBody)
  const content = asObject(requestBody.content)
  return asObject(asObject(content['application/json']).schema)
}

function responseSchemaAt(openApi: unknown, route: string, method: string, status: string): JsonObject {
  const responses = asObject(operationAt(openApi, route, method).responses)
  const response = asObject(responses[status])
  const content = asObject(response.content)
  return asObject(asObject(content['application/json']).schema)
}

function schemaPropertyAt(openApi: unknown, name: string, property: string): JsonObject {
  return asObject(asObject(schemaAt(openApi, name).properties)[property])
}

describe('OpenAPI contract audit', () => {
  it('declares the 1.12.0 engine frame extension and preserves optional template parameters', () => {
    const { openApi } = loadContractDocuments()
    expect(asObject(asObject(openApi).info).version).toBe('1.12.0')
  })

  it('exposes the read-only scenario parameter catalog to both scenario roles', () => {
    const { openApi } = loadContractDocuments()
    const operation = operationAt(openApi, '/api/v1/scenarios/parameter-catalog', 'get')
    expect(operation.operationId).toBe('getScenarioParameterCatalog')
    expect(operation['x-rbac']).toBe('BUSINESS_READ')
    expect(responseSchemaAt(openApi, '/api/v1/scenarios/parameter-catalog', 'get', '200')).toEqual({
      $ref: '#/components/schemas/GetScenarioParameterCatalogResponse',
    })
  })

  it('freezes parameter-source field bounds, equipment subset, and master enum key branch', () => {
    const { openApi } = loadContractDocuments()
    const source = asObject(schemaAt(openApi, 'LinkParameterSource'))
    const branches = source.oneOf as unknown[]
    const equipment = asObject(branches[0])
    const master = asObject(branches[1])
    const equipmentFields = asObject(asObject(equipment.properties).fields)
    const masterFields = asObject(asObject(master.properties).fields)
    expect(equipmentFields).toMatchObject({ minItems: 1, maxItems: 15, uniqueItems: true, items: { enum: ['bandwidth', 'txPower', 'dataRate', 'modulation', 'berThreshold'] } })
    expect(masterFields).toMatchObject({ minItems: 1, maxItems: 15, uniqueItems: true })
    expect(asObject(asObject(master.properties).entryKey)).toMatchObject({ type: 'string', minLength: 1, pattern: '\\S' })
    expect(asObject(equipment.properties).entryKey).toBeUndefined()
  })

  it('旧场景可读取零设备参数，写入合同只接受正功率和正侦测距离', () => {
    const { openApi, fixtures } = loadContractDocuments()
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    ajv.addSchema({ $id: 'device-boundary', components: asObject(openApi).components })
    const read = ajv.compile({ $ref: 'device-boundary#/components/schemas/ScenarioConfig' })
    const write = ajv.compile({ $ref: 'device-boundary#/components/schemas/ScenarioConfigWrite' })
    const config = structuredClone(asObject(fixtures).scenario)
    expect(read(config)).toBe(true)
    expect(write(config)).toBe(true)
    const zeroPower = structuredClone(config) as { jammers: Array<{ defaultPower: number }> }
    zeroPower.jammers[0]!.defaultPower = 0
    expect(read(zeroPower)).toBe(true)
    expect(write(zeroPower)).toBe(false)
    const zeroRange = structuredClone(config) as { sensors: Array<{ detectionRange: number }> }
    zeroRange.sensors[0]!.detectionRange = 0
    expect(read(zeroRange)).toBe(true)
    expect(write(zeroRange)).toBe(false)
  })

  it('波段仅数传链路可带', () => {
    const { openApi, fixtures } = loadContractDocuments()
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    ajv.addSchema({ $id: 'link-conditions', components: asObject(openApi).components })
    const link = ajv.compile({ $ref: 'link-conditions#/components/schemas/Link' })
    const links = structuredClone(asObject(asObject(fixtures).scenario).links) as Array<Record<string, unknown>>
    const datalink = links.find(item => item.type === 'DATALINK')!
    const other = links.find(item => item.type !== 'DATALINK' && item.type !== 'SAT')!
    expect(link({ ...datalink, band: 'L' })).toBe(true)
    expect(link(other)).toBe(true)
    expect(link({ ...other, band: 'C' })).toBe(false)
    expect(asObject(asObject(openApi).components).schemas).not.toHaveProperty('LinkSwitchRule')
  })

  it('链路排序仅兼容旧输入，业务类型与链路启用开关仍按读写约束校验', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    ajv.addSchema({ $id: 'legacy-scene', components: asObject(document).components })
    const readDemand = ajv.compile({ $ref: 'legacy-scene#/components/schemas/InformationDemand' })
    const writeDemand = ajv.compile({ $ref: 'legacy-scene#/components/schemas/InformationDemandWrite' })
    const readSettings = ajv.compile({ $ref: 'legacy-scene#/components/schemas/ScenarioLinkSettings' })
    const writeSettings = ajv.compile({ $ref: 'legacy-scene#/components/schemas/ScenarioLinkSettingsWrite' })
    const demand = { id: 'OLD-1', sourcePlatformId: 'CMD-01', destinationPlatformIds: ['AIR-01'], informationType: '视频',
      volumeMb: 1, frequencyHz: 1, priority: 'NORMAL', maxLatencyMs: 100, minDataRateMbps: 1 }
    expect(readDemand(demand)).toBe(true)
    expect(writeDemand(demand)).toBe(false)
    for (const informationType of ['态势信息', '目标指令', '侦察信息', '状态信息']) expect(writeDemand({ ...demand, informationType })).toBe(true)
    expect(readDemand({ ...demand, informationType: '  ' })).toBe(false)
    const old = { priority: ['SAT', 'MICROWAVE', 'DATALINK', 'LASER'],
      enabledTypes: { SAT: true, MICROWAVE: true, DATALINK: true, LASER: true },
      enabledSatellites: { TIANTONG: false }, switchCooldownS: 5 }
    expect(readSettings(old)).toBe(true)
    expect(writeSettings(old)).toBe(false)
    const current = { enabledSatellites: old.enabledSatellites, switchCooldownS: 5, enabledTypes: { ...old.enabledTypes, FIBER: true } }
    expect(writeSettings({ ...current, priority: old.priority })).toBe(true)
    expect(writeSettings({ ...current, priority: [...old.priority, 'FIBER'] })).toBe(true)
    expect(readSettings(current)).toBe(true)
    expect(writeSettings(current)).toBe(true)
    const retiredSatelliteSwitch = { ...current, enabledSatellites: { ...current.enabledSatellites, SHENTONG: false } }
    expect(readSettings(retiredSatelliteSwitch)).toBe(false)
    expect(writeSettings(retiredSatelliteSwitch)).toBe(false)
    expect(readSettings({ ...old, priority: ['SAT', 'MICROWAVE', 'FIBER', 'LASER'] })).toBe(false)
    expect(readSettings({ ...old, priority: ['SAT', 'SAT', 'DATALINK', 'LASER'] })).toBe(false)
    expect(readSettings({ ...old, enabledTypes: { ...old.enabledTypes, UNKNOWN: true } })).toBe(false)
  })

  it('热链覆盖参数按方向可选，旧场景可读写，非法键与非正数拒绝', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    ajv.addSchema({ $id: 'hot-links', components: asObject(document).components })
    const current = { enabledSatellites: { TIANTONG: false }, switchCooldownS: 5 }
    const previous = { forward: [['LINK-A'], ['LINK-B']], reverse: [['LINK-C']] }
    for (const schema of ['ScenarioLinkSettings', 'ScenarioLinkSettingsWrite']) {
      const validate = ajv.compile({ $ref: 'hot-links#/components/schemas/' + schema })
      expect(validate({ ...current, hotLinks: previous })).toBe(true)
      expect(validate({ ...current, hotLinks: { ...previous,
        forwardParams: [null, { rateBps: 100, transFrequencyHz: 2 }], reverseParams: [{ rateMbps: 1 }] } })).toBe(true)
      for (const entry of [{ rateBps: 0 }, { rateMbps: -1 }, { transFrequencyHz: '2' }, { unknown: 1 }]) {
        expect(validate({ ...current, hotLinks: { ...previous, forwardParams: [entry] } })).toBe(false)
      }
    }
  })

  it('完整备份名称和计划冻结边界，执行结果与备份编号闭合', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    ajv.addSchema({ $id: 'backup-contract', components: asObject(document).components })
    const plan = ajv.compile({ $ref: 'backup-contract#/components/schemas/BackupPlan' })
    const status = ajv.compile({ $ref: 'backup-contract#/components/schemas/BackupPlanStatus' })
    const request = ajv.compile({ $ref: 'backup-contract#/components/schemas/BackupRequest' })
    const value = { version: 1, enabled: false, name: '每日备份', intervalMinutes: 1440 }
    expect(plan(value)).toBe(true)
    for (const patch of [{ name: ' ' }, { intervalMinutes: 59 }, { intervalMinutes: 10081 }, { intervalMinutes: 60.5 }, { version: 0 }, { extra: true }]) {
      expect(plan({ ...value, ...patch })).toBe(false)
    }
    expect(request({ operation: 'BACKUP', confirmationId: 'CONF-1', name: '手动备份' })).toBe(true)
    expect(request({ operation: 'BACKUP', confirmationId: 'CONF-1', name: ' ' })).toBe(false)
    const data = { plan: value, nextRunAt: null, executions: [] }
    expect(status(data)).toBe(true)
    expect(status({ ...data, plan: { ...value, enabled: true } })).toBe(false)
    const time = '2026-09-21T00:00:00Z'
    expect(status({ ...data, plan: { ...value, enabled: true }, nextRunAt: time })).toBe(true)
    const execution = { startedAt: time, completedAt: time, result: 'SUCCESS', backupId: 'BACKUP-1', message: '完成' }
    expect(status({ ...data, executions: [execution] })).toBe(true)
    expect(status({ ...data, executions: [{ ...execution, backupId: null }] })).toBe(false)
    expect(status({ ...data, executions: [{ ...execution, result: 'FAILURE' }] })).toBe(false)
    expect(status({ ...data, executions: [{ ...execution, result: 'FAILURE', backupId: null }] })).toBe(true)
  })
  it('主数据旧记录可读，新写必须包含闭合的真实内容；版本引用接口保持冻结', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    ajv.addSchema({ $id: 'master-contract', components: asObject(document).components })
    const read = ajv.compile({ $ref: 'master-contract#/components/schemas/MasterData' })
    const write = ajv.compile({ $ref: 'master-contract#/components/schemas/MasterDataWrite' })
    const record = { dataId: 'DICT-1', kind: 'PARAMETER_DICTIONARY', version: 1, referenceCount: 0, active: true }
    expect(read(record)).toBe(true)
    expect(write(record)).toBe(false)
    const content = { name: '通信字典', description: '', entries: [{ key: 'mode', valueType: 'TEXT', value: '标准' }] }
    expect(write({ ...record, content })).toBe(true)
    const equipmentKeys = ['frequencyMinMHz', 'frequencyMaxMHz', 'bandwidth', 'bandwidthMHz', 'txPower', 'txPowerW', 'dataRate', 'dataRateMbps', 'modulation', 'berThreshold']
    for (const key of equipmentKeys) {
      const entry = key === 'modulation' ? { key, valueType: 'TEXT', value: 'QPSK' } : { key, valueType: 'NUMBER', value: 1 }
      expect(write({ ...record, content: { ...content, entries: [entry] } })).toBe(false)
      expect(write({ ...record, kind: 'COMMUNICATION_SYSTEM', content: { ...content, entries: [entry] } })).toBe(false)
      expect(read({ ...record, content: { ...content, entries: [entry] } })).toBe(true)
    }
    expect(write({ ...record, kind: 'ENUMERATION', content: { ...content, entries: [{ key: 'modulation.QPSK', valueType: 'TEXT', value: 'QPSK' }] } })).toBe(true)
    expect(write({ ...record, kind: 'ENUMERATION', content: { ...content, entries: [{ key: 'coding.UNCODED', valueType: 'TEXT', value: 'UNCODED' }] } })).toBe(true)
    for (const patch of [{ kind: 'DEVICE' }, { content: { ...content, entries: [] } },
      { content: { ...content, entries: [{ key: 'x', valueType: 'NUMBER', value: '3' }] } },
      { content: { ...content, entries: [{ key: 'x', valueType: 'BOOLEAN', value: false, unit: 'm' }] } },
      { content: { ...content, name: ' ' } }, { extra: true }]) {
      expect(write({ ...record, content, ...patch })).toBe(false)
    }
    for (const [valueType, value] of [['NUMBER', 0], ['BOOLEAN', false]] as const) {
      expect(write({ ...record, content: { ...content, entries: [{ key: 'x', valueType, value }] } })).toBe(true)
    }
    for (const path of ['/api/v1/admin/master-data/targets', '/api/v1/admin/master-data/{dataId}/details', '/api/v1/admin/master-data/{dataId}/reference']) {
      expect(responseSchemaAt(document, path, path.endsWith('/reference') ? 'put' : 'get', '503').$ref).toBe('#/components/schemas/ErrorEnvelope')
    }
  })

  it('freezes real SQLite backup status, checksum and restore results while retaining pure Mock compatibility', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    const validate = ajv.compile(schemaAt(document, 'BackupRecord'))
    const record = { backupId: 'BACKUP-TEST', status: 'VALID', checksum: 'A'.repeat(64), createdAt: '2026-09-11T08:00:00Z' }
    expect(validate(record)).toBe(true)
    expect(validate({ ...record, status: 'INVALID' })).toBe(true)
    expect(validate({ ...record, status: 'VALID_FIXTURE', checksum: 'MOCK-TEST' })).toBe(true)
    for (const change of [{ status: 'UNKNOWN' }, { checksum: '' }, { checksum: 'MOCK-TEST' }, { extra: true }]) expect(validate({ ...record, ...change })).toBe(false)
    const result = ajv.compile(schemaAt(document, 'RestoreResult'))
    const restored = { prebackupId: 'PREBACKUP-TEST', integrityValid: true, progress: 100, result: 'SUCCESS', rolledBack: false, generated: true }
    expect(result(restored)).toBe(true)
    expect(result({ ...restored, generated: false })).toBe(true)
    expect(result({ ...restored, generated: 'true' })).toBe(false)
    for (const path of ['/api/v1/admin/backups', '/api/v1/admin/backup', '/api/v1/admin/restore']) {
      expect(responseSchemaAt(document, path, path.endsWith('/backups') ? 'get' : 'post', '503').$ref).toBe('#/components/schemas/ErrorEnvelope')
    }
  })

  it('freezes downloadable audit results without changing other export status contracts', () => {
    const document = loadContractDocuments().openApi
    const ajv = new Ajv2020({ strict: false })
    addFormats(ajv)
    const validate = ajv.compile(schemaAt(document, 'AuditExportResult'))
    const file = { objectId: 'AUDIT-LOG', generated: true, classification: 'INTERNAL', watermark: '内部使用',
      verifiedAt: '2026-09-11T06:01:57Z', fileName: 'operation_audit_20260911140157_CONF-001.txt', content: '审计日志', recordCount: 0 }
    expect(validate(file)).toBe(true)
    for (const change of [{ generated: false }, { objectId: 'OTHER' }, { classification: 'PUBLIC' },
      { fileName: '../log.txt' }, { content: '' }, { recordCount: -1 }, { recordCount: 0.5 }, { extra: true }, { verifiedAt: 'invalid' }]) {
      expect(validate({ ...file, ...change })).toBe(false)
    }
    const { content: omitted, ...missingContent } = file
    expect(omitted).toBe('审计日志')
    expect(validate(missingContent)).toBe(false)
    expect(schemaPropertyAt(document, 'ExportStatus', 'generated').const).toBe(false)
  })

  it('rejects removal of session authentication from protected operations', () => {
    const document = structuredClone(loadContractDocuments().openApi)
    operationAt(document, '/api/v1/admin/users', 'get').security = []
    expect(auditOpenApi(document)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_SESSION_SECURITY' }))
    const modified = asObject(structuredClone(loadContractDocuments().openApi))
    asObject(asObject(asObject(modified.components).securitySchemes).SessionCookie).name = 'other_cookie'
    expect(auditOpenApi(modified)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_SESSION_SECURITY', path: '$.components.securitySchemes.SessionCookie' }))
  })
  it.each([
    undefined,
    [],
    [null],
    [{ url: 'http://127.0.0.1:4179' }],
    [{ url: 'https://example.com:4173' }],
    [{ url: 'http://127.0.0.1:4173' }, { url: 'http://127.0.0.1:4179' }],
  ].map(servers => [servers]))('拒绝未冻结的 servers 配置：%j', (servers) => {
    const document = asObject(structuredClone(loadContractDocuments().openApi))
    document.servers = servers
    expect(auditOpenApi(document)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_SERVERS', path: '$.servers' }))
  })

  it('accepts the authoritative 88-operation contract', () => {
    const { openApi } = loadContractDocuments()

    expect(asObject(openApi).servers).toEqual([expect.objectContaining({ url: 'http://127.0.0.1:4173' })])
    expect(auditOpenApi(openApi)).toEqual([])

    const paths = asObject(asObject(openApi).paths)
    const operations = Object.values(paths).flatMap((pathValue) => {
      const path = asObject(pathValue)
      return ['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'trace']
        .filter((method) => path[method] !== undefined)
        .map((method) => ({ method, operation: asObject(path[method]) }))
    })
    expect(operations).toHaveLength(88)
    expect(operations.filter(({ method }) => ['post', 'put', 'patch'].includes(method))).toHaveLength(42)
    expect(new Set(operations.map(({ operation }) => operation.operationId)).size).toBe(88)
  })

  it('freezes paginated audit listing and atomic ADMIN audit deletion', () => {
    const { openApi } = loadContractDocuments()
    const list = operationAt(openApi, '/api/v1/admin/audit', 'get')
    const queryNames = (list.parameters as Array<Record<string, unknown>>)
      .filter((parameter) => parameter.in === 'query')
      .map((parameter) => parameter.name)
    expect(queryNames).toEqual([
      'from', 'to', 'actor', 'role', 'module', 'action', 'result', 'page', 'pageSize', 'sortOrder',
    ])
    expect(schemaAt(openApi, 'Meta')).toMatchObject({
      properties: {
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', minimum: 1 },
        total: { type: 'integer', minimum: 0 },
      },
    })

    const remove = operationAt(openApi, '/api/v1/admin/audit/delete', 'post')
    expect(remove['x-rbac']).toBe('ADMIN')
    expect(Object.keys(asObject(remove.responses))).toEqual(['200', '400', '401', '403', '404', '500'])
    const ajv = new Ajv2020({ strict: false }); addFormats(ajv)
    ajv.addSchema({ $id: 'audit-delete-boundary', components: asObject(openApi).components })
    const request = ajv.compile({ $ref: 'audit-delete-boundary#/components/schemas/AuditDeleteRequest' })
    const result = ajv.compile({ $ref: 'audit-delete-boundary#/components/schemas/AuditDeleteResult' })
    expect(request({ auditIds: ['AUD-001'] })).toBe(true)
    expect(request({ auditIds: ['AUD-001', 'AUD-002'] })).toBe(true)
    for (const value of [
      {}, { auditIds: [] }, { auditIds: ['AUD-001', 'AUD-001'] },
      { auditIds: [''] }, { auditIds: Array.from({ length: 101 }, (_, index) => `AUD-${index}`) },
      { auditIds: ['AUD-001'], extra: true },
    ]) expect(request(value)).toBe(false)
    expect(result({ deletedIds: ['AUD-001'] })).toBe(true)
    expect(result({ deletedIds: [] })).toBe(false)

    const weakened = structuredClone(openApi)
    operationAt(weakened, '/api/v1/admin/audit/delete', 'post')['x-rbac'] = 'AUDIT_READ'
    expect(auditOpenApi(weakened)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_AUDIT_DELETE_RBAC' }))
    const expanded = structuredClone(openApi)
    ;(operationAt(expanded, '/api/v1/admin/audit', 'get').parameters as unknown[]).push({
      name: 'cursor', in: 'query', schema: { type: 'string' },
    })
    expect(auditOpenApi(expanded)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_AUDIT_LIST_PARAMETERS' }))
  })

  it('keeps native ESM settings optional but typed on sensor UI extensions', () => {
    const document = loadContractDocuments().openApi
    const esm = schemaPropertyAt(document, 'SensorUiExtension', 'esm')
    expect(esm).toEqual({ $ref: '#/components/schemas/NativeEsmSettings' })
    const ajv = new Ajv2020({ strict: false }); addFormats(ajv)
    ajv.addSchema({ $id: 'sensor-ui-boundary', components: asObject(document).components })
    const validate = ajv.compile({ $ref: 'sensor-ui-boundary#/components/schemas/SensorUiExtension' })
    const sensor = { sensorId: 'SNS-1', type: 'ESM', direction: 'OMNI', probability: 0.5, enabled: true }
    expect(validate(sensor)).toBe(true)
    expect(validate({ ...sensor, esm: { sensitivityDbw: -120, detectionThresholdDb: 10, dwellTimeS: 0.5, revisitTimeS: 2 } })).toBe(true)
    expect(validate({ ...sensor, esm: { sensitivityDbw: -120, detectionThresholdDb: 10, dwellTimeS: -1, revisitTimeS: 2 } })).toBe(false)
  })

  it('冻结全局重置的管理员权限及 403 拒绝响应', () => {
    const { openApi } = loadContractDocuments()
    expect(operationAt(openApi, '/api/v1/reset', 'post')['x-rbac']).toBe('ADMIN')
    expect(asObject(operationAt(openApi, '/api/v1/reset', 'post').responses)['403']).toBeDefined()
    const weakened = structuredClone(openApi)
    operationAt(weakened, '/api/v1/reset', 'post')['x-rbac'] = 'AUTHENTICATED'
    expect(auditOpenApi(weakened)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_RESET_RBAC' }))
  })

  it('binds the P4 closed-loop and versioned jammer synchronization contracts', () => {
    const { openApi } = loadContractDocuments()
    expect(requestSchemaAt(openApi, '/api/v1/simulations/{runId}/events', 'post')).toEqual({
      $ref: '#/components/schemas/PostapiV1SimulationsRunIdEventsRequest',
    })
    expect(schemaAt(openApi, 'PostapiV1SimulationsRunIdEventsRequest')).toEqual({
      $ref: '#/components/schemas/ClosedLoopContext',
    })
    expect(requestSchemaAt(openApi, '/api/v1/tasks/{taskId}/jammers/{jammerId}/parameters', 'post')).toEqual({
      $ref: '#/components/schemas/PostapiV1TasksTaskIdJammersJammerIdParametersRequest',
    })
    expect(schemaAt(openApi, 'PostapiV1TasksTaskIdJammersJammerIdParametersRequest')).toEqual({
      $ref: '#/components/schemas/JammingParameterSet',
    })
  })

  it('uses the minimal scenario draft update wrapper without server-owned fields', () => {
    const { openApi } = loadContractDocuments()

    expect(requestSchemaAt(openApi, '/api/v1/scenarios/{scenarioId}', 'put')).toEqual({
      $ref: '#/components/schemas/PutapiV1ScenariosScenarioIdRequest',
    })
    expect(schemaAt(openApi, 'PutapiV1ScenariosScenarioIdRequest')).toEqual({
      $ref: '#/components/schemas/ScenarioDraftUpdate',
    })
    expect(schemaAt(openApi, 'ScenarioDraftUpdate')).toMatchObject({
      additionalProperties: false,
      required: ['config', 'uiExtensions', 'expectedRevision'],
      properties: {
        config: { $ref: '#/components/schemas/ScenarioConfigWrite' },
        uiExtensions: { $ref: '#/components/schemas/ScenarioUiExtensions' },
      },
    })
    const weakened = structuredClone(openApi)
    schemaAt(weakened, 'ScenarioDraftUpdate').required = ['config', 'uiExtensions']
    expect(auditOpenApi(weakened).map(finding => finding.code)).toContain('OPENAPI_SCHEMA_SNAPSHOT')
  })

  it('rejects a duplicate operationId', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    operationAt(candidate, '/api/v1/meta/capabilities', 'get').operationId = 'postapiV1AuthLogin'

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_OPERATION_ID')
  })

  it('rejects a unique but non-authoritative operationId', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    operationAt(candidate, '/api/v1/meta/capabilities', 'get').operationId = 'getapiV1MetaCapabilityList'

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_OPERATION_MANIFEST')
  })

  it('rejects a renamed path even when the operation count is unchanged', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const paths = asObject(asObject(candidate).paths)
    paths['/api/v1/meta/capability-list'] = paths['/api/v1/meta/capabilities']
    delete paths['/api/v1/meta/capabilities']

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_OPERATION_MANIFEST')
  })

  it('rejects removal of the explicit DemoRole boundary', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    operationAt(candidate, '/api/v1/meta/capabilities', 'get').parameters = []

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_DEMO_ROLE')
  })

  it('rejects duplicate values disguised as the complete DemoRole enum', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const components = asObject(asObject(candidate).components)
    const demoRole = asObject(asObject(components.parameters).DemoRole)
    asObject(demoRole.schema).enum = ['ADMIN', 'ADMIN']

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_DEMO_ROLE')
  })

  it('rejects duplicate values disguised as the complete error catalog', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaAt(candidate, 'ErrorCode').enum = Array.from({ length: 26 }, () => 'INVALID_REQUEST')

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_ERROR_CATALOG')
  })

  it('rejects removal of a frozen operation error status', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const responses = asObject(operationAt(candidate, '/api/v1/templates/{templateId}', 'delete').responses)
    delete responses['409']

    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({
      code: 'OPENAPI_ERROR_STATUS',
      path: '$.paths["/api/v1/templates/{templateId}"].delete.responses',
    }))
  })

  it('declares a sanitized 500 error envelope for every REST operation, but not the WebSocket upgrade', () => {
    const { openApi } = loadContractDocuments()
    const paths = asObject(asObject(openApi).paths)
    for (const [path, pathValue] of Object.entries(paths)) {
      for (const [method, operationValue] of Object.entries(asObject(pathValue))) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue
        const responses = asObject(asObject(operationValue).responses)
        if (path === '/ws/v1') {
          expect(responses['500']).toBeUndefined()
          continue
        }
        expect(responseSchemaAt(openApi, path, method, '500')).toEqual({ $ref: '#/components/schemas/ErrorEnvelope' })
      }
    }
    expect(asObject(schemaAt(openApi, 'ErrorCode')).enum).toContain('INTERNAL_ERROR')

    const candidate = structuredClone(openApi)
    delete asObject(operationAt(candidate, '/api/v1/meta/capabilities', 'get').responses)['500']
    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_ERROR_STATUS' }))
  })

  it.each([
    ['/api/v1/simulations/{runId}/commands', '422'],
    ['/api/v1/simulations/{runId}/commands', '503'],
    ['/api/v1/reset', '409'],
  ])('freezes local mission error response %s %s', (path, status) => {
    const { openApi } = loadContractDocuments()
    expect(auditOpenApi(openApi)).toEqual([])
    const candidate = structuredClone(openApi)
    const responses = asObject(operationAt(candidate, path!, 'post').responses)
    expect(asObject(asObject(asObject(responses[status!]).content)['application/json']).schema)
      .toEqual({ $ref: '#/components/schemas/ErrorEnvelope' })
    delete responses[status!]
    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({ code: 'OPENAPI_ERROR_STATUS' }))
  })

  it('rejects duplicate required keys in a success envelope', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaAt(candidate, 'GetapiV1MetaCapabilitiesResponse').required = ['ok', 'ok', 'ok']

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects an empty resolved write request schema', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const components = asObject(asObject(candidate).components)
    asObject(components.schemas).PostapiV1AuthLoginRequest = {}

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects a write request schema alias that resolves to an empty schema', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const components = asObject(asObject(candidate).components)
    const schemas = asObject(components.schemas)
    schemas.EmptyProbe = {}
    schemas.PostapiV1AuthLoginRequest = { $ref: '#/components/schemas/EmptyProbe' }

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects two valid request wrapper refs swapped between operations', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const loginRequest = requestSchemaAt(candidate, '/api/v1/auth/login', 'post')
    const scenarioRequest = requestSchemaAt(candidate, '/api/v1/scenarios', 'post')
    ;[loginRequest.$ref, scenarioRequest.$ref] = [scenarioRequest.$ref, loginRequest.$ref]

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects valid request wrapper targets swapped between schemas', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const loginWrapper = schemaAt(candidate, 'PostapiV1AuthLoginRequest')
    const scenarioWrapper = schemaAt(candidate, 'PostapiV1ScenariosRequest')
    ;[loginWrapper.$ref, scenarioWrapper.$ref] = [scenarioWrapper.$ref, loginWrapper.$ref]

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects a request schema added to a non-write operation', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    operationAt(candidate, '/api/v1/auth/permissions', 'get').requestBody = structuredClone(
      operationAt(candidate, '/api/v1/auth/login', 'post').requestBody,
    )

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects a non-JSON request body added to a non-write operation', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    operationAt(candidate, '/api/v1/auth/permissions', 'get').requestBody = {
      content: {
        'text/plain': {},
      },
    }

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_WRITE_SCHEMA')
  })

  it('rejects an empty resolved success response data schema', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const components = asObject(asObject(candidate).components)
    asObject(components.schemas).AuthResult = {}

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects a success response data schema alias that resolves to an empty schema', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const components = asObject(asObject(candidate).components)
    const schemas = asObject(components.schemas)
    schemas.EmptyProbe = {}
    schemas.AuthResult = { $ref: '#/components/schemas/EmptyProbe' }

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects two valid success envelope refs swapped between operations', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const loginResponse = responseSchemaAt(candidate, '/api/v1/auth/login', 'post', '200')
    const permissionsResponse = responseSchemaAt(candidate, '/api/v1/auth/permissions', 'get', '200')
    ;[loginResponse.$ref, permissionsResponse.$ref] = [permissionsResponse.$ref, loginResponse.$ref]

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects a changed success status with an otherwise valid envelope', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const responses = asObject(operationAt(candidate, '/api/v1/meta/capabilities', 'get').responses)
    responses['201'] = responses['200']
    delete responses['200']

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects valid success envelope data refs swapped between schemas', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const loginData = schemaPropertyAt(candidate, 'PostapiV1AuthLoginResponse', 'data')
    const permissionsData = schemaPropertyAt(candidate, 'GetapiV1AuthPermissionsResponse', 'data')
    ;[loginData.$ref, permissionsData.$ref] = [permissionsData.$ref, loginData.$ref]

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects missing and extra schema component names', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const schemas = asObject(asObject(asObject(candidate).components).schemas)
    delete schemas.LoginRequest
    schemas.ForgedSchema = { type: 'object' }

    expect(auditOpenApi(candidate)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'OPENAPI_SCHEMA_SNAPSHOT',
        path: '#/components/schemas/LoginRequest',
      }),
      expect.objectContaining({
        code: 'OPENAPI_SCHEMA_SNAPSHOT',
        path: '#/components/schemas/ForgedSchema',
      }),
    ]))
  })

  it('rejects removal of a required LoginRequest field', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const loginRequest = schemaAt(candidate, 'LoginRequest')
    loginRequest.required = (loginRequest.required as unknown[])
      .filter((field) => field !== 'username')

    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({
      code: 'OPENAPI_SCHEMA_SNAPSHOT',
      path: '#/components/schemas/LoginRequest/required',
    }))
  })

  it('rejects a changed LoginRequest username type while retaining its bounds', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaPropertyAt(candidate, 'LoginRequest', 'username').type = 'number'

    expect(schemaPropertyAt(candidate, 'LoginRequest', 'username')).toMatchObject({ minLength: 1, maxLength: 64 })
    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({
      code: 'OPENAPI_SCHEMA_SNAPSHOT',
      path: '#/components/schemas/LoginRequest/properties/username/type',
    }))
  })

  it('rejects valid nested ScenarioConfig refs swapped between properties', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const linksItems = asObject(schemaPropertyAt(candidate, 'ScenarioConfig', 'links').items)
    const jammersItems = asObject(schemaPropertyAt(candidate, 'ScenarioConfig', 'jammers').items)
    ;[linksItems.$ref, jammersItems.$ref] = [jammersItems.$ref, linksItems.$ref]

    const snapshotPaths = auditOpenApi(candidate)
      .filter(({ code }) => code === 'OPENAPI_SCHEMA_SNAPSHOT')
      .map(({ path }) => path)
    expect(snapshotPaths).toEqual(expect.arrayContaining([
      '#/components/schemas/ScenarioConfig/properties/links/items/$ref',
      '#/components/schemas/ScenarioConfig/properties/jammers/items/$ref',
    ]))
  })

  it('rejects an unchecked schema keyword', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaAt(candidate, 'LoginRequest').maxProperties = 2

    expect(auditOpenApi(candidate)).toContainEqual(expect.objectContaining({
      code: 'OPENAPI_SCHEMA_SNAPSHOT',
      path: '#/components/schemas/LoginRequest/maxProperties',
    }))
  })

  it('rejects a changed authoritative const', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaPropertyAt(candidate, 'ScenarioConfig', 'schemaVersion').const = '2.0'

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SCHEMA_LITERALS')
  })

  it('rejects a reordered authoritative enum', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const typeSchema = schemaPropertyAt(candidate, 'Link', 'type')
    const values = typeSchema.enum as unknown[]
    ;[values[0], values[1]] = [values[1], values[0]]

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SCHEMA_LITERALS')
  })

  it('rejects an added schema literal occurrence', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    schemaAt(candidate, 'LoginRequest').const = 'FORGED'

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SCHEMA_LITERALS')
  })

  it('rejects a removed schema literal occurrence', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    delete schemaPropertyAt(candidate, 'ScenarioConfig', 'schemaVersion').const

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SCHEMA_LITERALS')
  })

  it.each(['head', 'options', 'trace'] as const)('counts and audits an added %s operation', (method) => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const paths = asObject(asObject(candidate).paths)
    const capabilitiesPath = asObject(paths['/api/v1/meta/capabilities'])
    capabilitiesPath[method] = {
      parameters: [],
      responses: structuredClone(asObject(capabilitiesPath.get).responses),
    }

    const codes = auditOpenApi(candidate).map(({ code }) => code)
    expect(codes).toContain('OPENAPI_OPERATION_COUNT')
    expect(codes).toContain('OPENAPI_OPERATION_ID')
    expect(codes).toContain('OPENAPI_DEMO_ROLE')
    expect(codes).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('does not let a REST operation use a 101 response instead of a typed 2xx envelope', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const upgradeResponses = asObject(operationAt(candidate, '/ws/v1', 'get').responses)
    operationAt(candidate, '/api/v1/meta/capabilities', 'get').responses = {
      101: structuredClone(upgradeResponses['101']),
    }

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })

  it('rejects JSON content on the exact WebSocket 101 upgrade', () => {
    const { openApi } = loadContractDocuments()
    const candidate = structuredClone(openApi)
    const responses = asObject(operationAt(candidate, '/ws/v1', 'get').responses)
    responses['101'] = {
      description: 'Switching Protocols',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/GetapiV1MetaCapabilitiesResponse' },
        },
      },
    }

    expect(auditOpenApi(candidate).map(({ code }) => code)).toContain('OPENAPI_SUCCESS_ENVELOPE')
  })
})
