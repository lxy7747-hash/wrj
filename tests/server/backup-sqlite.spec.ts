// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { BackupSqliteStorage } = await import('../../server/local/' + 'backup-sqlite.js')
const { AuthSqliteStorage } = await import('../../server/local/' + 'auth-sqlite.js')
const { ScenarioSqliteStorage } = await import('../../server/local/' + 'scenario-sqlite.js')
const { TemplateSqliteStorage } = await import('../../server/local/' + 'template-sqlite.js')
const { ScenarioProjection } = await import('../../server/scenarios/' + 'projection.js')
const { TemplateProjection } = await import('../../server/templates/' + 'projection.js')
const { createMockServer } = await import('../../server/' + 'app.js')
const { DatabaseSync } = await import('node:' + 'sqlite')
const { createHash } = await import('node:' + 'crypto')
const { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } = await import('node:' + 'fs')
const { default: fs } = await import('node:' + 'fs')
const { syncBuiltinESMExports } = await import('node:' + 'module')
const { join } = await import('node:' + 'path')
const { tmpdir } = await import('node:' + 'os')
const { once } = await import('node:' + 'events')
const { default: request } = await import('super' + 'test')
const password = 'Backup-test-only-2026!'
const headers = { Origin: 'http://127.0.0.1:5173' }
let directory = ''
const cleanup: Array<() => void | Promise<void>> = []
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'wrj-backup-')) })
afterEach(async () => {
  vi.restoreAllMocks()
  syncBuiltinESMExports()
  for (const close of cleanup.splice(0).reverse()) await close()
  rmSync(directory, { recursive: true, force: true })
})

function setup() {
  const path = join(directory, 'app.db')
  const auth = new AuthSqliteStorage(path, password)
  const scenes = new ScenarioSqliteStorage(path)
  const templates = new TemplateSqliteStorage(path)
  const draft = new ScenarioProjection().get('SCN-001').data
  const template = new TemplateProjection().list()[0]
  scenes.save(draft, undefined)
  // 固定旧模板兼容读取，不经当前写入校验修改夹具。
  const db = new DatabaseSync(path)
  db.prepare('INSERT INTO scenario_templates VALUES (?, ?, ?, ?, ?, ?, ?)').run(template.templateId, template.name, Number(template.version), 1, JSON.stringify(template.config), null, 0)
  const backups = new BackupSqliteStorage(path)
  cleanup.push(() => auth.close(), () => scenes.close(), () => templates.close(), () => db.close(), () => backups.close())
  return { path, auth, scenes, templates, db, backups }
}

it('快照校验失败清理本次未登记文件，修复数据后同 ID 可重试', () => {
  const { db, backups } = setup()
  const file = join(backups.directory, 'RETRY.db')
  db.exec('CREATE TABLE unexpected (id TEXT)')
  expect(backups.backup('RETRY')).toMatchObject({ ok: false, status: 503 })
  expect(existsSync(file)).toBe(false)
  expect(backups.listBackups()).toEqual([])
  db.exec('DROP TABLE unexpected')
  expect(backups.backup('RETRY')).toMatchObject({ ok: true, data: { backupId: 'RETRY' } })
})

it('目录登记被锁时清理孤儿文件，解锁后同 ID 重试成功', () => {
  const { backups } = setup()
  const writer = new DatabaseSync(join(backups.directory, 'catalog.db'))
  writer.exec('BEGIN IMMEDIATE')
  try {
    expect(backups.backup('RETRY')).toMatchObject({ ok: false, status: 503 })
    expect(existsSync(join(backups.directory, 'RETRY.db'))).toBe(false)
    expect(backups.listBackups()).toEqual([])
  } finally { writer.exec('ROLLBACK'); writer.close() }
  expect(backups.backup('RETRY')).toMatchObject({ ok: true, data: { backupId: 'RETRY', status: 'VALID' } })
  expect(backups.listBackups()).toHaveLength(1)
})

it.each([true, false])('已有同名文件（已登记=%s）不被清理或覆盖', registered => {
  const { backups } = setup()
  const file = join(backups.directory, 'EXISTING.db')
  if (registered) expect(backups.backup('EXISTING').ok).toBe(true)
  else writeFileSync(file, 'existing unregistered backup')
  const before = readFileSync(file)
  const unlink = vi.spyOn(fs, 'unlinkSync')
  syncBuiltinESMExports()
  expect(backups.backup('EXISTING')).toMatchObject({ ok: false, status: 409 })
  const writer = new DatabaseSync(join(backups.directory, 'catalog.db'))
  writer.exec('BEGIN EXCLUSIVE')
  try { expect(backups.backup('EXISTING')).toMatchObject({ ok: false, status: 503 }) }
  finally { writer.exec('ROLLBACK'); writer.close() }
  expect(readFileSync(file)).toEqual(before)
  expect(unlink).not.toHaveBeenCalled()
})

it('补偿删除失败明确报告残留编号与处置提示，不假报成功', () => {
  const { db, backups } = setup()
  const file = join(backups.directory, 'RESIDUAL.db')
  db.exec('CREATE TABLE unexpected (id TEXT)')
  const unlink = vi.spyOn(fs, 'unlinkSync').mockImplementation(() => { throw new Error('file busy') })
  syncBuiltinESMExports()
  expect(backups.backup('RESIDUAL')).toMatchObject({ ok: false, status: 503,
    message: expect.stringMatching(/RESIDUAL\.db.*残留.*核对/) })
  expect(unlink).toHaveBeenCalledExactlyOnceWith(file)
  expect(existsSync(file)).toBe(true)
  expect(backups.listBackups()).toEqual([])
})

it('真实备份含所有表、SHA-256、WAL 已提交数据，目录重开后保留且不导入演示记录', () => {
  const { path, db, backups } = setup()
  db.exec('PRAGMA journal_mode = WAL')
  expect(backups.listBackups()).toEqual([])
  const result = backups.backup('CHECKPOINT')
  expect(result).toMatchObject({ ok: true, data: { backupId: 'CHECKPOINT', status: 'VALID', checksum: expect.stringMatching(/^[A-F0-9]{64}$/) } })
  const file = join(backups.directory, 'CHECKPOINT.db')
  expect(readFileSync(file).subarray(0, 16).toString()).toBe('SQLite format 3\0')
  const snapshot = new DatabaseSync(file, { readOnly: true })
  try {
    expect(snapshot.prepare('PRAGMA integrity_check').get().integrity_check).toBe('ok')
    for (const table of ['scenarios', 'scenario_templates', 'users', 'audit_logs']) {
      expect(snapshot.prepare(`SELECT * FROM ${table}`).all()).toEqual(db.prepare(`SELECT * FROM ${table}`).all())
    }
  } finally { snapshot.close() }
  const reopened = new BackupSqliteStorage(path)
  try { expect(reopened.listBackups()).toEqual([result.data]) } finally { reopened.close() }
  expect(backups.backup('CHECKPOINT')).toMatchObject({ ok: false, status: 409 })
  expect(backups.backup('../outside')).toMatchObject({ ok: false, status: 422 })
  expect(existsSync(join(directory, 'outside.db'))).toBe(false)
})

it('旧主库列表复用校验结果且不按时间到期，文件修改后失效且恢复仍实时拒绝', () => {
  vi.useFakeTimers()
  try {
    const { backups } = setup()
    expect(backups.backup('CACHED').ok).toBe(true)
    const checksum = vi.spyOn(backups as unknown as { checksum(path: string): string }, 'checksum')
    expect(backups.listBackups()[0]?.status).toBe('VALID')
    backups.listBackups()
    vi.advanceTimersByTime(24 * 3600_000)
    backups.listBackups()
    expect(checksum).toHaveBeenCalledTimes(1)
    writeFileSync(join(backups.directory, 'CACHED.db'), 'broken')
    expect(backups.restore('CACHED')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
    expect(backups.listBackups().find((row: { backupId: string }) => row.backupId === 'CACHED')?.status).toBe('INVALID')
  } finally { vi.useRealTimers() }
})

it('恢复真实场景、模板和账号，保留当前审计及恢复前快照；已打开连接读取恢复结果', async () => {
  const { db, auth, scenes, templates, backups } = setup()
  const original = Object.fromEntries(['scenarios', 'scenario_templates', 'users'].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]))
  expect(backups.backup('SOURCE').ok).toBe(true)
  db.exec('DELETE FROM scenarios; DELETE FROM scenario_templates')
  auth.save({ userId: 'USR-NEW', username: 'new-user', role: 'OPERATOR', status: 'ACTIVE' }, '123456')
  auth.appendAudit({ actor: 'admin', role: 'ADMIN', module: 'BACKUP_RESTORE', action: 'AFTER_BACKUP', result: 'SUCCESS', occurredAt: auth.time(), immutableFixture: true })
  const audit = auth.readAudit()
  const result = backups.restore('SOURCE')
  expect(result).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true, generated: true, rolledBack: false, progress: 100 } })
  for (const table of ['scenarios', 'scenario_templates', 'users']) expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual(original[table])
  expect(scenes.list()).toHaveLength(1)
  expect(templates.load()).toHaveLength(1)
  expect(await auth.verify('admin', password)).toBe(true)
  expect(auth.readAudit()).toEqual(audit)
  const prebackup = new DatabaseSync(join(backups.directory, `${result.data.prebackupId}.db`), { readOnly: true })
  try { expect(prebackup.prepare('SELECT count(*) AS n FROM scenarios').get().n).toBe(0) } finally { prebackup.close() }
  expect(backups.listBackups()).toHaveLength(2)
})

it.each(['corrupt', 'missing', 'schema', 'no-admin', 'legacy-jammer'])('%s 备份拒绝恢复，先创建真实预备份且数据库不变', mode => {
  const { db, backups } = setup()
  backups.backup('SOURCE')
  const path = join(backups.directory, 'SOURCE.db')
  if (mode === 'corrupt') writeFileSync(path, 'corrupt')
  if (mode === 'missing') rmSync(path)
  if (mode === 'schema' || mode === 'no-admin' || mode === 'legacy-jammer') {
    const snapshot = new DatabaseSync(path)
    if (mode === 'legacy-jammer') {
      snapshot.exec("UPDATE scenarios SET config_json = json_remove(config_json, '$.jammers[0].jammingRange')")
    } else {
      snapshot.exec(mode === 'schema' ? 'ALTER TABLE users ADD COLUMN unexpected TEXT' : "UPDATE users SET status = 'DISABLED'")
    }
    snapshot.close()
    // 同步摘要模拟结构不兼容的历史目录，确保不只依赖文件哈希拒绝。
    const catalog = new DatabaseSync(join(backups.directory, 'catalog.db'))
    catalog.prepare('UPDATE backups SET checksum = ?').run(createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase())
    catalog.close()
  }
  const before = db.prepare('SELECT * FROM users').all()
  const scenesBefore = db.prepare('SELECT * FROM scenarios').all()
  expect(backups.restore('SOURCE')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false, rolledBack: false, generated: true } })
  expect(db.prepare('SELECT * FROM users').all()).toEqual(before)
  expect(db.prepare('SELECT * FROM scenarios').all()).toEqual(scenesBefore)
  expect(backups.listBackups()).toHaveLength(2)
  expect(backups.restore('UNKNOWN')).toMatchObject({ ok: false, status: 404 })
})

it.each(['INSERT INTO main.users SELECT * FROM restore_source.users', 'COMMIT'])('%s 失败时事务回滚，所有表和预备份保留，可重试成功', failedSql => {
  const { db, backups } = setup()
  backups.backup('SOURCE')
  db.exec('DELETE FROM scenarios')
  const before = db.prepare('SELECT * FROM users').all()
  const exec = DatabaseSync.prototype.exec
  const fail = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: InstanceType<typeof DatabaseSync>, ...args: unknown[]) {
    const sql = args[0]
    if (sql === failedSql) throw new Error('disk failure')
    return exec.call(this, sql)
  })
  expect(backups.restore('SOURCE')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: true, rolledBack: true } })
  expect(db.prepare('SELECT * FROM scenarios').all()).toEqual([])
  expect(db.prepare('SELECT * FROM users').all()).toEqual(before)
  expect(backups.listBackups()).toHaveLength(2)
  fail.mockRestore()
  expect(backups.restore('SOURCE')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
})

it('恢复清理的 ROLLBACK 与 DETACH 分别尝试，清理错误不覆盖原失败', () => {
  const { db, backups } = setup()
  expect(backups.backup('SOURCE').ok).toBe(true)
  const before = db.prepare('SELECT * FROM scenarios').all()
  const original = DatabaseSync.prototype.exec
  const attempted: string[] = []
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: InstanceType<typeof DatabaseSync>, ...args: unknown[]) {
    const sql = args[0]
    if (sql === 'INSERT INTO main.users SELECT * FROM restore_source.users'
      || sql === 'ROLLBACK' || sql === 'DETACH DATABASE restore_source') {
      attempted.push(sql)
      throw new Error('cleanup fault')
    }
    return original.call(this, sql as string)
  })
  expect(backups.restore('SOURCE')).toMatchObject({ ok: false, status: 503 })
  expect(attempted).toContain('ROLLBACK')
  expect(attempted).toContain('DETACH DATABASE restore_source')
  expect(log).toHaveBeenCalled()
  expect(db.prepare('SELECT * FROM scenarios').all()).toEqual(before)
})

it('预备份失败及外部写锁拒绝恢复，不触及业务数据', () => {
  const { path, db, backups } = setup()
  backups.backup('SOURCE')
  const before = db.prepare('SELECT * FROM scenarios').all()
  const prebackup = vi.spyOn(backups, 'backup').mockReturnValueOnce({ ok: false, code: 'ATOMIC_REPLACE_FAILED', status: 503, message: 'disk full' })
  expect(backups.restore('SOURCE')).toMatchObject({ ok: false, status: 503 })
  prebackup.mockRestore()
  const writer = new DatabaseSync(path)
  writer.exec('BEGIN EXCLUSIVE')
  try { expect(backups.restore('SOURCE')).toMatchObject({ ok: false, status: 503 }) }
  finally { writer.exec('ROLLBACK'); writer.close() }
  expect(db.prepare('SELECT * FROM scenarios').all()).toEqual(before)
})

it('HTTP 管理员真实备份/恢复需一次性确认，操作员及匿名拒绝，恢复后旧会话失效', async () => {
  const { auth, scenes, templates, backups, db } = setup()
  auth.save({ userId: 'USR-OP', username: 'operator', role: 'OPERATOR', status: 'ACTIVE' }, '123456')
  const server = createMockServer({ authStorage: auth, scenarioStorage: scenes, templateStorage: templates, backupStorage: backups })
  cleanup.push(() => server.close())
  if (!server.httpServer.listening) await once(server.httpServer, 'listening')
  const api = request(server.httpServer)
  const login = async (username: string, secret: string) => {
    const response = await api.post('/api/v1/auth/login').set(headers).send({ username, passwordFixture: secret }).expect(200)
    return response.headers['set-cookie'][0].split(';')[0]
  }
  const cookie = await login('admin', password)
  const operator = await login('operator', '123456')
  for (const path of ['backups', 'backup', 'restore']) {
    const call = (cookie?: string) => {
      const req = path === 'backups' ? api.get(`/api/v1/admin/${path}`) : api.post(`/api/v1/admin/${path}`).send({ operation: path.toUpperCase(), backupId: 'SOURCE' })
      req.set(headers)
      if (cookie) req.set('Cookie', cookie)
      return req
    }
    await call().expect(401)
    await call(operator).expect(403)
  }
  expect((await api.get('/api/v1/admin/backups').set(headers).set('Cookie', cookie)).body.data).toEqual([])
  await api.post('/api/v1/admin/backup').set(headers).set('Cookie', cookie).send({ operation: 'BACKUP' }).expect(428)
  const confirm = async (objectId: string) => {
    const created = await api.post('/api/v1/confirmations').set(headers).set('Cookie', cookie).send({ action: 'BACKUP_RESTORE', objectId }).expect(201)
    const id = created.body.data.confirmationId
    await api.post(`/api/v1/confirmations/${id}`).set(headers).set('Cookie', cookie).send({ confirm: true }).expect(200)
    return id
  }
  const confirmationId = await confirm('BACKUP:SOURCE')
  const command = { operation: 'BACKUP', backupId: 'SOURCE', confirmationId }
  await api.post('/api/v1/admin/backup').set(headers).set('Cookie', cookie).send(command).expect(200)
  await api.post('/api/v1/admin/backup').set(headers).set('Cookie', cookie).send(command).expect(409)
  db.exec('DELETE FROM scenarios')
  await api.post('/api/v1/admin/restore').set(headers).set('Cookie', cookie).send({ operation: 'RESTORE', backupId: 'SOURCE' }).expect(428)
  const restored = await api.post('/api/v1/admin/restore').set(headers).set('Cookie', cookie).send({ operation: 'RESTORE', backupId: 'SOURCE', confirmationId: await confirm('RESTORE:SOURCE') }).expect(200)
  expect(restored.body.data).toMatchObject({ generated: true, result: 'SUCCESS' })
  expect(scenes.list()).toHaveLength(1)
  await api.get('/api/v1/admin/backups').set(headers).set('Cookie', cookie).expect(401)
  expect(auth.readAudit()).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'BACKUP_RESTORE', result: 'SUCCESS' })]))
})

it('D1 旧场景和模板可备份恢复，读取补全但快照字节及恢复原始行不变', () => {
  const { db, scenes, templates, backups } = setup()
  for (const table of ['scenarios', 'scenario_templates']) {
    for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
      const config = JSON.parse(String(row.config_json)) as import('../../src/contracts/domain-models').ScenarioConfig
      const platform = config.platforms.find(item => item.id === 'UAV-01')!
      platform.waypoints = [platform.waypoints[0]!, { ...platform.waypoints[0]!, longitude: 120.01 }]
      for (const point of platform.waypoints) Reflect.deleteProperty(point, 'arrivalTime')
      Object.assign(config.scenario.environment, { temperatureC: 20 })
      const extensions = row.ui_extensions_json === null ? undefined : JSON.parse(String(row.ui_extensions_json))
      if (extensions) {
        Reflect.deleteProperty(extensions.jammers[0], 'direction')
        extensions.jammers[0].duration = 5
      }
      db.prepare(`UPDATE ${table} SET config_json=?, ui_extensions_json=?`).run(JSON.stringify(config), extensions ? JSON.stringify(extensions) : null)
    }
  }
  const original = Object.fromEntries(['scenarios', 'scenario_templates'].map(table => [table, db.prepare(`SELECT * FROM ${table}`).all()]))
  expect(backups.backup('LEGACY-MOTION')).toMatchObject({ ok: true, data: { status: 'VALID' } })
  expect(backups.listBackups()[0]?.status).toBe('VALID')
  const file = join(backups.directory, 'LEGACY-MOTION.db')
  const before = createHash('sha256').update(readFileSync(file)).digest('hex')
  db.exec('DELETE FROM scenarios; DELETE FROM scenario_templates')
  expect(backups.restore('LEGACY-MOTION')).toMatchObject({ ok: true, data: { result: 'SUCCESS', integrityValid: true } })
  const restored = scenes.load('SCN-001')!
  for (const config of [restored.config, templates.load()[0]!.config]) {
    const points = config.platforms.find((item: { id: string }) => item.id === 'UAV-01')!.waypoints
    expect(points).toHaveLength(2)
    expect(points[0]!.arrivalTime).toBeGreaterThanOrEqual(1)
    expect(points[1]!.arrivalTime).toBeGreaterThan(points[0]!.arrivalTime)
    expect(config.scenario.environment).not.toHaveProperty('temperatureC')
  }
  expect(restored.uiExtensions.jammers[0]).toHaveProperty('direction', 0)
  expect(restored.uiExtensions.jammers[0]).not.toHaveProperty('duration')
  for (const table of ['scenarios', 'scenario_templates']) expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual(original[table])
  expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(before)
})

it.each(['platforms', 'speed'])('D1 兼容不放过真正的 %s 错误，拒绝恢复且保留原报错', field => {
  const { db, backups } = setup()
  expect(backups.backup('INVALID-MOTION').ok).toBe(true)
  const file = join(backups.directory, 'INVALID-MOTION.db')
  const snapshot = new DatabaseSync(file)
  try {
    snapshot.exec(field === 'platforms'
      ? "UPDATE scenarios SET config_json=json_set(config_json, '$.platforms', 'invalid')"
      : "UPDATE scenarios SET config_json=json_set(config_json, '$.platforms[3].waypoints[0].speed', 'invalid')")
    expect(() => (backups as unknown as { validate(db: InstanceType<typeof DatabaseSync>): void }).validate(snapshot)).toThrow('备份场景数据无效。')
  } finally { snapshot.close() }
  // 登记实际摘要，证明拒绝源于业务校验而不是摘要不匹配。
  const catalog = new DatabaseSync(join(backups.directory, 'catalog.db'))
  try { catalog.prepare('UPDATE backups SET checksum=? WHERE backup_id=?').run(createHash('sha256').update(readFileSync(file)).digest('hex').toUpperCase(), 'INVALID-MOTION') }
  finally { catalog.close() }
  const before = db.prepare('SELECT * FROM scenarios').all()
  expect(backups.restore('INVALID-MOTION')).toMatchObject({ ok: true, data: { result: 'FAILURE', integrityValid: false } })
  expect(db.prepare('SELECT * FROM scenarios').all()).toEqual(before)
})


it('主库备份保留场景创建与修改时间，旧备份缺少显示名或时间列仍可恢复', async () => {
  const { auth, backups, db, scenes } = setup()
  const before = db.prepare('SELECT user_id,username,role,status,password_salt,password_hash FROM users').all()
  const createdAt = '2026-11-17T06:30:45.123Z'
  const updatedAt = '2026-11-18T09:15:20.456Z'
  db.prepare('UPDATE scenarios SET created_at=?, updated_at=?').run(createdAt, updatedAt)
  expect(backups.backup('LEGACY-NAMES').ok).toBe(true)
  db.exec('UPDATE scenarios SET created_at=NULL, updated_at=NULL')
  expect(backups.restore('LEGACY-NAMES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(scenes.load()?.createdAt).toBe(createdAt)
  expect(scenes.load()?.updatedAt).toBe(updatedAt)
  const file = join(backups.directory, 'LEGACY-NAMES.db')
  const old = new DatabaseSync(file)
  old.exec('ALTER TABLE users DROP COLUMN display_name; ALTER TABLE scenarios DROP COLUMN updated_at; ALTER TABLE scenarios DROP COLUMN created_at')
  old.close()
  const bytes = readFileSync(file)
  const catalog = new DatabaseSync(join(backups.directory, 'catalog.db'))
  try { catalog.prepare('UPDATE backups SET checksum=? WHERE backup_id=?').run(createHash('sha256').update(bytes).digest('hex').toUpperCase(), 'LEGACY-NAMES') }
  finally { catalog.close() }
  auth.save({ ...auth.list()[0]!, displayName: '临时显示名' })
  expect(backups.restore('LEGACY-NAMES')).toMatchObject({ ok: true, data: { result: 'SUCCESS' } })
  expect(db.prepare('SELECT user_id,username,role,status,password_salt,password_hash FROM users').all()).toEqual(before)
  expect(auth.list()[0]!.displayName).toBe('admin')
  expect(scenes.load()).not.toHaveProperty('createdAt')
  expect(scenes.load()).not.toHaveProperty('updatedAt')
  expect(await auth.verify('admin', password)).toBe(true)
  expect(readFileSync(file)).toEqual(bytes)
})
