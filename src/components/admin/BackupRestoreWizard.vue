<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useRouter } from 'vue-router'
import { APP_CONFIG } from '../../config/app.config'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { formatDateTime } from '../../features/shared/date-time'
import type { BackupRecord } from '../../contracts/domain-models'

const store = useAdminStore()
const auth = useAuthStore()
const router = useRouter()
const backupName = ref('手动备份')
const searchKeyword = ref('')
const onlyRestorable = ref(false)

const feedback = computed(() => store.maintenance.backup)
const pending = computed(() => ['LOADING', 'VALIDATING', 'EXECUTING'].includes(feedback.value.state))
const restore = computed(() => store.restoreResult)
const sortedBackups = computed(() => [...store.backups].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.backupId.localeCompare(b.backupId)))
const restorableCount = computed(() => sortedBackups.value.filter(isRestorable).length)
const invalidCount = computed(() => sortedBackups.value.filter(backup => backup.status !== 'VALID' && backup.status !== 'VALID_FIXTURE').length)
const isFiltered = computed(() => searchKeyword.value.trim() !== '' || onlyRestorable.value)
const filteredBackups = computed(() => {
  const keyword = searchKeyword.value.trim().toLowerCase()
  return sortedBackups.value.filter(backup => {
    if (onlyRestorable.value && !isRestorable(backup)) return false
    if (!keyword) return true
    return (backup.name || '历史备份').toLowerCase().includes(keyword)
      || backup.backupId.toLowerCase().includes(keyword)
  })
})
function isRestorable(backup: BackupRecord): boolean { return backup.status !== 'INVALID' && backup.format !== 'MAIN_SQLITE_V1' }
function backupScopeLabel(backup: BackupRecord): string {
  if (backup.status.endsWith('_FIXTURE')) return 'Mock 演示'
  if (backup.format === 'SYSTEM_SQLITE_V2') return '四库备份'
  if (backup.format === 'SYSTEM_SQLITE_V1') return '历史六库备份'
  return '旧主库备份'
}
const backupScopeSummary = '场景、模板、账号、角色权限、历史归档和运行配置'

function reload(): void { void store.loadMaintenance('backup') }

async function removeBackup(backup: BackupRecord): Promise<void> {
  if (pending.value) return
  const epoch = store.maintenanceEpoch
  try {
    await ElMessageBox.confirm(
      `确认删除备份“${backup.name || '历史备份'}”（${backup.backupId}）？删除后磁盘快照文件将一并清理，无法恢复。`,
      '删除备份',
      { confirmButtonText: '确认删除', cancelButtonText: '取消', type: 'warning' },
    )
    if (epoch !== store.maintenanceEpoch) return
    const deleted = await store.deleteBackup(backup.backupId)
    if (epoch !== store.maintenanceEpoch || !deleted) return
    ElMessage.success('备份记录已删除。')
  } catch { /* 取消删除 */ }
}

/** 确认备份或恢复；取消或离开当前页面后不执行请求。 */
async function execute(backup?: BackupRecord): Promise<void> {
  if (pending.value || (backup && !isRestorable(backup))) return
  const targetId = backup?.backupId ?? ''
  const name = backupName.value
  if (!backup && (!name.trim() || name.length > 80)) { ElMessage.error('请输入 1～80 字的备份名称。'); return }
  const epoch = store.maintenanceEpoch
  const masterDataClause = APP_CONFIG.systemManagement.showMasterData ? '装备和通用基础数据保留现状；' : ''
  const backupMasterDataClause = APP_CONFIG.systemManagement.showMasterData ? '\n装备和通用基础数据保留在原库。' : ''
  const message = backup ? [
    `备份名称：${backup.name || '历史备份'}`,
    `创建时间：${formatDateTime(backup.createdAt)}`,
    `恢复范围：${backupScopeSummary}`,
    '',
    `• ${masterDataClause}审计与文件读取记录保留；`,
    '• 账号及密码将恢复到备份时的状态，之后新增的账号可能消失，请确认掌握备份中的管理员账号和密码；',
    '• 系统将先自动创建恢复前备份，校验失败不执行恢复，写入失败整体回滚；成功后需重新登录。',
  ].join('\n') : [
    `备份名称：${name}`,
    `备份范围：${backupScopeSummary}${backupMasterDataClause}`,
    '',
    '备份文件含账号验证信息，未加密，请妥善保管。',
  ].join('\n')
  try {
    await ElMessageBox.confirm(message, backup ? '恢复备份' : '创建备份', {
      confirmButtonText: '确认执行',
      cancelButtonText: '取消',
      type: 'warning',
      customClass: 'br-confirmation',
    })
    if (epoch !== store.maintenanceEpoch || pending.value) return
    if (backup && !store.backups.some(row => row.backupId === targetId && isRestorable(row))) return
    const succeeded = await store.runMaintenanceAction(backup ? 'RESTORE' : 'BACKUP', targetId, backup ? undefined : name)
    if (epoch !== store.maintenanceEpoch || !succeeded) return
    ElMessage.success(feedback.value.message)
    if (backup && restore.value?.generated) {
      ElMessage.info({ message: `已自动保留恢复前备份：${restore.value.prebackupId}`, duration: 8000 })
      auth.resetToSafeEmpty()
      await router.replace('/login')
    }
  } catch { /* 用户取消时保留当前记录。 */ }
}

onMounted(reload)
onBeforeUnmount(() => store.resetMaintenance())
</script>

<template>
  <section id="cap-bfhf" class="backup-page" aria-label="数据库备份与恢复" data-testid="backup-panel">
    <div class="console-panel console-section br-card">
      <header class="br-header">
        <div class="br-header__title">
          <p class="section-kicker">灾备维护</p>
          <h3>数据库备份 / 恢复</h3>
          <p class="br-scope-note">
            新备份包含{{ backupScopeSummary }}。操作审计记录始终保留。
          </p>
        </div>
        <div class="br-header__right">
          <div class="summary-strip" aria-label="备份摘要">
            <span class="console-chip"><b>{{ sortedBackups.length }}</b> 备份总数</span>
            <span class="console-chip summary-chip--ok"><b>{{ restorableCount }}</b> 可恢复</span>
            <span v-if="invalidCount > 0" class="console-chip summary-chip--invalid"><b>{{ invalidCount }}</b> 校验失败</span>
          </div>
          <el-button :disabled="pending" @click="reload">刷新记录</el-button>
        </div>
      </header>

      <div class="br-create-panel" aria-label="创建手动备份">
        <div class="br-create-panel__controls">
          <span class="br-field-label">备份名称</span>
          <el-input
            v-model="backupName"
            aria-label="备份名称"
            placeholder="输入备份名称，如：发布前快照"
            maxlength="80"
            clearable
            class="br-name-input"
            :disabled="pending"
            @keyup.enter="execute()"
          />
          <el-button type="primary" :loading="pending" :disabled="pending" data-testid="backup-create" @click="execute()">创建备份</el-button>
        </div>
        <span class="br-create-hint">恢复前系统将自动生成保护快照，失败整体回滚</span>
      </div>

      <el-alert v-if="feedback.state === 'ERROR' && feedback.message" :title="feedback.message" type="error" :closable="false" show-icon data-testid="backup-feedback" />

      <div class="br-filter-bar">
        <div class="br-filter-bar__controls">
          <el-input
            v-model="searchKeyword"
            clearable
            placeholder="搜索备份名称或编号"
            aria-label="搜索备份"
            class="br-search-input"
          />
          <el-checkbox v-model="onlyRestorable" data-testid="filter-restorable">仅显示可恢复备份</el-checkbox>
        </div>
        <span class="br-filter-meta">
          {{ isFiltered ? `匹配 ${filteredBackups.length} / ${sortedBackups.length} 条记录` : '按创建时间倒序排列' }}
        </span>
      </div>

      <div class="console-table-frame br-table-frame">
        <el-table
          v-loading="pending"
          element-loading-text="正在加载数据。"
          :data="filteredBackups"
          row-key="backupId"
          stripe
          :row-class-name="({ row }: { row: BackupRecord }) => (row.status === 'VALID' || row.status === 'VALID_FIXTURE') ? '' : 'br-row--invalid'"
          empty-text="暂无备份记录"
          data-testid="backup-table"
        >
          <el-table-column prop="backupId" label="备份编号" min-width="196" show-overflow-tooltip>
            <template #default="{ row }"><code class="br-mono">{{ row.backupId }}</code></template>
          </el-table-column>
          <el-table-column prop="name" label="备份名称" min-width="170" show-overflow-tooltip>
            <template #default="{ row }"><span class="br-name">{{ row.name || '历史备份' }}</span></template>
          </el-table-column>
          <el-table-column prop="createdAt" label="创建时间" width="176">
            <template #default="{ row }"><span class="br-time">{{ formatDateTime(row.createdAt) }}</span></template>
          </el-table-column>
          <el-table-column label="完整性" width="112" align="center">
            <template #default="{ row }">
              <el-tooltip
                :disabled="row.status === 'VALID' || row.status === 'VALID_FIXTURE'"
                content="文件缺失、损坏或 SHA-256 校验和不匹配，不可用于恢复"
                placement="top"
              >
                <span
                  class="br-status-badge"
                  :class="row.status === 'VALID' || row.status === 'VALID_FIXTURE' ? 'br-status-badge--valid' : 'br-status-badge--invalid'"
                >
                  {{ row.status === 'VALID' || row.status === 'VALID_FIXTURE' ? '校验通过' : '校验失败' }}
                </span>
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column label="范围" width="128">
            <template #default="{ row }">
              <span class="br-scope-pill">{{ backupScopeLabel(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="136" align="center" fixed="right">
            <template #default="{ row }">
              <div class="br-row-actions">
                <el-button
                  link
                  type="primary"
                  :disabled="pending || !isRestorable(row)"
                  @click="execute(row)"
                >恢复</el-button>
                <el-button
                  link
                  type="danger"
                  :disabled="pending"
                  :data-testid="`delete-backup-${row.backupId}`"
                  @click="removeBackup(row)"
                >删除</el-button>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div v-if="restore" class="maintenance-result br-restore-card" data-testid="restore-result">
        <div class="br-restore-card__head">
          <span class="br-restore-card__title">恢复执行结果</span>
          <span
            class="br-status-badge"
            :class="restore.result === 'SUCCESS' ? 'br-status-badge--valid' : 'br-status-badge--invalid'"
          >
            {{ restore.result === 'SUCCESS' ? '执行成功' : '执行失败' }}
          </span>
        </div>
        <el-steps :active="restore.result === 'SUCCESS' ? 3 : restore.integrityValid ? 2 : 1" :process-status="restore.result === 'FAILURE' ? 'error' : 'success'" finish-status="success" simple>
          <el-step title="恢复前备份" /><el-step title="完整性校验" /><el-step :title="restore.rolledBack ? '失败回滚' : '受控恢复'" />
        </el-steps>
        <el-progress :percentage="restore.progress" :status="restore.result === 'SUCCESS' ? 'success' : 'exception'" />
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="恢复前备份"><code class="br-mono">{{ restore.prebackupId }}</code></el-descriptions-item>
          <el-descriptions-item label="完整性校验">{{ restore.integrityValid ? '通过' : '失败，恢复未开始' }}</el-descriptions-item>
          <el-descriptions-item label="结果">{{ restore.result === 'SUCCESS' ? '成功' : '失败' }}</el-descriptions-item>
          <el-descriptions-item label="回滚">{{ restore.rolledBack ? '已回滚' : '无需回滚' }}</el-descriptions-item>
        </el-descriptions>
      </div>
    </div>
  </section>
</template>

<style scoped>
.backup-page {
  display: grid;
  align-content: start;
  gap: var(--space-3, 0.75rem);
  min-width: 0;
}

.br-card {
  display: grid;
  align-content: start;
  min-width: 0;
  gap: var(--space-3, 0.75rem);
  padding: var(--space-4, 1rem);
  box-shadow: none;
}

.br-header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3, 0.75rem);
  align-items: flex-start;
  justify-content: space-between;
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}

.br-header__title {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  flex: 1 1 320px;
}

.section-kicker {
  margin: 0;
  color: var(--console-cyan, #44d2ff);
  font-size: var(--console-font-size-min, 12px);
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.br-header__title h3 {
  margin: 0;
  color: var(--console-text, var(--el-text-color-primary));
  font-size: 1rem;
  font-weight: 600;
}

.br-scope-note {
  margin: 0.15rem 0 0;
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
  line-height: 1.5;
}

.br-header__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3, 0.75rem);
}

.summary-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 0.5rem);
}

.summary-strip .console-chip {
  min-height: 1.75rem;
  padding: 0 var(--space-2, 0.5rem);
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-weight: 500;
  font-size: var(--console-font-size-min, 12px);
  letter-spacing: 0.02em;
}

.summary-strip b {
  color: var(--console-cyan, #44d2ff);
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 0.875rem;
}

.summary-strip .summary-chip--ok {
  border-color: color-mix(in srgb, var(--console-teal, #2dd4bf) 55%, var(--console-border, #1e3448));
}

.summary-chip--ok b {
  color: var(--console-teal, #2dd4bf);
}

.summary-strip .summary-chip--invalid {
  border-color: color-mix(in srgb, #f87171 55%, var(--console-border, #1e3448));
}

.summary-chip--invalid b {
  color: #f87171;
}

.br-create-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem 1rem;
  padding: 0.65rem 0.9rem;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 82%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--console-surface-muted, rgba(13, 27, 42, 0.55)) 72%, transparent);
}

.br-create-panel__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
  flex: 1 1 380px;
  min-width: 0;
}

.br-field-label {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
}

.br-name-input {
  width: 280px;
  max-width: 100%;
}

.br-create-hint {
  color: var(--console-text-dim, var(--el-text-color-secondary));
  font-size: 12px;
}

.br-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem 1rem;
}

.br-filter-bar__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}

.br-search-input {
  width: 260px;
  max-width: 100%;
}

.br-filter-meta {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.br-table-frame {
  min-width: 0;
  overflow: hidden;
  border-radius: 8px;
}

.br-mono {
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 12px;
  color: var(--console-text-muted, var(--el-text-color-regular));
}

.br-name {
  font-weight: 500;
  color: var(--console-text, var(--el-text-color-primary));
}

.br-time {
  font-family: Consolas, "SFMono-Regular", monospace;
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
}

.br-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  white-space: nowrap;
}

.br-status-badge::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.br-status-badge--valid {
  color: #4ade80;
  background: rgba(22, 163, 74, 0.16);
  border-color: rgba(74, 222, 128, 0.32);
}

.br-status-badge--invalid {
  color: #f87171;
  background: rgba(220, 38, 38, 0.18);
  border-color: rgba(248, 113, 113, 0.38);
}

.br-scope-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(100, 116, 139, 0.16);
  color: var(--console-text-muted, var(--el-text-color-regular));
  font-size: 12px;
  line-height: 1.45;
  white-space: nowrap;
}

.br-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
}

.br-row-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

:deep(.br-row--invalid td) {
  background-color: rgba(239, 68, 68, 0.08) !important;
}

:deep(.br-row--invalid td:first-child) {
  box-shadow: inset 3px 0 0 #f87171;
}

.br-restore-card {
  display: grid;
  gap: 0.75rem;
  padding: 0.9rem 1rem;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 85%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--console-surface-muted, rgba(13, 27, 42, 0.55)) 68%, transparent);
}

.br-restore-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.br-restore-card__title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--console-text, var(--el-text-color-primary));
}

:global(.br-confirmation .el-message-box__message p) {
  white-space: pre-line;
}
</style>
