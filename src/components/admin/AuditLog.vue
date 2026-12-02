<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { storeToRefs } from 'pinia'
import type { AuditRecord, Role } from '../../contracts/domain-models'
import { type AuditFilters, useAdminStore } from '../../stores/admin'
import { formatDateTime } from '../../features/shared/date-time'
import { auditActionOptions, formatAction, formatModule, formatObject, roleLabels, resultLabels } from '../../features/admin/audit-labels'

const adminStore = useAdminStore()
const {
  auditRecords,
  auditState,
  auditResultCode,
  auditResultMessage,
  auditConfirmation,
  auditExportStatus,
  auditPage,
  auditPageSize,
  auditSortOrder,
  auditTotal,
} = storeToRefs(adminStore)

const timeRange = ref<[Date, Date] | null>(null)
const actor = ref('')
const role = ref<Role | ''>('')
const module = ref('')
const result = ref<AuditRecord['result'] | ''>('')
const action = ref('')
const actionOptions = computed(() => {
  const options = new Map(auditActionOptions.map(option => [option.value, option]))
  for (const record of auditRecords.value) {
    if (!options.has(record.action)) options.set(record.action, { value: record.action, label: formatAction(record) })
  }
  return [...options.values()]
})

const pending = computed(() => ['LOADING', 'VALIDATING', 'EXECUTING'].includes(auditState.value))
const selectedAuditIds = ref<string[]>([])
const deleteConfirming = ref(false)
const operationPending = computed(() => pending.value || deleteConfirming.value)
const auditTableRef = ref<{ clearSelection?: () => void } | null>(null)
const riskRecordCount = computed(() => auditRecords.value.filter(record => record.result !== 'SUCCESS').length)
const activeFilterCount = computed(() => {
  let count = 0
  if (timeRange.value !== null) count += 1
  if (actor.value.trim() !== '') count += 1
  if (role.value !== '') count += 1
  if (module.value.trim() !== '') count += 1
  if (result.value !== '') count += 1
  if (action.value.trim() !== '') count += 1
  return count
})
const hasActiveFilters = computed(() => activeFilterCount.value > 0)

function selectedFilters(): AuditFilters {
  return {
    ...(timeRange.value === null ? {} : {
      from: timeRange.value[0].toISOString(),
      to: timeRange.value[1].toISOString(),
    }),
    ...(actor.value.trim() === '' ? {} : { actor: actor.value.trim() }),
    ...(role.value === '' ? {} : { role: role.value }),
    ...(module.value.trim() === '' ? {} : { module: module.value.trim() }),
    ...(result.value === '' ? {} : { result: result.value }),
    ...(action.value.trim() === '' ? {} : { action: action.value.trim() }),
  }
}

function queryAudit(): void {
  selectedAuditIds.value = []
  void adminStore.loadAudit(selectedFilters(), {
    page: 1,
    pageSize: auditPageSize.value,
    sortOrder: auditSortOrder.value,
  })
}

function resetFilters(): void {
  timeRange.value = null
  actor.value = ''
  role.value = ''
  module.value = ''
  result.value = ''
  action.value = ''
  queryAudit()
}

function clearSelection(): void {
  auditTableRef.value?.clearSelection?.()
  selectedAuditIds.value = []
}

function exportAudit(): void {
  void adminStore.exportAudit(selectedFilters())
}

let active = true
onBeforeUnmount(() => {
  active = false
  selectedAuditIds.value = []
  if (auditConfirmation.value !== null) adminStore.cancelAuditExport()
})

function loadAuditPage(page: number, pageSize = auditPageSize.value, sortOrder = auditSortOrder.value): void {
  selectedAuditIds.value = []
  void adminStore.loadAudit(adminStore.auditFilters, { page, pageSize, sortOrder })
}

function changeAuditPage(page: number): void {
  loadAuditPage(page)
}

function changeAuditPageSize(pageSize: number): void {
  loadAuditPage(1, pageSize)
}

function sortAudit({ prop, order }: { prop?: string, order?: 'ascending' | 'descending' | null }): void {
  if (prop !== 'occurredAt') return
  loadAuditPage(1, auditPageSize.value, order === 'ascending' ? 'asc' : 'desc')
}

function updateAuditSelection(rows: AuditRecord[]): void {
  selectedAuditIds.value = rows.map(row => row.auditId)
}

async function deleteAudits(auditIds: string[]): Promise<void> {
  if (auditIds.length === 0 || operationPending.value) return
  const ids = [...auditIds]
  const requestEpoch = adminStore.requestEpoch
  deleteConfirming.value = true
  try {
    await ElMessageBox.confirm(
      `确认删除选中的 ${ids.length} 条审计日志？删除后不可恢复。`,
      '删除审计日志',
      { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
    )
    if (!active || requestEpoch !== adminStore.requestEpoch) return
    if (await adminStore.deleteAudit(ids) && active && requestEpoch === adminStore.requestEpoch) {
      selectedAuditIds.value = []
      ElMessage.success(`已删除 ${ids.length} 条审计日志。`)
    }
  } catch {
    // 用户取消确认时不发请求，也不显示误导性的操作结果。
  } finally {
    deleteConfirming.value = false
  }
}

async function confirmExport(): Promise<void> {
  if (!await adminStore.confirmAuditExport() || !active || auditExportStatus.value === null) return
  const result = auditExportStatus.value
  let url: string | undefined
  const link = document.createElement('a')
  try {
    url = URL.createObjectURL(new Blob(['\uFEFF', result.content], { type: 'text/plain;charset=utf-8' }))
    link.href = url
    link.download = result.fileName
    document.body.append(link)
    link.click()
    ElMessage.success(`已发起下载，共 ${result.recordCount} 条审计记录。`)
  } catch {
    ElMessage.error('下载未能启动，请重新发起导出。')
  } finally {
    link.remove()
    if (url !== undefined) URL.revokeObjectURL(url)
  }
}

function cancelExport(): void {
  adminStore.cancelAuditExport()
}

onMounted(queryAudit)
</script>

<template>
  <section class="audit-log-card console-panel console-section" data-testid="audit-log-panel" aria-labelledby="audit-logs-title">
    <header class="audit-header">
      <div class="audit-header__heading">
        <p class="section-kicker">审计追踪</p>
        <h3 id="audit-logs-title" class="audit-title">操作审计日志</h3>
      </div>
      <div class="audit-header__right">
        <div class="summary-strip" aria-label="审计摘要">
          <span class="console-chip"><b>{{ auditTotal }}</b> 日志总数</span>
          <span class="console-chip" :class="{ 'summary-chip--risk': riskRecordCount > 0 }"><b>{{ riskRecordCount }}</b> 本页异常</span>
          <span v-if="activeFilterCount > 0" class="console-chip summary-chip--filter"><b>{{ activeFilterCount }}</b> 项筛选</span>
        </div>
        <div class="audit-header__actions">
          <el-button :loading="pending" :disabled="deleteConfirming" @click="exportAudit">导出日志</el-button>
        </div>
      </div>
    </header>

    <div class="audit-filter-panel">
      <div class="filter-bar" aria-label="审计筛选条件">
        <div class="filter-field filter-field--time">
          <span class="filter-field__label">时间范围</span>
          <el-date-picker
            v-model="timeRange"
            class="filter-time-range"
            type="datetimerange"
            range-separator="~"
            start-placeholder="开始时间"
            end-placeholder="结束时间"
          />
        </div>
        <div class="filter-field">
          <span class="filter-field__label">用户</span>
          <el-input v-model="actor" aria-label="用户" placeholder="用户" clearable @keyup.enter="queryAudit" />
        </div>
        <div class="filter-field">
          <span class="filter-field__label">角色</span>
          <el-select v-model="role" aria-label="角色" placeholder="全部角色">
            <el-option label="全部角色" value="" />
            <el-option label="管理员（ADMIN）" value="ADMIN" />
            <el-option label="操作员（OPERATOR）" value="OPERATOR" />
          </el-select>
        </div>
        <div class="filter-field">
          <span class="filter-field__label">模块</span>
          <el-input v-model="module" aria-label="模块" placeholder="模块" clearable @keyup.enter="queryAudit" />
        </div>
        <div class="filter-field">
          <span class="filter-field__label">结果</span>
          <el-select v-model="result" aria-label="结果" placeholder="全部结果">
            <el-option label="全部结果" value="" />
            <el-option label="成功" value="SUCCESS" />
            <el-option label="已拒绝" value="DENIED" />
            <el-option label="错误" value="ERROR" />
          </el-select>
        </div>
        <div class="filter-field">
          <span class="filter-field__label">操作类型</span>
          <el-select
            :model-value="action"
            aria-label="操作类型"
            placeholder="全部操作类型"
            filterable
            clearable
            allow-create
            default-first-option
            data-testid="audit-action-filter"
            @update:model-value="action = $event ?? ''"
          >
            <el-option label="全部操作类型" value="" />
            <el-option v-for="option in actionOptions" :key="option.value" :label="option.label" :value="option.value" />
          </el-select>
        </div>
        <div class="filter-actions">
          <el-button :disabled="operationPending || !hasActiveFilters" @click="resetFilters">重置</el-button>
          <el-button type="primary" :loading="pending" :disabled="deleteConfirming" @click="queryAudit">查询</el-button>
        </div>
      </div>
    </div>

    <div class="audit-toolbar">
      <div class="audit-toolbar__meta">
        <template v-if="selectedAuditIds.length > 0">
          <span class="audit-selection-hint">已选中 <b>{{ selectedAuditIds.length }}</b> 条审计记录</span>
          <el-button link type="primary" size="small" :disabled="operationPending" @click="clearSelection">清空选择</el-button>
        </template>
        <span v-else class="audit-sort-hint">
          当前按时间{{ auditSortOrder === 'asc' ? '升序' : '降序' }}展示，点击“时间”列头可切换排序
        </span>
      </div>
      <div class="audit-actions">
        <el-button
          type="danger"
          :plain="selectedAuditIds.length === 0"
          data-testid="audit-delete-selected"
          :disabled="selectedAuditIds.length === 0 || operationPending"
          :loading="deleteConfirming"
          @click="deleteAudits(selectedAuditIds)"
        >
          删除选中（{{ selectedAuditIds.length }}）
        </el-button>
      </div>
    </div>

    <div v-if="auditState === 'LOADING' || auditState === 'VALIDATING'" class="audit-status-box" data-testid="audit-state">
      <span class="audit-status-dot" aria-hidden="true" />
      <span>正在加载审计日志…</span>
    </div>
    <div v-else-if="auditState === 'EXECUTING'" class="audit-status-box" data-testid="audit-state">
      <span class="audit-status-dot" aria-hidden="true" />
      <span>正在执行审计操作…</span>
    </div>
    <el-alert
      v-else-if="auditState === 'ERROR'"
      data-testid="audit-error"
      type="error"
      show-icon
      :closable="false"
      :title="`${auditResultCode}：${auditResultMessage}`"
    />
    <div v-else-if="auditState === 'EMPTY'" class="audit-empty-box">
      <el-empty data-testid="audit-empty" :description="auditResultMessage" />
    </div>
    <div v-else class="console-table-frame audit-table-frame">
      <el-table
        ref="auditTableRef"
        class="audit-table"
        data-testid="audit-table"
        :data="auditRecords"
        stripe
        :row-class-name="({ row }: { row: AuditRecord }) => row.result === 'SUCCESS' ? '' : 'risk-row'"
        style="width: 100%"
        :default-sort="{ prop: 'occurredAt', order: auditSortOrder === 'asc' ? 'ascending' : 'descending' }"
        @selection-change="updateAuditSelection"
        @sort-change="sortAudit"
      >
        <el-table-column type="selection" width="48" align="center" />
        <el-table-column
          prop="occurredAt"
          label="时间"
          min-width="176"
          sortable="custom"
          :sort-orders="['descending', 'ascending']"
        >
          <template #default="{ row }: { row: AuditRecord }">
            <span class="audit-time-cell">{{ formatDateTime(row.occurredAt) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="actor" label="用户" min-width="116" show-overflow-tooltip>
          <template #default="{ row }: { row: AuditRecord }">
            <span class="audit-actor-cell">{{ row.actor }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="role" label="角色" width="108">
          <template #default="{ row }: { row: AuditRecord }">
            <span class="audit-role-badge" :class="`audit-role-badge--${row.role.toLowerCase()}`">{{ roleLabels[row.role] }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="module" label="模块" min-width="116" show-overflow-tooltip :formatter="formatModule" />
        <el-table-column prop="action" label="操作" min-width="150" show-overflow-tooltip :formatter="formatAction" />
        <el-table-column prop="objectId" label="操作对象" min-width="196" show-overflow-tooltip>
          <template #default="{ row }: { row: AuditRecord }">
            <span class="audit-object-cell">{{ formatObject(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="result" label="结果" width="104">
          <template #default="{ row }: { row: AuditRecord }">
            <span class="audit-result-badge" :class="`audit-result-badge--${row.result.toLowerCase()}`">{{ resultLabels[row.result] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="84" align="center" fixed="right">
          <template #default="{ row }: { row: AuditRecord }">
            <el-button
              link
              type="danger"
              :data-testid="`delete-audit-${row.auditId}`"
              :disabled="operationPending"
              @click="deleteAudits([row.auditId])"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <footer v-if="auditState === 'SUCCESS'" class="audit-footer">
      <el-pagination
        data-testid="audit-pagination"
        background
        :current-page="auditPage"
        :page-size="auditPageSize"
        :page-sizes="[20, 50, 100]"
        :total="auditTotal"
        layout="total, sizes, prev, pager, next"
        @update:current-page="changeAuditPage"
        @update:page-size="changeAuditPageSize"
      />
    </footer>

    <div v-if="auditExportStatus !== null" class="audit-export-card">
      <el-descriptions
        data-testid="audit-export-status"
        title="导出文件信息"
        :column="3"
        size="small"
        border
      >
        <el-descriptions-item label="文件" :span="2">
          <span class="audit-mono">{{ auditExportStatus.fileName }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="记录数量">{{ auditExportStatus.recordCount }}</el-descriptions-item>
        <el-descriptions-item label="数据分级">内部使用</el-descriptions-item>
        <el-descriptions-item label="水印">{{ auditExportStatus.watermark }}</el-descriptions-item>
        <el-descriptions-item label="验证时间">
          <span class="audit-mono">{{ formatDateTime(auditExportStatus.verifiedAt) }}</span>
        </el-descriptions-item>
      </el-descriptions>
    </div>

    <el-dialog
      :model-value="auditConfirmation !== null"
      title="确认导出审计日志"
      width="min(460px, calc(100vw - 32px))"
      @update:model-value="(visible: boolean) => { if (!visible) cancelExport() }"
    >
      <div class="audit-export-confirm">
        <p class="audit-export-confirm__lead">将按发起导出时的筛选条件下载日志。文件尚未加密，请妥善保管。</p>
        <p class="audit-export-confirm__hint">导出文件将附带操作者与数据分级水印信息。</p>
      </div>
      <template #footer>
        <el-button @click="cancelExport">取消</el-button>
        <el-button
          type="primary"
          data-testid="confirm-audit-export"
          :loading="pending"
          @click="confirmExport"
        >
          确认导出
        </el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.audit-log-card {
  display: grid;
  min-width: 0;
  gap: var(--space-3, 0.75rem);
  padding: var(--space-4, 1rem);
  border: 1px solid var(--console-border, var(--el-border-color));
  border-radius: 10px;
  align-content: start;
  box-shadow: none;
}

.audit-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 0.75rem);
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}

.audit-header__heading {
  min-width: 0;
}

.section-kicker {
  margin: 0;
  color: var(--console-cyan, #44d2ff);
  font-size: var(--console-font-size-min, 12px);
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.audit-title {
  margin: 0.15rem 0 0;
  color: var(--console-text, var(--el-text-color-primary));
  font-size: 1rem;
  font-weight: 600;
}

.audit-header__right {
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

.summary-strip .summary-chip--risk {
  border-color: color-mix(in srgb, #f87171 55%, var(--console-border, #1e3448));
}

.summary-chip--risk b {
  color: #f87171;
}

.summary-strip .summary-chip--filter {
  border-color: color-mix(in srgb, var(--console-teal, #2dd4bf) 55%, var(--console-border, #1e3448));
}

.summary-chip--filter b {
  color: var(--console-teal, #2dd4bf);
}

.audit-header__actions {
  display: flex;
  align-items: center;
  gap: var(--space-2, 0.5rem);
}

.audit-filter-panel {
  min-width: 0;
  padding: 0.85rem 1rem;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 80%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--console-surface-muted, rgba(13, 27, 42, 0.55)) 72%, transparent);
}

.filter-bar {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.75rem 0.9rem;
  align-items: end;
}

.filter-field {
  display: grid;
  min-width: 0;
  gap: 0.32rem;
}

.filter-field--time {
  grid-column: span 2;
}

.filter-field__label {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
}

.filter-field :deep(.el-input),
.filter-field :deep(.el-select),
.filter-field :deep(.el-date-editor) {
  width: 100%;
  min-width: 0;
}

.filter-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
}

.audit-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem 1rem;
  min-height: 32px;
}

.audit-toolbar__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  font-size: 12.5px;
  color: var(--console-text-muted, var(--el-text-color-secondary));
}

.audit-selection-hint {
  color: var(--console-text, var(--el-text-color-primary));
}

.audit-selection-hint b {
  color: var(--console-cyan, #44d2ff);
  font-family: Consolas, "SFMono-Regular", monospace;
}

.audit-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.audit-status-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.55rem;
  min-height: 120px;
  border: 1px dashed color-mix(in srgb, var(--console-border, var(--el-border-color)) 85%, transparent);
  border-radius: 8px;
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 13px;
}

.audit-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--console-cyan, #44d2ff);
  box-shadow: 0 0 8px var(--console-cyan, #44d2ff);
}

.audit-empty-box {
  padding: 1rem 0;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 75%, transparent);
  border-radius: 8px;
}

.audit-table-frame {
  min-width: 0;
  overflow: hidden;
  border-radius: 8px;
}

.audit-time-cell,
.audit-mono {
  font-family: Consolas, "SFMono-Regular", monospace;
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
}

.audit-actor-cell {
  font-weight: 500;
  color: var(--console-text, var(--el-text-color-primary));
}

.audit-object-cell {
  color: var(--console-text-muted, var(--el-text-color-regular));
  font-size: 12.5px;
}

.audit-role-badge,
.audit-result-badge {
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

.audit-role-badge--admin {
  color: #7dd3fc;
  background: rgba(14, 116, 144, 0.22);
  border-color: rgba(56, 189, 248, 0.35);
}

.audit-role-badge--operator {
  color: #cbd5e1;
  background: rgba(100, 116, 139, 0.2);
  border-color: rgba(148, 163, 184, 0.3);
}

.audit-result-badge::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
}

.audit-result-badge--success {
  color: #4ade80;
  background: rgba(22, 163, 74, 0.16);
  border-color: rgba(74, 222, 128, 0.32);
}

.audit-result-badge--denied {
  color: #fbbf24;
  background: rgba(217, 119, 6, 0.18);
  border-color: rgba(251, 191, 36, 0.36);
}

.audit-result-badge--error {
  color: #f87171;
  background: rgba(220, 38, 38, 0.18);
  border-color: rgba(248, 113, 113, 0.38);
}

:deep(.risk-row td) {
  background-color: rgba(239, 68, 68, 0.08) !important;
}

:deep(.risk-row td:first-child) {
  box-shadow: inset 3px 0 0 #f87171;
}

.audit-footer {
  display: flex;
  justify-content: flex-end;
  padding-top: 0.35rem;
}

.audit-export-card {
  padding-top: 0.35rem;
}

.audit-export-confirm {
  display: grid;
  gap: 0.5rem;
}

.audit-export-confirm__lead {
  margin: 0;
  color: var(--console-text, var(--el-text-color-primary));
  line-height: 1.6;
}

.audit-export-confirm__hint {
  margin: 0;
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
}

@media (max-width: 1120px) {
  .filter-bar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .filter-field--time {
    grid-column: span 2;
  }

  .filter-actions {
    grid-column: span 2;
  }
}

@media (max-width: 680px) {
  .filter-bar {
    grid-template-columns: minmax(0, 1fr);
  }

  .filter-field--time,
  .filter-actions {
    grid-column: span 1;
  }

  .audit-footer {
    justify-content: center;
  }
}
</style>
