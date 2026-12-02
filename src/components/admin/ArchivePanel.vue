<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { APP_CONFIG } from '../../config/app.config'
import type { LocalArchiveRecord } from '../../contracts/domain-models'
import { useAdminStore } from '../../stores/admin'
import { formatDateTime } from '../../features/shared/date-time'
import DataExchangeStateTag from '../data-exchange/DataExchangeStateTag.vue'

const store = useAdminStore()
const router = useRouter()
const query = ref('')
const selectedId = ref('')
const registering = ref(false)
const name = ref('')
const feedback = computed(() => store.maintenance.archive)
const pending = computed(() => ['LOADING', 'VALIDATING', 'EXECUTING'].includes(feedback.value.state))
const rows = computed(() => store.localArchives.filter(row => [row.archiveId, row.name, row.createdBy, row.eventFile.fileName, row.positionFile.fileName]
  .some(value => value.toLowerCase().includes(query.value.trim().toLowerCase()))))
const selected = computed(() => rows.value.find(row => row.archiveId === selectedId.value))

async function register(): Promise<void> {
  if (await store.loadLocalArchives(name.value.trim())) {
    registering.value = false
    name.value = ''
    ElMessage.success('真实快照已登记；相同源文件重复登记保留原记录。')
  }
}
function open(row: LocalArchiveRecord, path: '/reports' | '/replays'): void {
  void router.push({ path, query: { archiveId: row.archiveId } })
}
onMounted(() => { void store.loadLocalArchives() })
onBeforeUnmount(() => store.resetMaintenance())
</script>

<template>
  <section class="console-panel console-section archive-panel" aria-label="仿真数据归档" data-testid="archive-panel">
    <header class="archive-header">
      <div class="archive-header__left">
        <h3>仿真数据管理</h3>
        <DataExchangeStateTag :state="feedback.state" />
        <span class="console-chip archive-chip"><b>{{ store.localArchives.length }}</b> 归档总数</span>
      </div>
      <div class="archive-header__actions">
        <el-button :disabled="pending" @click="store.loadLocalArchives()">刷新归档</el-button>
        <el-button type="primary" :disabled="pending" data-testid="archive-create" @click="registering = true">登记当前快照</el-button>
      </div>
    </header>
    <div class="archive-filter-bar">
      <el-input v-model="query" clearable class="archive-search-input" placeholder="检索名称、编号、登记人或来源文件" aria-label="归档检索" />
      <span class="archive-filter-meta">
        {{ query.trim() ? `匹配 ${rows.length} / ${store.localArchives.length} 条归档` : '点击操作可直接进入历史回放或评估报表' }}
      </span>
    </div>
    <el-alert v-if="feedback.state === 'ERROR' && !registering" :title="feedback.message" type="error" show-icon :closable="false" data-testid="archive-feedback" />
    <div class="console-table-frame archive-table-frame">
      <el-table v-loading="pending" :data="rows" row-key="archiveId" stripe empty-text="暂无数据" data-testid="archive-table">
        <el-table-column prop="name" label="名称" min-width="160" show-overflow-tooltip>
          <template #default="{ row }"><span class="archive-primary">{{ row.name }}</span></template>
        </el-table-column>
        <el-table-column label="登记时间" min-width="176">
          <template #default="{ row }"><span class="archive-mono">{{ formatDateTime(row.createdAt) }}</span></template>
        </el-table-column>
        <el-table-column prop="createdBy" label="登记人" min-width="96" />
        <el-table-column prop="nodeCount" label="节点数" width="84" align="center">
          <template #default="{ row }"><span class="archive-mono">{{ row.nodeCount }}</span></template>
        </el-table-column>
        <el-table-column prop="positionCount" label="位置记录" width="104" align="center">
          <template #default="{ row }"><span class="archive-mono">{{ row.positionCount }}</span></template>
        </el-table-column>
        <el-table-column label="数据归属" min-width="156">
          <template #default><span class="archive-scope-pill">未绑定场景或运行</span></template>
        </el-table-column>
        <el-table-column label="操作" width="230" fixed="right" align="center"><template #default="{ row }">
          <div class="archive-row-actions">
            <el-button link type="primary" @click="selectedId = row.archiveId">详情</el-button>
            <el-button link type="primary" @click="open(row, '/replays')">历史回放</el-button>
            <el-button v-if="APP_CONFIG.showReports" link type="primary" @click="open(row, '/reports')">评估报表</el-button>
          </div>
        </template></el-table-column>
      </el-table>
    </div>
    <el-dialog v-model="registering" title="登记当前真实快照" width="min(520px, 94vw)" :close-on-click-modal="false" :close-on-press-escape="!pending" :show-close="!pending">
      <p class="archive-dialog-note">保存当前事件和位置的解析快照及统计报告，不自动绑定场景或运行，不删除或修改原文件。</p>
      <el-form label-position="top" @submit.prevent="register">
        <el-form-item label="归档名称" required><el-input v-model="name" :maxlength="80" :disabled="pending" data-testid="archive-name" /></el-form-item>
      </el-form>
      <el-alert v-if="feedback.state === 'ERROR'" :title="feedback.message" type="error" :closable="false" />
      <template #footer><el-button :disabled="pending" @click="registering = false">取消</el-button><el-button type="primary" :disabled="!name.trim() || pending" :loading="pending" data-testid="archive-save" @click="register">确认登记</el-button></template>
    </el-dialog>
    <el-dialog :model-value="selected !== undefined" title="归档来源详情" width="min(720px, 94vw)" @close="selectedId = ''">
      <el-descriptions v-if="selected" :column="2" size="small" border data-testid="archive-detail">
        <el-descriptions-item label="归档编号"><code class="archive-mono">{{ selected.archiveId }}</code></el-descriptions-item>
        <el-descriptions-item label="名称">{{ selected.name }}</el-descriptions-item>
        <el-descriptions-item label="事件来源"><code class="archive-mono">{{ selected.eventFile.fileName }}</code></el-descriptions-item>
        <el-descriptions-item label="位置来源"><code class="archive-mono">{{ selected.positionFile.fileName }}</code></el-descriptions-item>
        <el-descriptions-item label="事件 SHA-256" :span="2"><code class="archive-mono archive-hash">{{ selected.eventFile.sha256 }}</code></el-descriptions-item>
        <el-descriptions-item label="位置 SHA-256" :span="2"><code class="archive-mono archive-hash">{{ selected.positionFile.sha256 }}</code></el-descriptions-item>
        <el-descriptions-item label="报告"><code class="archive-mono">{{ selected.reportId }}</code></el-descriptions-item>
        <el-descriptions-item label="数据归属">未绑定场景或运行</el-descriptions-item>
      </el-descriptions>
      <template #footer><el-button @click="selectedId = ''">关闭</el-button></template>
    </el-dialog>
  </section>
</template>

<style scoped>
.archive-panel {
  display: grid;
  align-content: start;
  gap: var(--space-3, 0.75rem);
  min-width: 0;
  padding: var(--space-4, 1rem);
  box-shadow: none;
}
.archive-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 0.75rem);
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}
.archive-header__left,
.archive-header__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}
.archive-header__left h3 { margin: 0; font-size: 1rem; font-weight: 600; color: var(--console-text, var(--el-text-color-primary)); }
.archive-header__actions :deep(.el-button + .el-button) { margin-left: 0; }
.archive-chip {
  min-height: 1.7rem;
  padding: 0 0.5rem;
  font-size: 12px;
  color: var(--console-text-muted, var(--el-text-color-secondary));
}
.archive-chip b { color: var(--console-cyan, #44d2ff); font-family: Consolas, "SFMono-Regular", monospace; }
.archive-filter-bar {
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
.archive-search-input { width: 320px; max-width: 100%; }
.archive-filter-meta { color: var(--console-text-muted, var(--el-text-color-secondary)); font-size: 12.5px; }
.archive-table-frame { min-width: 0; overflow: hidden; border-radius: 8px; }
.archive-primary { font-weight: 500; color: var(--console-text, var(--el-text-color-primary)); }
.archive-mono { font-family: Consolas, "SFMono-Regular", monospace; font-variant-numeric: tabular-nums; font-size: 12.5px; }
.archive-hash { word-break: break-all; }
.archive-scope-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(100, 116, 139, 0.16);
  color: var(--console-text-muted, var(--el-text-color-regular));
  font-size: 12px;
}
.archive-row-actions { display: inline-flex; align-items: center; justify-content: center; gap: 0.65rem; }
.archive-row-actions :deep(.el-button + .el-button) { margin-left: 0; }
.archive-dialog-note { margin: 0 0 0.85rem; color: var(--console-text-muted, var(--el-text-color-secondary)); font-size: 13px; line-height: 1.5; }
</style>
