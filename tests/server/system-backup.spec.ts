// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import type { User } from '../../src/contracts/domain-models'
import { createBackupFixture } from '../fixtures/system-backup'
const { DatabaseSync } = await import('node:' + 'sqlite')
const { join } = await import('node:' + 'path')
const { existsSync, readFileSync, writeFileSync } = await import('node:' + 'fs')
const { createHash } = await import('node:' + 'crypto')
const { Worker } = await import('node:' + 'worker_threads')
const { RuntimeConfigSqliteStorage } = await import('../../server/local/' + 'runtime-config-sqlite.js')
const { SystemBackupSqliteStorage } = await import('../../server/local/' + 'system-backup-sqlite.js')
const { SYSTEM_TABLES } = await import('../../server/local/' + 'system-backup-validation.js')
const { createMockServer } = await import('../../server/' + 'app.js')
const { default: request } = await import('super' + 'test')
const { once } = await import('node:' + 'events')

let fixture: ReturnType<typeof createBackupFixture> | undefined
afterEach(() => { fixture?.close(); fixture = undefined; vi.restoreAllMocks(); vi.useRealTimers() })
const setup = () => (fixture = createBackupFixture())

type SnapshotTable = { scope: string; table: string; sql: string; rows: Record<string, unknown>[] }

function readPackage(f: ReturnType<typeof setup>, id: string) {
  const db = new DatabaseSync(join(f.backup.directory, `${id}.system.db`), { readOnly: true })
  try {
    const row = db.prepare('SELECT format, payload FROM snapshot').get()!
    return { format: row.format, tables: JSON.parse(String(row.payload)) as SnapshotTable[] }
  } finally { db.close() }
}

function expectScopedPackage(f: ReturnType<typeof setup>, id: string) {
  const { format, tables } = readPackage(f, id)
  expect(format).toBe('SYSTEM_SQLITE_V2')
  expect(new Set(tables.map(({ scope }) => scope))).toEqual(new Set(['main', 'access', 'archives', 'settings']))
}

function createLegacyPackage(f: ReturnType<typeof setup>, id: string) {
  expect(f.backup.backup(id).ok).toBe(true)
  const { tables } = readPackage(f, id)
  for (const [scope, filename] of [['equipment', 'equipment.db'], ['master', 'master-data.db']] as const) {
    const db = new DatabaseSync(join(f.directory, filename), { readOnly: true })
    try {
      for (const table of SYSTEM_TABLES[scope]) {
        const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table)
        tables.push({ scope, table, sql: String(schema?.sql), rows: db.prepare(`SELECT * FROM ${table}`).all() })
      }
    } finally { db.close() }
  }
  const path = join(f.backup.directory, `${id}.system.db`)
  const snapshot = new DatabaseSync(path)
  try { snapshot.prepare("UPDATE snapshot SET format='SYSTEM_SQLITE_V1', payload=?").run(JSON.stringify(tables)) }
  finally { snapshot.close() }
  const checksum = createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase()
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try { catalog.prepare("UPDATE system_backups SET format='SYSTEM_SQLITE_V1', checksum=? WHERE backup_id=?").run(checksum, id) }
  finally { catalog.close() }
  return path
}

it('账号关联事务与完整系统备份恢复兼容，恢复后仍可同步删除绑定', () => {
  const f = setup()
  f.auth.connectAccessControl(f.access)
  const user = { userId: 'USR-BOUND', username: 'bound', role: 'OPERATOR', status: 'ACTIVE' }
  f.auth.save(user, 'Bound-test-1234')
  f.access.save({ version: 2, profiles: [{ profileId: 'READ', name: '只读态势', baseRole: 'OPERATOR', permissions: ['BUSINESS_READ'], menuPaths: ['/situation'] }], assignments: [{ userId: user.userId, profileId: 'READ' }] }, 1)
  const before = f.access.load()
  expect(f.backup.backup('ACCOUNT-ROLES').ok).toBe(true)
  f.auth.save({ ...user, role: 'ADMIN' })
  expect(f.access.load().assignments).toEqual([])
  expect(f.backup.restore('ACCOUNT-ROLES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(f.auth.list()).toContainEqual({ ...user, displayName: user.username })
  expect(f.access.load()).toEqual(before)
  f.auth.delete(user.userId)
  expect(f.access.load().assignments).toEqual([])
})

it('系统备份和恢复前预备份排除装备及基础数据，恢复归档和白名单配置并保留审计', () => {
  const f = setup()
  expect(f.backup.backup('SCOPED', '系统备份')).toMatchObject({ ok: true, data: { name: '系统备份', format: 'SYSTEM_SQLITE_V2' } })
  expectScopedPackage(f, 'SCOPED')
  const master = f.master.load()[0]!
  expect(f.master.save({ ...master, version: 2, content: { ...master.content!, name: '新名称' } }, 1)).toBe(true)
  const radio = f.equipment.load()[0]!
  expect(f.equipment.save({ ...radio, version: 2, modulation: 'QPSK' }, 1)).toBe(true)
  const originalConfig = f.settings.load()
  const configDb = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  configDb.prepare('UPDATE runtime_config SET value=?').run(JSON.stringify({ eventPath: null, positionPath: null }))
  configDb.close()
  f.auth.save({ userId: 'USER-LATER', username: 'later', role: 'OPERATOR', status: 'ACTIVE' }, '123456')
  const archiveDb = new DatabaseSync(join(f.directory, 'archives.db'))
  archiveDb.exec('DELETE FROM local_archives'); archiveDb.close()
  f.auth.appendAudit({ actor: 'admin', role: 'ADMIN', module: 'BACKUP_RESTORE', action: 'AFTER', result: 'SUCCESS', occurredAt: f.auth.time(), immutableFixture: true })
  const audit = f.auth.readAudit()
  const restored = f.backup.restore('SCOPED')
  expect(restored).toMatchObject({ ok: true, data: { result: 'SUCCESS', generated: true, integrityValid: true, progress: 100 } })
  if (!restored.ok) throw new Error('恢复失败。')
  expectScopedPackage(f, restored.data.prebackupId)
  expect(f.master.load()[0]).toMatchObject({ version: 2, content: { name: '新名称' } })
  expect(f.master.details('DICT-TEST').history).toHaveLength(2)
  expect(f.master.details('DICT-TEST').references).toHaveLength(1)
  expect(f.equipment.load()[0]).toMatchObject({ version: 2, modulation: 'QPSK' })
  expect(f.auth.list().some((user: User) => user.userId === 'USER-LATER')).toBe(false)
  expect(f.archive.get(f.archived.archiveId)?.record.name).toBe('测试归档')
  expect(f.settings.load()).toEqual(originalConfig)
  expect(f.auth.readAudit()).toEqual(audit)
  expect(f.backup.listBackups()).toHaveLength(2)
  const reopened = new SystemBackupSqliteStorage(f.path)
  try { expect(reopened.listBackups()).toHaveLength(2) } finally { reopened.close() }
})

it('同名备份不覆盖，非法编号或名称拒绝，现有文件不删除', () => {
  const f = setup()
  expect(f.backup.backup('../bad')).toMatchObject({ ok: false, status: 422 })
  expect(f.backup.backup('A', '  ')).toMatchObject({ ok: false, status: 422 })
  const file = join(f.backup.directory, 'A.system.db')
  writeFileSync(file, 'existing')
  expect(f.backup.backup('A')).toMatchObject({ ok: false, status: 409 })
  expect(readFileSync(file, 'utf8')).toBe('existing')
  expect(f.backup.backup('B').ok).toBe(true)
  expect(f.backup.backup('B')).toMatchObject({ ok: false, status: 409 })
})

it('目录登记失败补偿本次文件，解锁后同编号重试成功', () => {
  const f = setup()
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  catalog.exec('BEGIN IMMEDIATE')
  try {
    expect(f.backup.backup('RETRY')).toMatchObject({ ok: false, status: 503 })
    expect(existsSync(join(f.backup.directory, 'RETRY.system.db'))).toBe(false)
  } finally { catalog.exec('ROLLBACK'); catalog.close() }
  expect(f.backup.backup('RETRY').ok).toBe(true)
})

it('同一事务捕获多库快照后释放写锁，再做校验和文件写入', async () => {
  const f = setup()
  const expected = f.settings.load()
  const marker = join(f.directory, 'snapshot-captured')
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    const { existsSync } = require('node:fs')
    const { DatabaseSync } = require('node:sqlite')
    while (!existsSync(workerData.marker)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    const start = performance.now()
    const db = new DatabaseSync(workerData.path)
    try {
      db.exec('PRAGMA busy_timeout=1000')
      db.prepare("UPDATE runtime_config SET value=json_set(value, '$.eventPath', NULL)").run()
      parentPort.postMessage({ ok: true, elapsedMs: performance.now() - start })
    } catch (error) {
      parentPort.postMessage({ ok: false, elapsedMs: performance.now() - start, message: String(error) })
    } finally { db.close() }
  `, { eval: true, workerData: { marker, path: join(f.directory, 'runtime-config.db') } })
  const completed = new Promise<{ ok: boolean; elapsedMs: number; message?: string }>((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
  })
  const backup = f.backup as unknown as { validate(tables: unknown, mode?: string, format?: string): SnapshotTable[] }
  const validate = backup.validate.bind(backup)
  let delayed = false
  vi.spyOn(backup, 'validate').mockImplementation((tables, mode, format) => {
    if (!delayed) {
      delayed = true
      writeFileSync(marker, 'captured')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
    }
    return validate(tables, mode, format)
  })
  try {
    expect(f.backup.backup('CONCURRENT')).toMatchObject({ ok: true, data: { status: 'VALID' } })
    const write = await completed
    console.info(`备份快照后并发写入耗时 ${write.elapsedMs.toFixed(1)} ms`)
    expect(write).toMatchObject({ ok: true })
    expect(write.elapsedMs).toBeLessThan(500)
    expect(f.settings.load().eventPath).toBeNull()
    const saved = readPackage(f, 'CONCURRENT').tables.find(table => table.table === 'runtime_config')?.rows[0]?.value
    expect(JSON.parse(String(saved))).toEqual(expected)
  } finally { await worker.terminate() }
})

it('多库捕获期间并发写入等待同一快照事务，随后成功提交', async () => {
  const f = setup()
  const admin = f.auth.list()[0]!
  f.auth.save({ ...admin, displayName: '原显示名' })
  const gate = new Int32Array(new SharedArrayBuffer(4))
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    const { DatabaseSync } = require('node:sqlite')
    const gate = new Int32Array(workerData.gate)
    Atomics.wait(gate, 0, 0)
    const start = performance.now()
    Atomics.store(gate, 0, 2)
    Atomics.notify(gate, 0)
    const db = new DatabaseSync(workerData.main)
    try {
      db.exec('PRAGMA busy_timeout=2000')
      db.prepare('ATTACH DATABASE ? AS settings').run(workerData.settings)
      db.exec('BEGIN IMMEDIATE')
      db.prepare("UPDATE users SET display_name='事务后新值' WHERE user_id=?").run(workerData.userId)
      db.prepare('UPDATE settings.runtime_config SET environment=environment').run()
      db.exec('COMMIT')
      parentPort.postMessage({ ok: true, elapsedMs: performance.now() - start })
    } catch (error) {
      parentPort.postMessage({ ok: false, elapsedMs: performance.now() - start, message: String(error) })
    } finally { db.close() }
  `, { eval: true, workerData: { gate: gate.buffer, main: f.path, userId: admin.userId, settings: join(f.directory, 'runtime-config.db') } })
  const completed = new Promise<{ ok: boolean; elapsedMs: number; message?: string }>((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
  })
  const backup = f.backup as unknown as { capture(): unknown }
  const capture = backup.capture.bind(backup)
  vi.spyOn(backup, 'capture').mockImplementation(() => {
    Atomics.store(gate, 0, 1)
    Atomics.notify(gate, 0)
    Atomics.wait(gate, 0, 1, 1000)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    return capture()
  })
  try {
    expect(f.backup.backup('LOCK-WAIT')).toMatchObject({ ok: true, data: { status: 'VALID' } })
    const write = await completed
    console.info(`备份捕获期间并发写锁等待 ${write.elapsedMs.toFixed(1)} ms`)
    expect(write).toMatchObject({ ok: true })
    expect(write.elapsedMs).toBeGreaterThan(150)
    expect(f.auth.list().find((user: User) => user.userId === admin.userId)?.displayName).toBe('事务后新值')
    const saved = readPackage(f, 'LOCK-WAIT').tables.find(table => table.table === 'users')?.rows.find(row => row.user_id === admin.userId)
    expect(saved?.display_name).toBe('原显示名')
  } finally { await worker.terminate() }
})

it('测量恢复前预备份持锁期间的并发写入等待', async () => {
  const f = setup()
  expect(f.backup.backup('RESTORE-SOURCE').ok).toBe(true)
  const gate = new Int32Array(new SharedArrayBuffer(4))
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads')
    const { DatabaseSync } = require('node:sqlite')
    const gate = new Int32Array(workerData.gate)
    Atomics.wait(gate, 0, 0)
    const start = performance.now()
    Atomics.store(gate, 0, 2); Atomics.notify(gate, 0)
    const db = new DatabaseSync(workerData.path)
    try {
      db.exec('PRAGMA busy_timeout=2000')
      db.prepare("UPDATE master_data SET data_json=json_set(data_json, '$.content.name', '恢复后写入')").run()
      parentPort.postMessage({ ok: true, elapsedMs: performance.now() - start })
    } catch (error) { parentPort.postMessage({ ok: false, elapsedMs: performance.now() - start, message: String(error) }) }
    finally { db.close() }
  `, { eval: true, workerData: { gate: gate.buffer, path: join(f.directory, 'master-data.db') } })
  const completed = new Promise<{ ok: boolean; elapsedMs: number; message?: string }>((resolve, reject) => {
    worker.once('message', resolve); worker.once('error', reject)
  })
  const backup = f.backup as unknown as { writeSnapshot(id: string, name: string, tables: unknown, mode?: string): unknown }
  const writeSnapshot = backup.writeSnapshot.bind(backup)
  vi.spyOn(backup, 'writeSnapshot').mockImplementation((id, name, tables, mode) => {
    if (id.startsWith('PREBACKUP-')) {
      Atomics.store(gate, 0, 1); Atomics.notify(gate, 0)
      Atomics.wait(gate, 0, 1, 1000)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
    }
    return writeSnapshot(id, name, tables, mode)
  })
  try {
    expect(f.backup.restore('RESTORE-SOURCE')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
    const write = await completed
    console.info(`恢复前预备份持锁时并发写入耗时 ${write.elapsedMs.toFixed(1)} ms`)
    expect(write).toMatchObject({ ok: true })
    expect(write.elapsedMs).toBeGreaterThan(150)
  } finally { await worker.terminate() }
})

it('损坏备份不可恢复，保留恢复前备份和当前数据；未知编号明确拒绝', () => {
  const f = setup()
  f.backup.backup('CORRUPT')
  writeFileSync(join(f.backup.directory, 'CORRUPT.system.db'), 'broken')
  expect(f.backup.listBackups()[0]?.status).toBe('INVALID')
  expect(f.backup.restore('CORRUPT')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false, rolledBack: false } })
  expect(f.master.load()[0]?.content?.name).toBe('测试字典')
  expect(f.backup.listBackups()).toHaveLength(2)
  expect(f.backup.restore('UNKNOWN')).toMatchObject({ ok: false, status: 404 })
})

it('当前库业务不合规仍保存原始预备份并恢复有效来源，原始预备份不能作为有效来源', () => {
  const f = setup()
  const expected = f.settings.load()
  expect(f.backup.backup('VALID-SOURCE').ok).toBe(true)
  const db = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  try {
    db.exec("UPDATE runtime_config SET value='{}'")
    const restored = f.backup.restore('VALID-SOURCE')
    expect(restored).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true } })
    if (!restored.ok) throw new Error('恢复失败。')
    expect(f.settings.load()).toEqual(expected)
    const raw = f.backup.listBackups().find((row: { backupId: string }) => row.backupId === restored.data.prebackupId)!
    expect(raw.status).toBe('INVALID')
    const settings = readPackage(f, raw.backupId).tables.find(table => table.table === 'runtime_config')
    expect(settings?.rows[0]?.value).toBe('{}')
    expect(f.backup.restore(raw.backupId)).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
    expect(f.settings.load()).toEqual(expected)
  } finally { db.close() }
})

it.each(['source', 'write'])('当前库业务不合规且 %s 失败时保留当前原始内容', mode => {
  const f = setup()
  expect(f.backup.backup('SOURCE').ok).toBe(true)
  const settings = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  try {
    settings.exec("UPDATE runtime_config SET value='{}'")
    const before = settings.prepare('SELECT * FROM runtime_config').all()
    if (mode === 'source') writeFileSync(join(f.backup.directory, 'SOURCE.system.db'), 'broken')
    else settings.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON runtime_config BEGIN SELECT RAISE(ABORT, 'test-only'); END")
    expect(f.backup.restore('SOURCE')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: mode === 'write', rolledBack: mode === 'write' } })
    expect(settings.prepare('SELECT * FROM runtime_config').all()).toEqual(before)
    expect(f.backup.listBackups().find((row: { backupId: string }) => row.backupId.startsWith('PREBACKUP-'))?.status).toBe('INVALID')
  } finally { settings.close() }
})

it('完整系统列表沿用登记校验结果、重启后不重算，文件变化立即失效；恢复不复用列表结果', () => {
  const f = setup()
  expect(f.backup.backup('CACHED').ok).toBe(true)
  const checksum = vi.spyOn(f.backup as unknown as { checksum(path: string): string }, 'checksum')
  expect(f.backup.listBackups()[0]?.status).toBe('VALID')
  f.advance(24 * 3600_000)
  f.backup.listBackups()
  expect(checksum).not.toHaveBeenCalled()
  const reopened = new SystemBackupSqliteStorage(f.path)
  try {
    const reopenedChecksum = vi.spyOn(reopened as unknown as { checksum(path: string): string }, 'checksum')
    expect(reopened.listBackups()[0]?.status).toBe('VALID')
    expect(reopenedChecksum).not.toHaveBeenCalled()
  } finally { reopened.close() }
  writeFileSync(join(f.backup.directory, 'CACHED.system.db'), 'broken')
  expect(f.backup.restore('CACHED')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
  expect(f.backup.listBackups().find((row: { backupId: string }) => row.backupId === 'CACHED')?.status).toBe('INVALID')
  expect(f.master.load()[0]?.content?.name).toBe('测试字典')
})

it('恢复前预备份持锁时只做一次结构校验，首次列出时完成业务校验并登记，之后可作为撤销来源', () => {
  const f = setup()
  expect(f.backup.backup('SOURCE').ok).toBe(true)
  const internals = f.backup as unknown as { validate(tables: unknown, mode?: string): void; checksum(path: string): string }
  const validate = vi.spyOn(internals, 'validate')
  const restored = f.backup.restore('SOURCE')
  expect(restored).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  if (!restored.ok) throw new Error('恢复失败。')
  // 预备份回读一次结构校验，来源回读一次完整校验；预备份不再额外做业务校验。
  expect(validate.mock.calls.map(call => call[1] ?? 'restore')).toEqual(['raw', 'restore'])
  const checksum = vi.spyOn(internals, 'checksum')
  expect(f.backup.listBackups().find((row: { backupId: string }) => row.backupId === restored.data.prebackupId)?.status).toBe('VALID')
  expect(checksum).toHaveBeenCalledTimes(1)
  f.backup.listBackups()
  expect(checksum).toHaveBeenCalledTimes(1)
  expect(f.backup.restore(restored.data.prebackupId)).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
})

it('有效备份首次校验遇到独占锁只本次不可用，不登记失败；解锁后刷新和重启均为 VALID', () => {
  const f = setup()
  expect(f.backup.backup('LOCKED').ok).toBe(true)
  // 清除创建时登记的结果，模拟首次列出时才完成校验。
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try { catalog.exec("UPDATE system_backups SET fingerprint=NULL, validation_key=NULL, valid=NULL WHERE backup_id='LOCKED'") } finally { catalog.close() }
  const holder = new DatabaseSync(join(f.backup.directory, 'LOCKED.system.db'))
  holder.exec('BEGIN EXCLUSIVE')
  try {
    expect(f.backup.listBackups().find((row: { backupId: string }) => row.backupId === 'LOCKED')?.status).toBe('INVALID')
  } finally { holder.exec('ROLLBACK'); holder.close() }
  const check = new DatabaseSync(join(f.backup.directory, 'catalog.db'), { readOnly: true })
  try { expect(check.prepare("SELECT valid FROM system_backups WHERE backup_id='LOCKED'").get()?.valid).toBeNull() } finally { check.close() }
  expect(f.backup.listBackups().find((row: { backupId: string }) => row.backupId === 'LOCKED')?.status).toBe('VALID')
  const reopened = new SystemBackupSqliteStorage(f.path)
  try { expect(reopened.listBackups().find((row: { backupId: string }) => row.backupId === 'LOCKED')?.status).toBe('VALID') } finally { reopened.close() }
})

it('旧备份目录自动补登记列，首次完整校验后可恢复且保留当前装备和基础数据', () => {
  const f = setup()
  const path = createLegacyPackage(f, 'OLD')
  const original = readFileSync(path)
  const equipment = f.equipment.load()[0]!
  const master = f.master.load()[0]!
  const admin = f.auth.list()[0]!
  expect(f.equipment.save({ ...equipment, version: 2, modulation: 'QPSK' }, 1)).toBe(true)
  expect(f.master.save({ ...master, version: 2, content: { ...master.content!, name: '当前字典' } }, 1)).toBe(true)
  f.auth.save({ ...admin, displayName: '当前显示名' })
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try { for (const column of ['valid', 'validation_key', 'fingerprint', 'format']) catalog.exec(`ALTER TABLE system_backups DROP COLUMN ${column}`) }
  finally { catalog.close() }
  const reopened = new SystemBackupSqliteStorage(f.path)
  try {
    const checksum = vi.spyOn(reopened as unknown as { checksum(path: string): string }, 'checksum')
    expect(reopened.listBackups()[0]).toMatchObject({ format: 'SYSTEM_SQLITE_V1', status: 'VALID' })
    reopened.listBackups()
    expect(checksum).toHaveBeenCalledTimes(1)
    const restored = reopened.restore('OLD')
    expect(restored).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true } })
    if (!restored.ok) throw new Error('恢复失败。')
    expectScopedPackage(f, restored.data.prebackupId)
    expect(f.equipment.load()[0]).toMatchObject({ version: 2, modulation: 'QPSK' })
    expect(f.master.load()[0]).toMatchObject({ version: 2, content: { name: '当前字典' } })
    expect(f.auth.list()[0]?.displayName).toBe(admin.displayName)
    expect(readFileSync(path)).toEqual(original)
  } finally { reopened.close() }
})

it('直接 HTTP 请求无效正式来源返回原有 FAILURE 和预备份，不修改业务数据', async () => {
  const f = setup()
  expect(f.backup.backup('INVALID-SOURCE').ok).toBe(true)
  writeFileSync(join(f.backup.directory, 'INVALID-SOURCE.system.db'), 'broken')
  const server = createMockServer({ port: 0, backupStorage: f.backup })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const context = await api.post('/api/v1/confirmations').set(headers).send({ action: 'BACKUP_RESTORE', objectId: 'RESTORE:INVALID-SOURCE' }).expect(201)
    const confirmationId = context.body.data.confirmationId
    await api.post(`/api/v1/confirmations/${confirmationId}`).set(headers).send({ confirm: true }).expect(200)
    const result = await api.post('/api/v1/admin/restore').set(headers).send({ operation: 'RESTORE', backupId: 'INVALID-SOURCE', confirmationId }).expect(200)
    expect(result.body.data).toMatchObject({ result: 'FAILURE', integrityValid: false, prebackupId: expect.stringMatching(/^PREBACKUP-/) })
    expect(f.master.load()[0]?.content?.name).toBe('测试字典')
    expect(server.auditSnapshot().at(-1)).toMatchObject({ action: 'BACKUP_RESTORE', result: 'ERROR' })
  } finally { await server.close() }
})

it('恢复中后序库插入失败，前序库修改一起回滚', () => {
  const f = setup()
  expect(f.backup.backup('ROLLBACK').ok).toBe(true)
  const admin = f.auth.list()[0]!
  f.auth.save({ ...admin, displayName: '恢复前显示名' })
  const db = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  db.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON runtime_config BEGIN SELECT RAISE(ABORT, 'test-only'); END")
  try { expect(f.backup.restore('ROLLBACK')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: true, rolledBack: true } }) }
  finally { db.exec('DROP TRIGGER fail_restore'); db.close() }
  expect(f.auth.list()[0]?.displayName).toBe('恢复前显示名')
  expect(f.backup.restore('ROLLBACK')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(f.auth.list()[0]?.displayName).toBe(admin.displayName)
})

it('WAL 数据可以一致性备份，但拒绝无跨库断电保证的恢复；占用时不假成功', () => {
  const f = setup()
  const db = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  db.exec('PRAGMA journal_mode=WAL')
  expect(f.backup.backup('WAL').ok).toBe(true)
  expect(f.backup.restore('WAL')).toMatchObject({ ok: false, status: 503, message: expect.stringContaining('WAL') })
  db.exec('BEGIN IMMEDIATE')
  try { expect(f.backup.backup('BUSY')).toMatchObject({ ok: false, status: 503 }) }
  finally { db.exec('ROLLBACK'); db.close() }
})

it.each(['missing', 'schema', 'master', 'access', 'secret', 'archive', 'equipment', 'scenario', 'account'])('摘要合法但业务内容 %s 损坏也拒绝恢复', mode => {
  const f = setup()
  if (mode === 'master' || mode === 'equipment') createLegacyPackage(f, 'EDITED')
  else expect(f.backup.backup('EDITED').ok).toBe(true)
  const path = join(f.backup.directory, 'EDITED.system.db')
  const snapshot = new DatabaseSync(path)
  const tables = JSON.parse(String(snapshot.prepare('SELECT payload FROM snapshot').get()?.payload))
  if (mode === 'missing') tables.pop()
  if (mode === 'schema') tables[0].sql = 'CREATE TABLE evil(x)'
  if (mode === 'master') tables.find((row: { table: string }) => row.table === 'master_data').rows[0].data_json = '{}'
  if (mode === 'access') tables.find((row: { table: string }) => row.table === 'access_control').rows[0].config = '{}'
  if (mode === 'secret') tables.find((row: { table: string }) => row.table === 'runtime_config').rows[0].value = '{"AUTH_BOOTSTRAP_PASSWORD":"bad"}'
  if (mode === 'archive') tables.find((row: { table: string }) => row.table === 'local_archives').rows[0].checksum = 'bad'
  if (mode === 'equipment') tables.find((row: { table: string }) => row.table === 'equipment_parameters').rows[0].parameters_json = '{}'
  if (mode === 'scenario') tables.find((row: { table: string }) => row.table === 'scenarios').rows[0].config_json = '{}'
  if (mode === 'account') tables.find((row: { table: string }) => row.table === 'users').rows[0].password_hash = 'invalid'
  snapshot.prepare('UPDATE snapshot SET payload=?').run(JSON.stringify(tables)); snapshot.close()
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  catalog.prepare('UPDATE system_backups SET checksum=? WHERE backup_id=?').run(createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase(), 'EDITED'); catalog.close()
  expect(f.backup.restore('EDITED')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
  expect(f.master.load()).toHaveLength(1)
})

it('恢复保留当前装备引用并恢复账号角色分配，拒绝孤立角色分配', () => {
  const f = setup()
  const equipment = f.equipment.load()[0]!
  const linkId = f.scenario.load('SCN-001')!.config.links[0]!.id
  f.auth.save({ userId: 'TEST-USER', username: 'testuser', role: 'OPERATOR', status: 'ACTIVE' }, '123456')
  const access = { version: 2, profiles: [{ profileId: 'TEST-ROLE', name: '测试角色', baseRole: 'OPERATOR', permissions: ['BUSINESS_READ'], menuPaths: ['/situation'] }], assignments: [{ userId: 'TEST-USER', profileId: 'TEST-ROLE' }] }
  expect(f.access.save(access, 1)).toBe(true)
  expect(f.backup.backup('REFERENCES').ok).toBe(true)
  f.equipment.setReference({ equipmentId: equipment.equipmentId, equipmentVersion: 1, scenarioId: 'SCN-001', linkId }, false)
  f.access.save({ version: 3, profiles: [], assignments: [] }, 2)
  expect(f.backup.restore('REFERENCES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(f.equipment.details(equipment.equipmentId).references).toHaveLength(1)
  expect(f.access.load()).toEqual(access)
  f.access.save({ ...access, version: 3, assignments: [{ userId: 'MISSING', profileId: 'TEST-ROLE' }] }, 2)
  expect(f.backup.backup('ORPHAN')).toMatchObject({ ok: false, status: 503 })
  expect(existsSync(join(f.backup.directory, 'ORPHAN.system.db'))).toBe(false)
})

it('恢复回滚备份后新增的场景时自动清理失效装备引用，并保留装备库定义', () => {
  const f = setup()
  expect(f.backup.backup('BEFORE-REFERENCE').ok).toBe(true)
  const draft = f.scenario.load('SCN-001')!
  const scenarioId = 'SCN-LATER'
  draft.config.scenario.id = scenarioId
  expect(f.scenario.save(draft, undefined)).toBe(true)
  const equipment = f.equipment.load()[0]!
  const reference = { equipmentId: equipment.equipmentId, equipmentVersion: equipment.version, scenarioId, linkId: draft.config.links[0]!.id }
  f.equipment.setReference(reference, false)
  const admin = f.auth.list()[0]!
  f.auth.save({ ...admin, displayName: '当前显示名' })

  expect(f.backup.restore('BEFORE-REFERENCE')).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true, progress: 100 } })
  expect(f.equipment.details(equipment.equipmentId).references).not.toContainEqual(reference)
  expect(f.equipment.load()).toHaveLength(1)
  expect(f.scenario.load(scenarioId)).toBeUndefined()
  expect(f.auth.list()[0]?.displayName).toBe(admin.displayName)
})

it('删除场景时同步清理其装备引用，不残留孤立引用记录', () => {
  const f = setup()
  const draft = f.scenario.load('SCN-001')!
  const scenarioId = 'SCN-DELETE-CLEANUP'
  draft.config.scenario.id = scenarioId
  expect(f.scenario.save(draft, undefined)).toBe(true)
  const saved = f.scenario.load(scenarioId)!
  const equipment = f.equipment.load()[0]!
  const reference = { equipmentId: equipment.equipmentId, equipmentVersion: equipment.version, scenarioId, linkId: saved.config.links[0]!.id }
  f.equipment.setReference(reference, false)
  expect(f.equipment.details(equipment.equipmentId).references).toContainEqual(reference)

  expect(f.scenario.delete(scenarioId, saved.revision)).toBe(true)
  expect(f.equipment.details(equipment.equipmentId).references).not.toContainEqual(reference)
})

it('装备库已清空时，含旧装备来源的场景备份仍可正常恢复且清理失效引用', () => {
  const f = setup()
  const draft = f.scenario.load('SCN-001')!
  const link = draft.config.links[0]!
  const equipment = f.equipment.load()[0]!
  link.parameterSource = { kind: 'EQUIPMENT', sourceId: equipment.equipmentId, sourceVersion: equipment.version, fields: ['bandwidth'] }
  const db = new DatabaseSync(f.path)
  try {
    db.prepare('UPDATE scenarios SET config_json = ? WHERE id = ?').run(JSON.stringify(draft.config), 'SCN-001')
  } finally { db.close() }
  expect(f.backup.backup('LEGACY-EQUIPMENT-SOURCE').ok).toBe(true)

  const eqDb = new DatabaseSync(join(f.directory, 'equipment.db'))
  try {
    eqDb.exec('DELETE FROM equipment_references; DELETE FROM equipment_history; DELETE FROM equipment_parameters;')
  } finally { eqDb.close() }

  expect(f.backup.restore('LEGACY-EQUIPMENT-SOURCE')).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true, progress: 100 } })
  expect(f.equipment.load()).toEqual([])
})

it('计划默认关闭，启用后按间隔执行，重启补一次、失败可见、停用不删除历史', () => {
  const f = setup()
  expect(f.backup.planStatus()).toMatchObject({ plan: { enabled: false, version: 1 }, nextRunAt: null, executions: [] })
  f.backup.tick()
  expect(f.backup.listBackups()).toEqual([])
  const plan = { ...f.backup.planStatus().plan, enabled: true, intervalMinutes: 60 }
  expect(f.backup.savePlan({ ...plan, intervalMinutes: 0 })).toMatchObject({ ok: false, status: 422 })
  expect(f.backup.savePlan(plan).ok).toBe(true)
  expect(f.backup.savePlan(plan)).toMatchObject({ ok: false, status: 409 })
  f.backup.tick(); expect(f.backup.listBackups()).toHaveLength(0)
  f.advance(4 * 3600000); f.backup.tick(); f.backup.tick()
  expect(f.backup.listBackups()).toHaveLength(1)
  expect(f.backup.planStatus().executions[0]?.result).toBe('SUCCESS')
  expectScopedPackage(f, f.backup.listBackups()[0]!.backupId)
  const db = new DatabaseSync(join(f.directory, 'runtime-config.db'))
  try { db.exec("UPDATE runtime_config SET value='{}'") } finally { db.close() }
  f.advance(3600000); f.backup.tick()
  expect(f.backup.planStatus().executions[0]).toMatchObject({ result: 'FAILURE', backupId: null })
  expect(f.backup.savePlan({ ...f.backup.planStatus().plan, enabled: false }).ok).toBe(true)
  f.advance(3600000); f.backup.tick()
  expect(f.backup.planStatus().executions).toHaveLength(2)
  vi.useFakeTimers()
  f.backup.start(); f.backup.start()
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(60000)
})

it('仅改计划名称保留执行时点，新启用、改间隔和停用按各自规则更新', () => {
  const f = setup()
  const save = (changes: Partial<ReturnType<typeof f.backup.planStatus>['plan']>) => {
    expect(f.backup.savePlan({ ...f.backup.planStatus().plan, ...changes }).ok).toBe(true)
    return f.backup.planStatus()
  }
  expect(save({ enabled: true, intervalMinutes: 60 }).nextRunAt).toBe('2026-09-21T01:00:00.000Z')
  f.advance(30 * 60_000)
  expect(save({ name: '仅改名称' }).nextRunAt).toBe('2026-09-21T01:00:00.000Z')
  expect(save({ intervalMinutes: 120 }).nextRunAt).toBe('2026-09-21T02:30:00.000Z')
  expect(save({ enabled: false }).nextRunAt).toBeNull()
  expect(save({ name: '停用后改名' }).nextRunAt).toBeNull()
  f.advance(30 * 60_000)
  expect(save({ enabled: true }).nextRunAt).toBe('2026-09-21T03:00:00.000Z')
})

it('配置白名单拒绝凭据，恢复值重启保留，管理员修改环境路径后采用新路径', () => {
  const f = setup()
  const path = join(f.directory, 'runtime-config.db')
  const before = f.settings.load()
  const db = new DatabaseSync(path)
  db.prepare('UPDATE runtime_config SET value=?').run(JSON.stringify({ eventPath: null, positionPath: null })); db.close()
  const reopened = new RuntimeConfigSqliteStorage(path, before)
  expect(reopened.load()).toEqual({ eventPath: null, positionPath: null }); reopened.close()
  const changed = new RuntimeConfigSqliteStorage(path, { eventPath: join(f.directory, 'other.csv'), positionPath: null })
  expect(changed.load().eventPath).toContain('other.csv'); changed.close()
  expect(() => new RuntimeConfigSqliteStorage(path, { ...before, password: 'bad' } as typeof before)).toThrow()
})

it('正式计划 API 校验权限、参数、版本和存储故障', async () => {
  const f = setup()
  const server = createMockServer({ port: 0, backupStorage: f.backup })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
    const headers = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const path = '/api/v1/admin/backup-plan'
    const plan = (await api.get(path).set(headers).expect(200)).body.data.plan
    await api.get(path).set({ ...headers, 'X-Demo-Role': 'OPERATOR' }).expect(403)
    await api.put(path).set({ ...headers, 'X-Demo-Role': 'BAD' }).send(plan).expect(403)
    await api.put(path).set(headers).send({ ...plan, extra: true }).expect(422)
    await api.put(path).set(headers).send({ ...plan, enabled: true }).expect(200)
    await api.put(path).set(headers).send(plan).expect(409)
    vi.spyOn(f.backup, 'planStatus').mockImplementation(() => { throw new Error('test-only') })
    await api.get(path).set(headers).expect(503)
    await api.put(path).set(headers).send(plan).expect(503)
  } finally { await server.close() }
})

it('D1 系统备份兼容旧运动字段，恢复原始行并在读取时补全，快照不改写', () => {
  const f = setup()
  const db = new DatabaseSync(f.path)
  try {
    const row = db.prepare("SELECT * FROM scenarios WHERE id='SCN-001'").get()!
    const config = JSON.parse(String(row.config_json)) as import('../../src/contracts/domain-models').ScenarioConfig
    const extensions = JSON.parse(String(row.ui_extensions_json))
    const platform = config.platforms.find(item => item.id === 'UAV-01')!
    platform.waypoints = [platform.waypoints[0]!, { ...platform.waypoints[0]!, longitude: 120.01 }]
    for (const point of platform.waypoints) Reflect.deleteProperty(point, 'arrivalTime')
    Reflect.deleteProperty(extensions.jammers[0], 'direction')
    Object.assign(config.scenario.environment, { temperatureC: 20 })
    extensions.jammers[0].duration = 5
    db.prepare('UPDATE scenarios SET config_json=?, ui_extensions_json=?').run(JSON.stringify(config), JSON.stringify(extensions))
    db.prepare('INSERT INTO scenario_templates VALUES (?, ?, ?, ?, ?, ?, ?)').run('TPL-OLD', '旧模板', 1, 0, JSON.stringify(config), JSON.stringify(extensions), 0)
    const original = Object.fromEntries(['scenarios', 'scenario_templates'].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]))
    expect(f.backup.backup('LEGACY-MOTION')).toMatchObject({ ok: true, data: { status: 'VALID' } })
    const file = join(f.backup.directory, 'LEGACY-MOTION.system.db')
    const before = createHash('sha256').update(readFileSync(file)).digest('hex')
    db.exec('DELETE FROM scenarios; DELETE FROM scenario_templates')
    expect(f.backup.restore('LEGACY-MOTION')).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true } })
    for (const restored of [f.scenario.load('SCN-001')!, f.template.load()[0]!]) {
      const points = restored.config.platforms.find((item: { id: string }) => item.id === 'UAV-01')!.waypoints
      expect(points).toHaveLength(2)
      expect(points[0]!.arrivalTime).toBeGreaterThanOrEqual(1)
      expect(points[1]!.arrivalTime).toBeGreaterThan(points[0]!.arrivalTime)
      expect(restored.uiExtensions!.jammers[0]).toHaveProperty('direction', 0)
      expect(restored.uiExtensions!.jammers[0]).not.toHaveProperty('duration')
      expect(restored.config.scenario.environment).not.toHaveProperty('temperatureC')
    }
    for (const table of ['scenarios', 'scenario_templates']) expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual(original[table])
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(before)
  } finally { db.close() }
})

it.each(['platforms', 'speed'])('D1 兼容旧运动字段时仍拒绝 %s 结构错误，保留场景内容无效报错', field => {
  const f = setup()
  expect(f.backup.backup('INVALID-MOTION').ok).toBe(true)
  const file = join(f.backup.directory, 'INVALID-MOTION.system.db')
  const snapshot = new DatabaseSync(file)
  try {
    const tables = JSON.parse(String(snapshot.prepare('SELECT payload FROM snapshot').get()!.payload)) as Array<{ scope: string; table: string; rows: Array<{ config_json: string }> }>
    const row = tables.find(item => item.scope === 'main' && item.table === 'scenarios')!.rows[0]!
    const config = JSON.parse(row.config_json)
    if (field === 'platforms') config.platforms = 'invalid'
    else config.platforms[3].waypoints[0].speed = 'invalid'
    row.config_json = JSON.stringify(config)
    snapshot.prepare('UPDATE snapshot SET payload=?').run(JSON.stringify(tables))
  } finally { snapshot.close() }
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try { catalog.prepare('UPDATE system_backups SET checksum=? WHERE backup_id=?').run(createHash('sha256').update(readFileSync(file)).digest('hex').toUpperCase(), 'INVALID-MOTION') }
  finally { catalog.close() }
  expect(() => (f.backup as unknown as { readSnapshot(path: string): unknown }).readSnapshot(file)).toThrow('场景内容无效。')
  const before = f.scenario.load('SCN-001')
  expect(f.backup.restore('INVALID-MOTION')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
  expect(f.scenario.load('SCN-001')).toEqual(before)
})

it('D1 校验版本更新后重新校验旧版本登记的 INVALID，不沿用失败缓存', () => {
  const f = setup()
  expect(f.backup.backup('OLD-VALIDATION').ok).toBe(true)
  const schema = (f.backup as unknown as { schema: Map<string, string> }).schema
  const oldKey = createHash('sha256').update(JSON.stringify([2, ...schema])).digest('hex')
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try {
    const row = catalog.prepare("SELECT checksum FROM system_backups WHERE backup_id='OLD-VALIDATION'").get()!
    catalog.prepare("UPDATE system_backups SET validation_key=?, valid=0 WHERE backup_id='OLD-VALIDATION'").run(`${oldKey}:${row.checksum}`)
    const reopened = new SystemBackupSqliteStorage(f.path)
    try {
      const read = vi.spyOn(reopened as unknown as { readSnapshot(path: string): unknown }, 'readSnapshot')
      expect(reopened.listBackups()[0]?.status).toBe('VALID')
      expect(read).toHaveBeenCalledTimes(1)
      const updated = catalog.prepare("SELECT validation_key, valid FROM system_backups WHERE backup_id='OLD-VALIDATION'").get()!
      expect(updated.validation_key).not.toBe(`${oldKey}:${row.checksum}`)
      expect(updated.valid).toBe(1)
      expect(reopened.listBackups()[0]?.status).toBe('VALID')
      expect(read).toHaveBeenCalledTimes(1)
    } finally { reopened.close() }
  } finally { catalog.close() }
})


it('完整备份恢复显示名和场景创建/修改时间；缺少新增列的旧备份仍有效且文件不改写', () => {
  const f = setup()
  const admin = f.auth.list()[0]!
  f.auth.save({ ...admin, displayName: '原显示名' })
  const createdAt = '2026-11-17T06:30:45.123Z'
  const updatedAt = '2026-11-18T09:15:20.456Z'
  const scenarios = new DatabaseSync(f.path)
  try {
    scenarios.prepare('UPDATE scenarios SET created_at=?, updated_at=?').run(createdAt, updatedAt)
    expect(f.backup.backup('NAMES').ok).toBe(true)
    scenarios.exec('UPDATE scenarios SET created_at=NULL, updated_at=NULL')
  } finally { scenarios.close() }
  f.auth.save({ ...admin, displayName: '改后显示名' })
  expect(f.backup.restore('NAMES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(f.auth.list()[0]!.displayName).toBe('原显示名')
  expect(f.scenario.load()?.createdAt).toBe(createdAt)
  expect(f.scenario.load()?.updatedAt).toBe(updatedAt)
  const file = join(f.backup.directory, 'NAMES.system.db')
  const snapshot = new DatabaseSync(file)
  const tables = JSON.parse(String(snapshot.prepare('SELECT payload FROM snapshot').get()!.payload))
  const users = tables.find((table: { scope: string; table: string }) => table.scope === 'main' && table.table === 'users')
  users.sql = users.sql.replace(', display_name TEXT)', ')')
  for (const row of users.rows) delete row.display_name
  const scenes = tables.find((table: { scope: string; table: string }) => table.scope === 'main' && table.table === 'scenarios')
  scenes.sql = scenes.sql.replace(', created_at TEXT, updated_at TEXT)', ')')
  for (const row of scenes.rows) { delete row.created_at; delete row.updated_at }
  snapshot.prepare('UPDATE snapshot SET payload=?').run(JSON.stringify(tables))
  snapshot.close()
  const before = readFileSync(file)
  const catalog = new DatabaseSync(join(f.backup.directory, 'catalog.db'))
  try { catalog.prepare('UPDATE system_backups SET checksum=? WHERE backup_id=?').run(createHash('sha256').update(before).digest('hex').toUpperCase(), 'NAMES') }
  finally { catalog.close() }
  expect(f.backup.listBackups().find((row: { backupId: string; status: string }) => row.backupId === 'NAMES')?.status).toBe('VALID')
  expect(f.backup.restore('NAMES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(f.auth.list()[0]!.displayName).toBe(admin.username)
  expect(f.scenario.load()).not.toHaveProperty('createdAt')
  expect(f.scenario.load()).not.toHaveProperty('updatedAt')
  expect(readFileSync(file)).toEqual(before)
})

it('管理员可删除有效或损坏备份并清理磁盘快照，非管理员拒绝、不存在返回 404', async () => {
  const f = setup()
  expect(f.backup.backup('DEL-VALID', '可删备份').ok).toBe(true)
  expect(f.backup.backup('DEL-BROKEN', '损坏待删').ok).toBe(true)
  const validPath = join(f.backup.directory, 'DEL-VALID.system.db')
  const brokenPath = join(f.backup.directory, 'DEL-BROKEN.system.db')
  writeFileSync(brokenPath, 'corrupted')
  const server = createMockServer({ port: 0, backupStorage: f.backup })
  try {
    if (!server.httpServer.listening) await once(server.httpServer, 'listening')
    const api = request(`http://127.0.0.1:${server.httpServer.address().port}`)
    const admin = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'ADMIN' }
    const operator = { Origin: 'http://127.0.0.1:5173', 'X-Demo-Role': 'OPERATOR' }

    await api.delete('/api/v1/admin/backups/DEL-VALID').set(operator).expect(403)
    await api.delete('/api/v1/admin/backups/NO-SUCH-BACKUP').set(admin).expect(404)

    const delValid = await api.delete('/api/v1/admin/backups/DEL-VALID').set(admin).expect(200)
    expect(delValid.body.data).toEqual({ deleted: true, objectId: 'DEL-VALID' })
    const delBroken = await api.delete('/api/v1/admin/backups/DEL-BROKEN').set(admin).expect(200)
    expect(delBroken.body.data).toEqual({ deleted: true, objectId: 'DEL-BROKEN' })

    expect(f.backup.listBackups().some((row: { backupId: string }) => ['DEL-VALID', 'DEL-BROKEN'].includes(row.backupId))).toBe(false)
    expect(() => readFileSync(validPath)).toThrow()
    expect(() => readFileSync(brokenPath)).toThrow()
    expect(server.auditSnapshot().some((row: { action: string; objectId?: string; result: string }) =>
      row.action === 'BACKUP_DELETE' && row.objectId === 'DEL-BROKEN' && row.result === 'SUCCESS')).toBe(true)
  } finally { await server.close() }
})
