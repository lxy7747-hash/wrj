<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useDataExchangeStore } from '../../stores/data-exchange'
import { formatDateTime } from '../../features/shared/date-time'
import DataExchangeStateTag from '../data-exchange/DataExchangeStateTag.vue'

const store = useDataExchangeStore()
const status = ref('')
const pending = computed(() => store.monitorState === 'LOADING')
let timer: ReturnType<typeof setInterval> | undefined
type HealthState = 'HEALTHY' | 'ERROR' | 'UNKNOWN'
interface HealthRow { name: string; state: HealthState; label: string; checkedAt: string | null; detail: string }
const rows = computed<HealthRow[]>(() => {
  const snapshot = store.monitor
  const checkedAt = snapshot?.checkedAt ?? null
  const labels = { HEALTHY: '检查通过', ERROR: '异常', UNKNOWN: '暂无数据' }
  const row = (name: string, state: HealthState, detail: string): HealthRow => ({ name, state, label: labels[state], checkedAt, detail })
  const result = [
    row('本机监测服务', snapshot?.service ?? 'UNKNOWN', '仅表示本次监测接口可响应，不代表仿真引擎正在运行。'),
    row('主数据库', snapshot?.database ?? 'UNKNOWN', '仅检查场景、模板、账号、审计所在主库的可读性、必需表及 quick_check。'),
    row('文件读取记录库', snapshot?.recordStorage ?? 'UNKNOWN', '检查记录库查询及最近写入结果；记录失败不改变原文件读取结果。'),
  ]
  const operations = { INITIAL_NODES: '最近初始节点读取', POSITIONS: '最近位置读取', LOCAL_REPLAY: '最近文件回放读取' } as const
  for (const [operation, name] of Object.entries(operations)) {
    // 接口按序号倒序返回最近 50 条；旧成功不能覆盖同类更新的失败记录。
    const record = snapshot?.records.find(item => item.operation === operation)
    result.push({ name, state: record ? record.status === 'SUCCESS' ? 'HEALTHY' : 'ERROR' : 'UNKNOWN',
      label: record ? record.status === 'SUCCESS' ? '读取成功' : '读取失败' : '暂无数据',
      checkedAt: record?.completedAt ?? null,
      detail: record ? `${record.fileName}；${record.status === 'SUCCESS' ? `${record.recordCount} 条有效记录，${record.issueCount} 条异常记录` : 'LOCAL_READ_FAILED：读取失败，请检查来源文件'}；耗时 ${record.durationMs} ms`
        : '最近 50 条记录中没有该类读取证据，不主动读取文件或推进位置游标。',
    })
  }
  for (const name of ['装备／角色权限／归档数据库', '仿真引擎', '通信通道']) {
    result.push({ name, state: 'UNKNOWN', label: '暂无数据', checkedAt: null, detail: '当前监测接口未提供该项证据，不能由主库或接口状态推断。' })
  }
  return result
})
const filteredRows = computed(() => rows.value.filter(row => !status.value || row.state === status.value))
const healthyCount = computed(() => rows.value.filter(row => row.state === 'HEALTHY').length)
const errorCount = computed(() => rows.value.filter(row => row.state === 'ERROR').length)
const unknownCount = computed(() => rows.value.filter(row => row.state === 'UNKNOWN').length)
const panelState = computed(() => pending.value ? 'LOADING' : store.monitorState === 'ERROR' || rows.value.some(row => row.state === 'ERROR')
  ? 'ERROR' : store.monitor === null ? 'EMPTY' : 'SUCCESS')

onMounted(() => {
  store.clearMonitor()
  void store.loadMonitor()
  timer = setInterval(() => { void store.loadMonitor() }, 5000)
})
onBeforeUnmount(() => { clearInterval(timer); store.clearMonitor() })
</script>

<template>
  <section class="console-panel console-section health-panel" aria-label="系统运行状态" data-testid="health-panel">
    <header class="health-header">
      <div class="health-header__left">
        <h3>系统运行状态</h3>
        <DataExchangeStateTag :state="panelState" />
      </div>
      <div class="health-header__right">
        <div class="summary-strip" aria-label="状态摘要">
          <span class="console-chip summary-chip--ok"><b>{{ healthyCount }}</b> 正常</span>
          <span v-if="errorCount > 0" class="console-chip summary-chip--err"><b>{{ errorCount }}</b> 异常</span>
          <span class="console-chip"><b>{{ unknownCount }}</b> 暂无数据</span>
        </div>
        <el-button :disabled="pending" @click="store.loadMonitor()">刷新状态</el-button>
      </div>
    </header>
    <div class="health-toolbar">
      <el-form inline class="health-filters">
        <el-form-item label="状态">
          <el-select v-model="status" style="width: 190px" aria-label="运行状态筛选">
            <el-option label="全部状态" value="" />
            <el-option label="检查通过／读取成功" value="HEALTHY" />
            <el-option label="异常／读取失败" value="ERROR" />
            <el-option label="暂无数据" value="UNKNOWN" />
          </el-select>
        </el-form-item>
      </el-form>
      <p class="health-note" data-testid="health-observed-at">每 5 秒刷新；观测时间：<span class="health-mono">{{ store.monitor ? formatDateTime(store.monitor.checkedAt) : '暂无数据' }}</span>。文件项显示最近读取记录，不代表此刻文件仍可读或链路质量正常。</p>
    </div>
    <el-alert v-if="store.monitorMessage" :title="store.monitorMessage" type="error" show-icon :closable="false" data-testid="health-feedback" />
    <div class="console-table-frame health-table-frame">
      <el-table
        v-loading="pending"
        :data="filteredRows"
        stripe
        :row-class-name="({ row }: { row: HealthRow }) => row.state === 'ERROR' ? 'health-row--error' : ''"
        empty-text="暂无匹配组件"
        data-testid="health-table"
      >
        <el-table-column prop="name" label="组件／读取操作" min-width="190">
          <template #default="{ row }"><span class="health-primary">{{ row.name }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="116" align="center">
          <template #default="{ row }"><el-tag :type="row.state === 'HEALTHY' ? 'success' : row.state === 'ERROR' ? 'danger' : 'info'">{{ row.label }}</el-tag></template>
        </el-table-column>
        <el-table-column label="观测／读取完成时间" width="184">
          <template #default="{ row }"><span :class="row.checkedAt ? 'health-mono' : 'health-muted'">{{ row.checkedAt ? formatDateTime(row.checkedAt) : '暂无数据' }}</span></template>
        </el-table-column>
        <el-table-column prop="detail" label="依据与范围" min-width="330" />
      </el-table>
    </div>
  </section>
</template>

<style scoped>
.health-panel {
  display: grid;
  align-content: start;
  gap: var(--space-3, 0.75rem);
  min-width: 0;
  padding: var(--space-4, 1rem);
  box-shadow: none;
}
.health-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 0.75rem);
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}
.health-header__left,
.health-header__right {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}
.health-header__left h3 { margin: 0; font-size: 1rem; font-weight: 600; color: var(--console-text, var(--el-text-color-primary)); }
.summary-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; }
.summary-strip .console-chip {
  min-height: 1.7rem;
  padding: 0 0.5rem;
  font-size: 12px;
  color: var(--console-text-muted, var(--el-text-color-secondary));
}
.summary-strip b { color: var(--console-cyan, #44d2ff); font-family: Consolas, "SFMono-Regular", monospace; }
.summary-chip--ok { border-color: color-mix(in srgb, var(--console-teal, #2dd4bf) 50%, var(--console-border, #1e3448)); }
.summary-chip--ok b { color: var(--console-teal, #2dd4bf); }
.summary-chip--err { border-color: color-mix(in srgb, #f87171 55%, var(--console-border, #1e3448)); }
.summary-chip--err b { color: #f87171; }
.health-toolbar {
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
.health-filters :deep(.el-form-item) { margin: 0; }
.health-filters :deep(.el-form-item__label) { color: var(--console-text-muted, var(--el-text-color-secondary)); font-size: 12.5px; }
.health-note {
  margin: 0;
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12px;
  line-height: 1.5;
  flex: 1 1 320px;
}
.health-table-frame { min-width: 0; overflow: hidden; border-radius: 8px; }
.health-primary { font-weight: 500; color: var(--console-text, var(--el-text-color-primary)); }
.health-mono { font-family: Consolas, "SFMono-Regular", monospace; font-variant-numeric: tabular-nums; font-size: 12.5px; }
.health-muted { color: var(--console-text-muted, var(--el-text-color-secondary)); font-size: 12.5px; }
:deep(.health-row--error td) { background-color: rgba(239, 68, 68, 0.08) !important; }
:deep(.health-row--error td:first-child) { box-shadow: inset 3px 0 0 #f87171; }
</style>
