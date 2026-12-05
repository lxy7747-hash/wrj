import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { BackupRecord, BackupPlan, BackupPlanStatus, BackupExecution, RestoreResult } from '../../src/contracts/domain-models.js'
import type { AdminResult, BackupStorage } from '../admin/projection.js'
import { isBackupPlan, isBackupPlanStatus } from '../../src/features/admin/backup-plan.js'
import { BackupSqliteStorage, missingLegacyBackupColumns } from './backup-sqlite.js'
import { SYSTEM_BACKUP_SCOPES, SYSTEM_SCOPES, SYSTEM_TABLES, reconcileEquipmentReferences, retainedParameterConflict, validateSystemSnapshot, validateSystemSnapshotStructure, type BackupScope } from './system-backup-validation.js'
import { BackupValidationCache, fileFingerprint } from './backup-validation-cache.js'

type TableSnapshot = { scope: BackupScope; table: string; sql: string; rows: Record<string, SQLInputValue>[] }
const files = { equipment: 'equipment.db', access: 'access-control.db', master: 'master-data.db', archives: 'archives.db', settings: 'runtime-config.db' }
const validId = (id: string) => /^[A-Za-z0-9_-]{1,80}$/.test(id)
const validName = (name: string) => typeof name === 'string' && name.trim().length > 0 && name.length <= 80
const unavailable = (message = '备份存储不可用或被占用，操作未成功；请检查磁盘和数据库后重试。'): AdminResult<never> => ({ ok: false, status: 503, code: 'ATOMIC_REPLACE_FAILED', message })
const schemaQuery = "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"
/** 校验规则变化时递增，使登记结果重检。 */
const VALIDATION_VERSION = 6
const SCOPED_FORMAT = 'SYSTEM_SQLITE_V2'
const LEGACY_FORMAT = 'SYSTEM_SQLITE_V1'
type SystemBackupFormat = typeof SCOPED_FORMAT | typeof LEGACY_FORMAT
/** 旧备份缺少这些装备表时，在内存校验副本中补齐空表。 */
const LEGACY_OPTIONAL_EQUIPMENT_TABLES = ['equipment_published_references', 'equipment_lifecycle_events', 'equipment_verification', 'equipment_legacy_unverified'] as const

/** 受控 SQLite 包保存备份范围内的业务库；恢复按白名单复制表数据。 */
export class SystemBackupSqliteStorage implements BackupStorage {
  private readonly db: DatabaseSync
  private readonly catalog: DatabaseSync
  private readonly legacy: BackupSqliteStorage
  readonly directory: string
  private readonly schema = new Map<string, string>()
  private timer: ReturnType<typeof setInterval> | undefined
  private readonly validationCache = new BackupValidationCache()
  private validationKey = ''

  constructor(path: string, private readonly now: () => Date = () => new Date()) {
    this.legacy = new BackupSqliteStorage(path)
    this.directory = this.legacy.directory
    this.db = new DatabaseSync(path)
    let catalog: DatabaseSync | undefined
    try {
      this.db.exec('PRAGMA busy_timeout=1000; PRAGMA trusted_schema=OFF')
      for (const [scope, file] of Object.entries(files)) {
        const target = join(dirname(realpathSync(path)), file)
        this.requireRegularFile(target)
        this.db.prepare(`ATTACH DATABASE ? AS ${scope}`).run(target)
      }
      for (const scope of SYSTEM_SCOPES) {
        const rows = this.db.prepare(schemaQuery.replace('sqlite_master', `${scope}.sqlite_master`)).all()
        if (rows.length !== SYSTEM_TABLES[scope].length || rows.some(row => row.type !== 'table' || !(SYSTEM_TABLES[scope] as readonly string[]).includes(String(row.name)))) throw new Error('业务库结构不兼容。')
        for (const row of rows) this.schema.set(`${scope}.${row.name}`, String(row.sql))
        this.db.exec(`PRAGMA ${scope}.synchronous=FULL`)
      }
      this.validationKey = createHash('sha256').update(JSON.stringify([VALIDATION_VERSION, ...this.schema])).digest('hex')
      catalog = new DatabaseSync(join(this.directory, 'catalog.db'))
      this.catalog = catalog
      catalog.exec(`PRAGMA busy_timeout=1000;
        CREATE TABLE IF NOT EXISTS system_backups (backup_id TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS backup_plan (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL, next_run TEXT) STRICT;
        CREATE TABLE IF NOT EXISTS backup_executions (id INTEGER PRIMARY KEY, value TEXT NOT NULL) STRICT;`)
      // 登记校验结果供列表复用；旧目录补列，尚无登记结果的备份在首次列出时完整校验一次。
      const columns = new Set(catalog.prepare('PRAGMA table_info(system_backups)').all().map(row => String(row.name)))
      for (const [column, type] of [['fingerprint', 'TEXT'], ['validation_key', 'TEXT'], ['valid', 'INTEGER'], ['format', `TEXT NOT NULL DEFAULT '${LEGACY_FORMAT}'`]]) {
        if (!columns.has(column)) catalog.exec(`ALTER TABLE system_backups ADD COLUMN ${column} ${type}`)
      }
      catalog.prepare('INSERT OR IGNORE INTO backup_plan VALUES (1, ?, NULL)').run(JSON.stringify({ version: 1, enabled: false, name: '定时备份', intervalMinutes: 1440 }))
      this.planStatus()
    } catch (error) { catalog?.close(); this.db.close(); this.legacy.close(); throw error }
  }

  private requireRegularFile(path: string): void {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(path) !== resolve(path)) throw new Error('备份对象必须是受控普通文件。')
  }
  private file(id: string): string {
    if (!validId(id)) throw new Error('备份编号不合法。')
    return join(this.directory, `${id}.system.db`)
  }
  private checksum(path: string): string { this.requireRegularFile(path); return createHash('sha256').update(readFileSync(path)).digest('hex').toUpperCase() }

  private recordKey(checksum: string, format: SystemBackupFormat): string { return `${this.validationKey}:${format}:${checksum}` }

  /** 文件指纹、登记摘要和校验规则均未变化时沿用登记结果；否则完整校验并回写。恢复不使用此结果。 */
  private listedValid(path: string, row: Record<string, SQLInputValue>, format: SystemBackupFormat): boolean {
    const checksum = String(row.checksum)
    const fingerprint = fileFingerprint(path)
    const key = this.recordKey(checksum, format)
    if (row.fingerprint === fingerprint && row.validation_key === key && (row.valid === 0 || row.valid === 1)) return row.valid === 1
    const result = this.validationCache.check(path, key, () => {
      if (this.checksum(path) !== checksum) throw new Error('备份摘要不一致。')
      this.readSnapshot(path, 'restore', format)
    })
    // 锁冲突等临时失败本次显示不可用，但不登记，下次列出重新完整校验。
    if (result === 'UNKNOWN') return false
    try {
      if (fileFingerprint(path) === fingerprint) this.catalog.prepare('UPDATE system_backups SET fingerprint=?, validation_key=?, valid=? WHERE backup_id=? AND checksum=?').run(fingerprint, key, result === 'VALID' ? 1 : 0, String(row.backup_id), checksum)
    } catch { /* 登记失败只影响下次是否重检，内存缓存仍有效。 */ }
    return result === 'VALID'
  }

  listBackups(): BackupRecord[] {
    const paths = new Set<string>()
    const records: BackupRecord[] = this.catalog.prepare('SELECT * FROM system_backups ORDER BY created_at, backup_id').all().map(row => {
      const format = row.format === SCOPED_FORMAT ? SCOPED_FORMAT : LEGACY_FORMAT
      const record: BackupRecord = { backupId: String(row.backup_id), name: String(row.name), checksum: String(row.checksum), createdAt: String(row.created_at), status: 'INVALID', format }
      try {
        const path = this.file(record.backupId)
        paths.add(path)
        if (this.listedValid(path, row, format)) record.status = 'VALID'
      } catch { /* 保留损坏或缺失目录记录，不能当成有效备份。 */ }
      return record
    })
    this.validationCache.retain(paths)
    return [...this.legacy.listBackups().map(row => ({ ...row, format: 'MAIN_SQLITE_V1' as const })), ...records]
  }

  private capture(): TableSnapshot[] {
    return [...this.schema].flatMap(([key, sql]) => {
      const [scope, table] = key.split('.') as [BackupScope, string]
      if (!SYSTEM_BACKUP_SCOPES.some(included => included === scope)) return []
      const actual = this.db.prepare(`SELECT sql FROM ${scope}.sqlite_master WHERE type='table' AND name=?`).get(table)
      if (actual?.sql !== sql) throw new Error('数据库结构已变化。')
      return { scope, table, sql, rows: this.db.prepare(`SELECT * FROM ${key}`).all() as Record<string, SQLInputValue>[] }
    })
  }

  private insertRows(db: DatabaseSync, key: string, rows: Record<string, SQLInputValue>[]): void {
    const [scope, table] = key.split('.')
    const columns = db.prepare(`PRAGMA ${scope}.table_info(${table})`).all().map(row => String(row.name))
    const statement = db.prepare(`INSERT INTO ${key} (${columns.map(column => `"${column}"`).join(',')}) VALUES (${columns.map(() => '?').join(',')})`)
    for (const row of rows) {
      if (typeof row !== 'object' || row === null || Array.isArray(row) || Object.keys(row).length !== columns.length || !columns.every(column => Object.hasOwn(row, column))) throw new Error('备份字段不完整。')
      statement.run(...columns.map(column => row[column]!))
    }
  }

  private normalize(tables: TableSnapshot[], scopes: readonly BackupScope[], format: SystemBackupFormat): TableSnapshot[] {
    if (!Array.isArray(tables) || new Set(tables.map(row => `${row.scope}.${row.table}`)).size !== tables.length) throw new Error('备份范围不完整。')
    const expected = scopes.flatMap(scope => SYSTEM_TABLES[scope].map(table => `${scope}.${table}`))
    const allowed = new Set(expected)
    const optional = new Set<string>(format === LEGACY_FORMAT ? LEGACY_OPTIONAL_EQUIPMENT_TABLES.map(table => `equipment.${table}`) : [])
    const provided = new Set<string>()
    const compatible = tables.map(table => {
      const key = `${table.scope}.${table.table}`
      const sql = this.schema.get(key)
      if (!allowed.has(key) || !sql || !Array.isArray(table.rows)) throw new Error('备份结构不兼容。')
      provided.add(key)
      if (table.sql === sql) return table
      const missingColumns = table.scope === 'main' ? missingLegacyBackupColumns(table.table, table.sql, sql) : null
      if (!missingColumns || missingColumns.length === 0) throw new Error('备份结构不兼容。')
      // 只转换校验后的内存副本，旧备份文件及其校验和保持原样。
      return { ...table, sql, rows: table.rows.map(row => {
        if (typeof row !== 'object' || row === null || Array.isArray(row) || missingColumns.some(column => Object.hasOwn(row, column))) {
          throw new Error('备份字段不完整。')
        }
        const filled: Record<string, SQLInputValue> = { ...row }
        for (const column of missingColumns) filled[column] = null
        return filled
      }) }
    })
    const missing = expected.filter(key => !provided.has(key))
    if (missing.some(key => !optional.has(key))) throw new Error('备份范围不完整。')
    const filled: TableSnapshot[] = missing.map(key => {
      const [scope, table] = key.split('.') as [BackupScope, string]
      return { scope, table, sql: this.schema.get(key)!, rows: [] }
    })
    return [...compatible, ...filled]
  }

  private validate(tables: TableSnapshot[], mode: 'restore' | 'raw' = 'restore', format: SystemBackupFormat = SCOPED_FORMAT): TableSnapshot[] {
    const scopes: readonly BackupScope[] = format === SCOPED_FORMAT ? SYSTEM_BACKUP_SCOPES : SYSTEM_SCOPES
    const normalized = this.normalize(tables, scopes, format)
    const scratch = new DatabaseSync(':memory:')
    try {
      for (const scope of scopes) if (scope !== 'main') scratch.exec(`ATTACH DATABASE ':memory:' AS ${scope}`)
      for (const table of normalized) {
        const key = `${table.scope}.${table.table}`
        const sql = this.schema.get(key)
        if (!sql || table.sql !== sql || !Array.isArray(table.rows)) throw new Error('备份结构不兼容。')
        // 只执行当前程序从现有白名单表读取且完全匹配的 DDL，不执行备份提供的任意 SQL。
        scratch.exec(sql.replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?\S+\s*\(/i, `CREATE TABLE ${key} (`))
        this.insertRows(scratch, key, table.rows)
      }
      if (mode === 'raw') validateSystemSnapshotStructure(scratch, scopes)
      else validateSystemSnapshot(scratch, scopes)
      return normalized
    } finally { scratch.close() }
  }

  /** 恢复前备份与随后恢复写入必须属于同一锁定时点。 */
  private writeLocked(backupId: string, name: string): AdminResult<BackupRecord> {
    return this.writeSnapshot(backupId, name, this.capture(), 'raw')
  }

  private writeSnapshot(backupId: string, name: string, tables: TableSnapshot[], mode: 'restore' | 'raw' = 'restore'): AdminResult<BackupRecord> {
    let created = false
    const path = this.file(backupId)
    try {
      if (this.catalog.prepare('SELECT 1 FROM system_backups WHERE backup_id=? UNION ALL SELECT 1 FROM backups WHERE backup_id=?').get(backupId, backupId)) return { ok: false, code: 'CONFLICT', status: 409, message: '备份编号已存在，未覆盖原备份。' }
      // 恢复前原始备份在写锁内只做写入后回读的一次结构校验，业务校验推迟到列表展示时。
      if (mode === 'restore') this.validate(tables)
      // 独占创建确保补偿只会删除本次创建的文件，已有同名文件绝不覆盖。
      try { closeSync(openSync(path, 'wx')); created = true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, code: 'CONFLICT', status: 409, message: '备份文件已存在，未覆盖。' }; throw error }
      const snapshot = new DatabaseSync(path)
      try {
        snapshot.exec('CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK(id=1), format TEXT NOT NULL, payload TEXT NOT NULL) STRICT;')
        snapshot.prepare('INSERT INTO snapshot VALUES (1, ?, ?)').run(SCOPED_FORMAT, JSON.stringify(tables))
      } finally { snapshot.close() }
      const checksum = this.checksum(path)
      this.readSnapshot(path, mode)
      // 原始备份尚未完成业务校验，登记为待校验，在列表完成校验前不能作为恢复来源。
      const validated = mode === 'restore'
      const record: BackupRecord = { backupId, name, status: validated ? 'VALID' : 'INVALID', checksum, createdAt: this.now().toISOString(), format: SCOPED_FORMAT }
      this.catalog.prepare('INSERT INTO system_backups (backup_id, name, checksum, created_at, fingerprint, validation_key, valid, format) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(backupId, name, checksum, record.createdAt, fileFingerprint(path), validated ? this.recordKey(checksum, SCOPED_FORMAT) : null, validated ? 1 : null, SCOPED_FORMAT)
      return { ok: true, data: record }
    } catch {
      if (created) {
        try { if (!this.catalog.prepare('SELECT 1 FROM system_backups WHERE backup_id=?').get(backupId)) unlinkSync(path) }
        catch { return unavailable(`备份失败，${backupId}.system.db 可能残留；请核对目录登记后仅处理未登记文件。`) }
      }
      return unavailable()
    }
  }

  backup(backupId = `BACKUP-${randomUUID()}`, name = '手动备份'): AdminResult<BackupRecord> {
    if (!validId(backupId) || !validName(name)) return { ok: false, code: 'VALIDATION_FAILED', status: 422, message: '备份编号或名称不正确。', fieldPath: 'name' }
    let transaction = false
    let tables: TableSnapshot[]
    try {
      // 在同一写事务内物化白名单业务库快照；校验和文件 I/O 在释放写锁后进行。
      this.db.exec('BEGIN IMMEDIATE'); transaction = true
      tables = this.capture()
      this.db.exec('ROLLBACK'); transaction = false
    } catch { return unavailable() }
    finally { if (transaction) this.db.exec('ROLLBACK') }
    return this.writeSnapshot(backupId, name, tables)
  }

  private readSnapshot(path: string, mode: 'restore' | 'raw' = 'restore', format: SystemBackupFormat = SCOPED_FORMAT): TableSnapshot[] {
    this.requireRegularFile(path)
    const snapshot = new DatabaseSync(path, { readOnly: true })
    try {
      const integrity = snapshot.prepare('PRAGMA integrity_check').all()
      const rows = snapshot.prepare('SELECT * FROM snapshot').all()
      if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok' || rows.length !== 1 || rows[0]?.id !== 1 || rows[0]?.format !== format) throw new Error('备份包不正确。')
      const raw = JSON.parse(String(rows[0].payload)) as TableSnapshot[]
      return this.validate(raw, mode, format)
    } finally { snapshot.close() }
  }

  restore(backupId: string): AdminResult<RestoreResult> {
    let transaction = false
    try {
      const record = this.catalog.prepare('SELECT * FROM system_backups WHERE backup_id=?').get(backupId)
      if (!record) return { ok: false, code: 'NOT_FOUND', status: 404, message: '未找到完整系统备份；旧主库备份仅保留查看，不可作为多库恢复来源。', fieldPath: 'backupId' }
      // 跨库断电原子性依赖 rollback journal，WAL/MEMORY/OFF 明确拒绝，不能暗改用户日志模式。
      for (const scope of SYSTEM_SCOPES) if (!['delete', 'truncate', 'persist'].includes(String(this.db.prepare(`PRAGMA ${scope}.journal_mode`).get()?.journal_mode))) return unavailable('多库恢复要求所有业务库使用回滚日志模式；检测到 WAL 或不安全模式，未执行恢复。')
      this.db.exec('BEGIN IMMEDIATE'); transaction = true
      const prebackup = this.writeLocked(`PREBACKUP-${randomUUID()}`, '恢复前自动备份')
      if (!prebackup.ok) return prebackup
      const result: RestoreResult = { prebackupId: prebackup.data.backupId, integrityValid: false, progress: 0, result: 'FAILURE', rolledBack: false, generated: true }
      let tables: TableSnapshot[]
      try {
        const path = this.file(backupId)
        if (this.checksum(path) !== record.checksum) return { ok: true, data: result }
        const format = record.format === SCOPED_FORMAT ? SCOPED_FORMAT : LEGACY_FORMAT
        tables = this.readSnapshot(path, 'restore', format)
        if (this.checksum(path) !== record.checksum) return { ok: true, data: result }
      } catch { return { ok: true, data: result } }
      result.integrityValid = true
      const scenes = tables.find(table => table.scope === 'main' && table.table === 'scenarios')!.rows
      const templates = tables.find(table => table.scope === 'main' && table.table === 'scenario_templates')!.rows
      const conflict = retainedParameterConflict(this.db, scenes, templates)
      if (conflict) return { ok: false, status: 409, code: 'CONFLICT', fieldPath: 'backupId', message: conflict }
      const currentScenes = this.db.prepare('SELECT id, config_json FROM main.scenarios').all() as Record<string, SQLInputValue>[]
      const environment = this.db.prepare('SELECT environment FROM settings.runtime_config WHERE id=1').get()?.environment
      try {
        // 保留装备与通用基础数据；同步失效或回滚的装备引用索引，延迟到提交时检查备份范围内的外键。
        this.db.exec('PRAGMA defer_foreign_keys=ON')
        for (const table of tables) {
          if (!SYSTEM_BACKUP_SCOPES.some(scope => scope === table.scope) || (table.scope === 'main' && table.table === 'audit_logs')) continue
          const key = `${table.scope}.${table.table}`
          this.db.exec(`DELETE FROM ${key}`)
          this.insertRows(this.db, key, table.rows)
        }
        reconcileEquipmentReferences(this.db, currentScenes, scenes)
        // 保留当前部署的环境基线，恢复值立即生效且不会在下次同配置启动时被覆盖。
        this.db.prepare('UPDATE settings.runtime_config SET environment=? WHERE id=1').run(environment as string)
        validateSystemSnapshot(this.db, SYSTEM_BACKUP_SCOPES)
        this.db.exec('COMMIT'); transaction = false
        result.result = 'SUCCESS'; result.progress = 100
      } catch { this.db.exec('ROLLBACK'); transaction = false; result.rolledBack = true }
      return { ok: true, data: result }
    } catch { return unavailable() }
    finally { if (transaction) this.db.exec('ROLLBACK') }
  }

  planStatus(): BackupPlanStatus {
    const row = this.catalog.prepare('SELECT * FROM backup_plan WHERE id=1').get()
    const status = { plan: JSON.parse(String(row?.value)), nextRunAt: row?.next_run ?? null,
      executions: this.catalog.prepare('SELECT value FROM backup_executions ORDER BY id DESC LIMIT 20').all().map(item => JSON.parse(String(item.value))) }
    if (!isBackupPlanStatus(status)) throw new Error('备份计划或执行记录损坏。')
    return status
  }
  savePlan(plan: BackupPlan): AdminResult<BackupPlanStatus> {
    if (!isBackupPlan(plan)) return { ok: false, code: 'VALIDATION_FAILED', status: 422, message: '备份计划参数不正确。', fieldPath: 'plan' }
    try {
      const current = this.planStatus()
      if (current.plan.version !== plan.version) return { ok: false, code: 'VERSION_CONFLICT', status: 409, message: '备份计划已变化，请刷新后重试。', fieldPath: 'version' }
      const nextRunAt = !plan.enabled ? null : current.plan.enabled && current.plan.intervalMinutes === plan.intervalMinutes
        ? current.nextRunAt : new Date(this.now().getTime() + plan.intervalMinutes * 60000).toISOString()
      const saved = this.catalog.prepare("UPDATE backup_plan SET value=?, next_run=? WHERE id=1 AND json_extract(value, '$.version')=?").run(JSON.stringify({ ...plan, version: plan.version + 1 }), nextRunAt, plan.version)
      if (saved.changes !== 1) return { ok: false, code: 'VERSION_CONFLICT', status: 409, message: '备份计划已变化，请刷新后重试。', fieldPath: 'version' }
      return { ok: true, data: this.planStatus() }
    } catch { return unavailable('备份计划保存失败，请刷新核实。') }
  }
  tick(): void {
    // 先持久化认领和失败记录；进程中断不会把未完成任务显示成功，也不会无限补跑错过的周期。
    this.catalog.exec('BEGIN IMMEDIATE')
    let executionId: number | bigint
    let plan: BackupPlan
    let startedAt: string
    try {
      const current = this.planStatus()
      const now = this.now()
      if (!current.plan.enabled || current.nextRunAt === null || Date.parse(current.nextRunAt) > now.getTime()) { this.catalog.exec('ROLLBACK'); return }
      plan = current.plan; startedAt = now.toISOString()
      this.catalog.prepare('UPDATE backup_plan SET next_run=? WHERE id=1').run(new Date(now.getTime() + plan.intervalMinutes * 60000).toISOString())
      executionId = this.catalog.prepare('INSERT INTO backup_executions(value) VALUES (?)').run(JSON.stringify({ startedAt, completedAt: startedAt, result: 'FAILURE', backupId: null, message: '执行中断或结果未确认，请检查服务日志。' })).lastInsertRowid
      this.catalog.exec('COMMIT')
    } catch (error) { this.catalog.exec('ROLLBACK'); throw error }
    const result = this.backup(undefined, plan.name)
    const execution: BackupExecution = { startedAt, completedAt: this.now().toISOString(), result: result.ok ? 'SUCCESS' : 'FAILURE', backupId: result.ok ? result.data.backupId : null, message: result.ok ? '计划备份完成并通过完整性校验。' : result.message }
    this.catalog.prepare('UPDATE backup_executions SET value=? WHERE id=?').run(JSON.stringify(execution), executionId)
  }
  start(): void {
    if (this.timer) return
    const run = () => { try { this.tick() } catch (error) { console.error('备份计划检查失败，未确认执行成功。', error) } }
    run()
    this.timer = setInterval(run, 60_000)
    this.timer.unref()
  }
  deleteBackup(backupId: string): AdminResult<{ deleted: boolean; objectId: string }> {
    if (!validId(backupId)) return { ok: false, code: 'VALIDATION_FAILED', status: 422, message: '备份编号不合法。', fieldPath: 'backupId' }
    try {
      const existing = this.catalog.prepare('SELECT 1 FROM system_backups WHERE backup_id=?').get(backupId)
      if (!existing) return this.legacy.deleteBackup(backupId)
      this.catalog.prepare('DELETE FROM system_backups WHERE backup_id=?').run(backupId)
      const path = this.file(backupId)
      try {
        const stat = lstatSync(path)
        if (stat.isFile() && !stat.isSymbolicLink() && realpathSync(path) === resolve(path)) unlinkSync(path)
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      return { ok: true, data: { deleted: true, objectId: backupId } }
    } catch { return unavailable() }
  }

  close(): void { if (this.timer) clearInterval(this.timer); this.catalog.close(); this.db.close(); this.legacy.close() }
}
