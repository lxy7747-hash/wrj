<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CapabilityState, ConfirmationContext, ScenarioTemplate } from '../../contracts/domain-models'

const props = withDefaults(defineProps<{
  canMaintain: boolean
  allowApply?: boolean
  pending: boolean
  draftLocked: boolean
  templates: ScenarioTemplate[]
  state: CapabilityState
  resultMessage: string
  selectedTemplate: ScenarioTemplate | null
  lastConfirmation: ConfirmationContext | null
}>(), {
  allowApply: true,
})

const emit = defineEmits<{
  create: []
  import: []
  refresh: []
  load: [templateId: string]
  copy: [template: ScenarioTemplate]
  duplicate: [template: ScenarioTemplate]
  update: [template: ScenarioTemplate]
  export: [template: ScenarioTemplate]
  delete: [templateId: string]
}>()

const keyword = ref('')
const query = computed(() => keyword.value.trim().toLowerCase())
const visibleTemplates = computed(() => {
  if (!props.canMaintain || !query.value) return props.templates
  return props.templates.filter(template =>
    template.name.toLowerCase().includes(query.value) || template.templateId.toLowerCase().includes(query.value))
})
const referencedCount = computed(() => props.templates.filter(template => template.referenceCount > 0).length)
const removableCount = computed(() => props.templates.length - referencedCount.value)

const confirmationStateLabels: Record<ConfirmationContext['state'], string> = {
  CLOSED: '已完成',
  AWAITING_CONFIRMATION: '等待确认',
  CONFIRMED: '已确认',
  CANCELLED: '已取消',
  EXPIRED: '已过期',
  ERROR: '失败',
}
</script>

<template>
  <section class="console-panel console-section scenario-section" :aria-labelledby="canMaintain ? 'template-library-title' : 'scenario-template-title'" data-testid="template-library">
    <header class="section-heading">
      <div v-if="canMaintain" class="section-heading__title">
        <p class="section-kicker">模板目录</p>
        <h3 id="template-library-title">模板列表</h3>
      </div>
      <div v-else id="scenario-template-title" class="platform-counts" aria-label="模板库权限和数量">
        <el-tag type="info">场景配置使用</el-tag>
        <el-tag>模板 {{ templates.length }}</el-tag>
      </div>
      <div v-if="canMaintain" class="section-heading__right">
        <div class="summary-strip" aria-label="模板摘要">
          <span class="console-chip"><b>{{ templates.length }}</b> 模板总数</span>
          <span class="console-chip summary-chip--ref"><b>{{ referencedCount }}</b> 已被引用</span>
          <span class="console-chip summary-chip--free"><b>{{ removableCount }}</b> 可删除</span>
        </div>
        <div class="platform-actions">
          <el-button :disabled="pending" data-testid="refresh-templates" @click="emit('refresh')">刷新</el-button>
          <el-button :disabled="pending" data-testid="import-template" @click="emit('import')">导入 JSON</el-button>
          <el-button type="primary" :disabled="pending" data-testid="create-template" @click="emit('create')">新建模板</el-button>
        </div>
      </div>
    </header>

    <div v-if="canMaintain" class="template-filter-bar">
      <div class="template-search-row">
        <el-input v-model="keyword" clearable placeholder="搜索模板名称或编号" aria-label="搜索模板名称或编号" data-testid="template-search" />
        <span role="status" class="template-count">{{ query ? `${visibleTemplates.length} / ${templates.length} 个模板` : `共 ${templates.length} 个模板` }}</span>
      </div>
      <span class="template-protection-hint">已有历史引用的模板受保护，不可直接删除</span>
    </div>

    <el-alert
      v-if="state === 'ERROR' && resultMessage"
      class="platform-feedback"
      type="error"
      :closable="false"
      :title="resultMessage"
      show-icon
      data-testid="template-feedback"
    />
    <div v-if="state === 'LOADING' && (!canMaintain || !templates.length)" class="template-status-box console-placeholder" aria-live="polite">
      <span class="template-status-dot" aria-hidden="true" />
      <span>正在加载场景模板…</span>
    </div>
    <div v-else-if="templates.length === 0 && state !== 'ERROR'" class="template-empty-box">
      <el-empty description="模板库暂无数据" />
    </div>
    <div v-else class="console-table-frame template-table-frame">
      <el-table :data="visibleTemplates" :aria-busy="pending" row-key="templateId" empty-text="没有匹配的模板" stripe data-testid="template-table">
        <el-table-column v-if="!canMaintain" prop="templateId" label="模板 ID" min-width="130">
          <template #default="{ row }"><code class="template-mono">{{ row.templateId }}</code></template>
        </el-table-column>
        <el-table-column prop="name" label="模板名称" min-width="240" show-overflow-tooltip>
          <template #default="{ row }">
            <div class="template-name-cell">
              <span class="template-name-cell__primary">{{ row.name }}</span>
              <code v-if="canMaintain" class="template-name-cell__id">{{ row.templateId }}</code>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="version" label="版本" width="96" align="center">
          <template #default="{ row }">
            <span class="template-version-pill">v{{ row.version }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!canMaintain" label="类型" width="96"><template #default>场景模板</template></el-table-column>
        <el-table-column prop="referenceCount" label="历史引用" width="110" align="center">
          <template #default="{ row }">
            <span class="template-ref-pill" :class="{ 'is-referenced': row.referenceCount > 0 }">
              {{ row.referenceCount }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" fixed="right" :width="canMaintain ? 316 : 210">
          <template #default="{ row }">
            <div class="template-row-actions">
              <el-button link type="primary" :disabled="pending" :data-testid="`load-template-${row.templateId}`" @click="emit('load', row.templateId)">查看详情</el-button>
              <el-button v-if="allowApply" link type="primary" :disabled="pending || draftLocked" :data-testid="`copy-template-${row.templateId}`" @click="emit('copy', row)">应用到当前场景</el-button>
              <template v-if="canMaintain">
                <el-button link type="primary" :disabled="pending" :data-testid="`duplicate-template-${row.templateId}`" @click="emit('duplicate', row)">复制</el-button>
                <el-button link type="primary" :disabled="pending" :data-testid="`update-template-${row.templateId}`" @click="emit('update', row)">更新</el-button>
                <el-button link type="primary" :disabled="pending" :data-testid="`export-template-${row.templateId}`" @click="emit('export', row)">导出</el-button>
                <el-tooltip v-if="row.referenceCount > 0" content="已有历史引用，无法删除" placement="top">
                  <span class="template-delete"><el-button link type="danger" disabled :data-testid="`delete-template-${row.templateId}`">删除</el-button></span>
                </el-tooltip>
                <el-popconfirm v-else title="确认删除该场景模板？" confirm-button-text="删除" cancel-button-text="取消" @confirm="emit('delete', row.templateId)">
                  <template #reference><el-button link type="danger" :disabled="pending" :data-testid="`delete-template-${row.templateId}`">删除</el-button></template>
                </el-popconfirm>
              </template>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-descriptions v-if="selectedTemplate" class="template-detail" :column="3" size="small" border title="模板详情" data-testid="template-detail">
      <el-descriptions-item label="模板 ID"><code class="template-mono">{{ selectedTemplate.templateId }}</code></el-descriptions-item>
      <el-descriptions-item label="版本">v{{ selectedTemplate.version }}</el-descriptions-item>
      <el-descriptions-item label="历史引用">{{ selectedTemplate.referenceCount }}</el-descriptions-item>
      <el-descriptions-item label="场景名称">{{ selectedTemplate.config.scenario.name }}</el-descriptions-item>
      <el-descriptions-item label="节点">{{ selectedTemplate.config.platforms.length }}</el-descriptions-item>
      <el-descriptions-item label="链路 / 干扰">{{ selectedTemplate.config.links.length }} / {{ selectedTemplate.config.jammers.length }}</el-descriptions-item>
    </el-descriptions>

    <el-descriptions v-if="lastConfirmation" class="template-detail" :column="2" size="small" border title="最近确认记录" data-testid="latest-confirmation">
      <el-descriptions-item label="确认编号"><code class="template-mono">{{ lastConfirmation.confirmationId }}</code></el-descriptions-item>
      <el-descriptions-item label="最终状态">{{ confirmationStateLabels[lastConfirmation.state] }}</el-descriptions-item>
    </el-descriptions>
  </section>
</template>

<style scoped>
.scenario-section {
  display: grid;
  align-content: start;
  min-width: 0;
  gap: var(--space-3, 0.75rem);
  padding: var(--space-4, 1rem);
  box-shadow: none;
}

.section-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 0.75rem);
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}

.section-heading__title {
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

.section-heading__title h3 {
  margin: 0.15rem 0 0;
  color: var(--console-text, var(--el-text-color-primary));
  font-size: 1rem;
  font-weight: 600;
}

.section-heading__right {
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

.summary-strip .summary-chip--ref {
  border-color: color-mix(in srgb, #fbbf24 50%, var(--console-border, #1e3448));
}

.summary-chip--ref b {
  color: #fbbf24;
}

.summary-strip .summary-chip--free {
  border-color: color-mix(in srgb, var(--console-teal, #2dd4bf) 50%, var(--console-border, #1e3448));
}

.summary-chip--free b {
  color: var(--console-teal, #2dd4bf);
}

.platform-counts,
.platform-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 0.5rem);
}

.platform-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.template-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem 1rem;
  padding: 0.7rem 0.9rem;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 80%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--console-surface-muted, rgba(13, 27, 42, 0.55)) 72%, transparent);
}

.template-search-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  flex: 1 1 320px;
  min-width: 0;
}

.template-search-row .el-input {
  width: min(100%, 320px);
}

.template-count {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.template-protection-hint {
  color: var(--console-text-dim, var(--el-text-color-secondary));
  font-size: 12px;
}

.template-status-box {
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

.template-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--console-cyan, #44d2ff);
  box-shadow: 0 0 8px var(--console-cyan, #44d2ff);
}

.template-empty-box {
  padding: 1rem 0;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 75%, transparent);
  border-radius: 8px;
}

.template-table-frame {
  min-width: 0;
  overflow: hidden;
  border-radius: 8px;
}

.template-name-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.template-name-cell__primary {
  font-weight: 500;
  color: var(--console-text, var(--el-text-color-primary));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-name-cell__id,
.template-mono {
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 11.5px;
  color: var(--console-text-dim, var(--el-text-color-secondary));
}

.template-version-pill,
.template-ref-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.25rem;
  padding: 1px 8px;
  border-radius: 999px;
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  border: 1px solid transparent;
}

.template-version-pill {
  color: #7dd3fc;
  background: rgba(14, 116, 144, 0.2);
  border-color: rgba(56, 189, 248, 0.34);
}

.template-ref-pill {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  background: rgba(100, 116, 139, 0.16);
  border-color: rgba(148, 163, 184, 0.26);
}

.template-ref-pill.is-referenced {
  color: #fbbf24;
  background: rgba(217, 119, 6, 0.18);
  border-color: rgba(251, 191, 36, 0.34);
}

.template-row-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}

.template-row-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.template-delete {
  display: inline-flex;
}

.template-detail {
  margin-top: 0.25rem;
}

.platform-feedback {
  margin-bottom: 0;
}
</style>
