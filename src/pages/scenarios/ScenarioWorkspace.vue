<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { ScenarioDraft } from '../../contracts/domain-models'
import { createScenarioSnapshot, previewLaserLinkImport, scenarioSnapshotId, scenarioImportMigrationNotes } from '../../features/scenarios/scenario-snapshot'
import { parseJsonText } from '../../features/scenarios/scenario-validation'
import { saveScriptText } from '../../features/scenarios/script-file'
import { formatDateTime } from '../../features/shared/date-time'
import { useScenarioStore } from '../../stores/scenario'
import { useAuthStore } from '../../stores/auth'
import { useSimulationStore } from '../../stores/simulation'
import ScenarioEditor from './scenarios.vue'
import MissionRecovery from '../../components/situation/MissionRecovery.vue'

const store = useScenarioStore()
const auth = useAuthStore()
const router = useRouter()
const simulationStore = useSimulationStore()
const editing = ref(false)
const selecting = ref(false)
const templateDialog = ref(false)
const templateId = ref('')
const templateName = ref('')
const laserImport = shallowRef<{ preview: NonNullable<ReturnType<typeof previewLaserLinkImport>>, current: () => boolean }>()
const selectedLaserId = ref('')
const removeAffectedChains = ref(false)
const laserChoice = computed(() => laserImport.value?.preview.select(selectedLaserId.value))
watch(selectedLaserId, () => { removeAffectedChains.value = false }, { flush: 'sync' })
const busy = computed(() => selecting.value || !!laserImport.value || ['LOADING', 'VALIDATING', 'EXECUTING'].includes(store.listState))
const canWrite = computed(() => auth.authorize('SCENARIO_DRAFT_WRITE').allowed)
watch([() => store.requestEpoch, () => auth.principal?.userId, canWrite], () => {
  if (laserImport.value && !laserImport.value.current()) laserImport.value = undefined
})
const selectedScenes = ref<ScenarioDraft[]>([])
watch(() => store.scenes, () => { selectedScenes.value = [] })

type UpdatedAtSortOrder = 'ascending' | 'descending'

function scenarioModifiedAt(scene: ScenarioDraft): ScenarioDraft['updatedAt'] {
  return scene.updatedAt ?? scene.createdAt
}

function modifiedAtTimestamp(scene: ScenarioDraft): number | null {
  const modifiedAt = scenarioModifiedAt(scene)
  if (!modifiedAt) return null
  const timestamp = Date.parse(modifiedAt)
  return Number.isFinite(timestamp) ? timestamp : null
}

function sortScenariosByModifiedAt(scenes: readonly ScenarioDraft[], order: UpdatedAtSortOrder): ScenarioDraft[] {
  return [...scenes].sort((left, right) => {
    const leftTime = modifiedAtTimestamp(left)
    const rightTime = modifiedAtTimestamp(right)
    if (leftTime === null && rightTime === null) return 0
    if (leftTime === null) return 1
    if (rightTime === null) return -1
    if (leftTime !== rightTime) return order === 'ascending' ? leftTime - rightTime : rightTime - leftTime
    return 0
  })
}

const updatedAtSortOrder = ref<UpdatedAtSortOrder>('descending')
const searchKeyword = ref('')
const displayedScenes = computed(() => {
  const sorted = sortScenariosByModifiedAt(store.scenes, updatedAtSortOrder.value)
  const keyword = searchKeyword.value.trim().toLowerCase()
  if (!keyword) return sorted
  return sorted.filter(scene => scene.config.scenario.name.toLowerCase().includes(keyword))
})
const lockedSceneCount = computed(() => store.scenes.filter(scene => scene.locked).length)
const tableDefaultSort = computed(() => ({ prop: 'updatedAt', order: updatedAtSortOrder.value }))

function handleSortChange({ prop, order }: { prop?: string | null; order?: UpdatedAtSortOrder | null }): void {
  if (prop !== 'updatedAt') return
  updatedAtSortOrder.value = order === 'ascending' ? 'ascending' : 'descending'
}
const canSelectForDeletion = (scene: ScenarioDraft) => canWrite.value && !busy.value && !scene.locked
const sceneSelectionDisabled = computed(() => busy.value || simulationStore.pending || simulationStore.selectingScene
  || simulationStore.run?.configLocked || ['RUNNING', 'PAUSED'].includes(simulationStore.uiStatus))
let active = true
let stopRefreshTimer: ReturnType<typeof setTimeout> | undefined
const selectionLifetime = new AbortController()
onBeforeUnmount(() => { active = false; selectionLifetime.abort(); clearTimeout(stopRefreshTimer) })

async function mayLeave(): Promise<boolean> {
  if (!editing.value || !store.dirty) return true
  try {
    await ElMessageBox.confirm('当前场景有未保存修改，离开将丢弃这些修改。', '返回场景列表', { confirmButtonText: '丢弃并离开', cancelButtonText: '继续编辑', type: 'warning' })
    return true
  } catch { return false }
}

async function refreshScenes(): Promise<void> {
  clearTimeout(stopRefreshTimer)
  await Promise.all([
    store.loadScenes(),
    auth.runtimeMode === 'LOCAL' ? simulationStore.resetProjection() : undefined,
  ])
  if (active && auth.runtimeMode === 'LOCAL' && simulationStore.run?.configLocked) stopRefreshTimer = setTimeout(refreshStoppingRun, 1000)
}

/** 离开态势页后的进程收尾是异步的，解锁后同步列表，避免永久显示旧状态。 */
async function refreshStoppingRun(): Promise<void> {
  if (!active || editing.value || auth.runtimeMode !== 'LOCAL' || !auth.principal) return
  await simulationStore.resetProjection()
  if (!active) return
  if (simulationStore.run?.configLocked) stopRefreshTimer = setTimeout(refreshStoppingRun, 1000)
  else await store.loadScenes()
}

async function showList(): Promise<void> {
  if (!await mayLeave() || !active) return
  editing.value = false
  store.resetToSafeEmpty()
  await refreshScenes()
}

function create(): void {
  store.resetToSafeEmpty()
  if (store.createScenario()) editing.value = true
}

async function open(scene: ScenarioDraft, copy = false): Promise<void> {
  selecting.value = true
  store.resetToSafeEmpty()
  try {
    const loaded = await store.loadScenario(scene.config.scenario.id)
    if (!active || !auth.principal) return
    if (!loaded) {
      ElMessage.error(store.resultMessage)
      await store.loadScenes()
      return
    }
    const current = store.draft!
    if (copy && !store.prepareSceneCopy(current.config, current.uiExtensions, `${current.config.scenario.name} 副本`)) return
    editing.value = true
  } finally { selecting.value = false }
}

async function selectScene(scene: ScenarioDraft): Promise<void> {
  if (sceneSelectionDisabled.value || !auth.principal) return
  const epoch = store.requestEpoch
  selecting.value = true
  try {
    const selected = await simulationStore.selectScene(scene.config.scenario.id, selectionLifetime.signal)
    if (!active || !auth.principal || epoch !== store.requestEpoch) return
    if (!selected) {
      ElMessage.error(simulationStore.resultMessage)
      return
    }
    await router.push('/situation')
  } finally { selecting.value = false }
}

async function remove(scenes: readonly ScenarioDraft[], batch = false): Promise<void> {
  const first = scenes[0]
  if (!first || busy.value || !canWrite.value || scenes.some(scene => scene.locked)) return
  const epoch = store.requestEpoch
  selecting.value = true
  try {
    const message = batch ? `确认删除选中的 ${scenes.length} 个场景？删除后无法恢复。`
      : `确认删除场景“${first.config.scenario.name}”？此操作不可撤销，场景模板不会删除。`
    await ElMessageBox.confirm(message, batch ? '批量删除场景' : '删除场景', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
    if (!active || epoch !== store.requestEpoch || !canWrite.value) return
    if (!batch) {
      if (await store.deleteScene(first) && active) ElMessage.success('场景已删除。')
      return
    }
    const result = await store.deleteScenes(scenes)
    if (!active || !result) return
    selectedScenes.value = []
    if (!result.failures.length) ElMessage.success(`已删除 ${result.deleted} 个场景。`)
    else {
      const failure = result.failures[0]!
      ElMessage.warning(`已删除 ${result.deleted} 个场景，${result.failures.length} 个未删除。“${failure.name}”${failure.message}`)
    }
  } catch { /* 取消不删除。 */ }
  finally { selecting.value = false }
}

const jsonFile = ref<HTMLInputElement | null>(null)
const importError = ref('')

/** 将完整可编辑场景保存为本地 UTF-8 JSON 文件，不包含服务器修订和运行状态。 */
function exportJson(scene: ScenarioDraft): void {
  // 表格行来自 Pinia 的深度响应式集合；先在边界解除 Proxy，再交给可复用的纯快照构造器。
  const text = `${JSON.stringify(createScenarioSnapshot(toRaw(scene)), null, 2)}\n`
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${scene.config.scenario.id}.json`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  ElMessage.success(`场景已导出为 ${link.download}。`)
}

/** 导入已经保存；脚本失败不回滚场景，失效流程不继续写文件或提示。 */
async function generateImportedScript(): Promise<{ ok: true; path: string } | { ok: false; message: string } | null> {
  const draft = store.draft
  if (!draft) return { ok: false, message: '导入结果缺少场景草稿。' }
  const epoch = store.requestEpoch
  const userId = auth.principal?.userId
  const configVersion = `${draft.config.scenario.id}-v${draft.revision}`
  const current = () => active && epoch === store.requestEpoch && userId === auth.principal?.userId
    && canWrite.value && store.draft === draft && !store.dirty && !draft.locked
  let generated = await store.generateScriptPreview()
  if (!current()) return null
  if (!generated && store.scriptResultCode === 'CONFIRMATION_REQUIRED') {
    const scriptEpoch = store.scriptEpoch
    try {
      await ElMessageBox.confirm(`${store.scriptResultMessage} 是否继续生成？`, '脚本预览警告', {
        confirmButtonText: '本次继续', cancelButtonText: '取消', type: 'warning',
      })
    } catch {
      return current() && scriptEpoch === store.scriptEpoch ? { ok: false, message: '已取消生成。' } : null
    }
    if (!current() || scriptEpoch !== store.scriptEpoch) return null
    generated = await store.generateScriptPreview(true)
    if (!current()) return null
  }
  const script = store.script
  if (!generated || !script) return { ok: false, message: store.scriptResultMessage || '脚本预览生成失败。' }
  if (script.scenarioId !== draft.config.scenario.id || script.configVersion !== configVersion) {
    return { ok: false, message: '脚本版本与导入场景不一致。' }
  }
  const scriptEpoch = store.scriptEpoch
  try {
    const path = await saveScriptText(script)
    return current() && scriptEpoch === store.scriptEpoch ? { ok: true, path } : null
  } catch (error) {
    return current() && scriptEpoch === store.scriptEpoch
      ? { ok: false, message: error instanceof Error ? error.message : 'TXT 写入失败。' } : null
  }
}

/** 读取本地 JSON 文件并按完整场景快照导入；校验失败保留原场景，错误定位到字段路径。 */
async function importJson(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !canWrite.value || busy.value) return
  importError.value = ''
  if (file.size > 4 * 1024 * 1024) { importError.value = '场景 JSON 文件不能超过 4 MiB。'; return }
  const epoch = store.requestEpoch
  const userId = auth.principal?.userId
  const current = () => active && !editing.value && canWrite.value && store.requestEpoch === epoch && auth.principal?.userId === userId
  selecting.value = true
  try {
    let text: string
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
    catch { importError.value = '文件不是有效的 UTF-8 文本。'; return }
    if (!current()) return
    const parsed = parseJsonText(text)
    if (!parsed.valid) { importError.value = `场景快照 JSON ${parsed.issue.message}`; return }
    let preview
    try { preview = previewLaserLinkImport(parsed.value) }
    catch (error) { importError.value = error instanceof Error ? error.message : '无法预览场景链路。'; return }
    if (preview) {
      selectedLaserId.value = ''
      removeAffectedChains.value = false
      laserImport.value = { preview, current }
      return
    }
    await submitJson(parsed.value, current)
  } finally { selecting.value = false }
}

async function confirmLaserImport(): Promise<void> {
  const pending = laserImport.value
  const choice = laserChoice.value
  if (!pending?.current() || !choice || selecting.value || (choice.affectedChains.length && !removeAffectedChains.value)) return
  laserImport.value = undefined
  selecting.value = true
  try { await submitJson(choice.value, pending.current) }
  finally { selecting.value = false }
}

async function submitJson(value: unknown, current: () => boolean): Promise<void> {
  const existing = scenarioSnapshotId(value)
  if (existing && store.scenes.some(scene => scene.config.scenario.id === existing)) {
    try {
      await ElMessageBox.confirm(`场景编号 ${existing} 已存在，导入将以文件内容覆盖该场景（可在编辑页撤销）。`, '导入场景 JSON', { type: 'warning', confirmButtonText: '覆盖导入', cancelButtonText: '取消' })
    } catch { return }
  }
  if (!current()) return
  try {
    const imported = await store.importScenarioSnapshot(JSON.stringify(value))
    if (!current()) return
    if (!imported) {
      const fieldPath = store.validation.errors[0]?.fieldPath
      importError.value = `${store.resultMessage}${fieldPath ? `（字段：${fieldPath.replace(/^items\[0\]\./, '')}）` : ''}`
      store.resetToSafeEmpty()
      return
    }
    const name = store.draft?.config.scenario.name ?? ''
    const migrationNotes = store.draft ? scenarioImportMigrationNotes(value, store.draft) : []
    if (migrationNotes.length > 0) ElMessage.info(migrationNotes.join('；'))
    const result = await generateImportedScript()
    if (!current() || !result) return
    if (result.ok) ElMessage.success(`已导入场景“${name}”。`)
    else ElMessage.warning(`已导入场景“${name}”，但 TXT 未生成：${result.message} 可进入场景点击“保存”重试。`)
    store.resetToSafeEmpty()
  } finally {
    if (active) await store.loadScenes()
  }
}

async function chooseTemplate(): Promise<void> {
  templateId.value = ''
  templateName.value = ''
  templateDialog.value = true
  await store.loadTemplates()
}

async function fromTemplate(): Promise<void> {
  if (!templateId.value || !templateName.value.trim()) return
  selecting.value = true
  const id = templateId.value
  const name = templateName.value.trim()
  store.resetToSafeEmpty()
  try {
    if (await store.copyTemplate(id, name) && active) {
      templateDialog.value = false
      ElMessage.success('已从模板创建场景。')
      await showList()
    }
  } finally { selecting.value = false }
}

onBeforeRouteLeave(async to => {
  if (to.path === '/login') return true
  if (!await mayLeave()) return false
  if (store.dirty) store.resetToSafeEmpty()
  return true
})
onMounted(() => { void refreshScenes() })
</script>

<template>
  <ScenarioEditor v-if="editing" managed @saved="showList" @back="showList" />
  <section v-else class="page scene-list" aria-label="场景配置" data-testid="scene-list">
    <div class="console-panel console-section scene-list-card">
      <header class="scene-list__header">
        <div class="scene-list__heading">
          <h2>场景列表</h2>
          <div class="summary-strip" aria-label="场景摘要">
            <span class="console-chip"><b>{{ store.scenes.length }}</b> 场景总数</span>
            <span v-if="lockedSceneCount > 0" class="console-chip summary-chip--locked"><b>{{ lockedSceneCount }}</b> 运行中</span>
          </div>
        </div>
        <div class="scene-list__actions">
          <el-button :disabled="busy" @click="refreshScenes">刷新</el-button>
          <el-button :disabled="busy || !canWrite" data-testid="scene-import-json" @click="jsonFile?.click()">导入 JSON 文件</el-button>
          <input ref="jsonFile" type="file" accept=".json,application/json" hidden aria-label="选择场景 JSON 文件" data-testid="scene-import-file" @change="importJson">
          <el-button :disabled="busy || !canWrite" data-testid="scene-from-template" @click="chooseTemplate">从模板创建</el-button>
          <el-button type="primary" :disabled="busy || !canWrite" data-testid="scene-create" @click="create">新建场景</el-button>
        </div>
      </header>

      <div class="scene-list__toolbar">
        <div class="scene-list__search-group">
          <el-input
            v-model="searchKeyword"
            clearable
            placeholder="搜索场景名称"
            aria-label="搜索场景名称"
            class="scene-search-input"
          />
          <span class="scene-list__meta">
            <template v-if="selectedScenes.length > 0">
              已选中 <b>{{ selectedScenes.length }}</b> 个场景
            </template>
            <template v-else-if="searchKeyword.trim()">
              匹配 {{ displayedScenes.length }} / {{ store.scenes.length }} 个场景
            </template>
            <template v-else>
              按修改时间{{ updatedAtSortOrder === 'ascending' ? '升序' : '降序' }}排列
            </template>
          </span>
        </div>
        <div v-if="canWrite" class="scene-list__bulk">
          <el-button type="danger" :plain="!selectedScenes.length" :disabled="busy || !selectedScenes.length" data-testid="scene-bulk-delete" @click="remove(selectedScenes, true)">批量删除</el-button>
        </div>
      </div>

      <MissionRecovery :refresh-key="store.listMessage" @resolved="refreshScenes" />
      <el-alert v-if="store.listState === 'ERROR'" type="error" :closable="false" :title="store.listMessage" show-icon />
      <el-alert v-if="importError" type="error" :title="`场景 JSON 导入失败：${importError}`" show-icon data-testid="scene-import-error" @close="importError = ''" />
      <div v-if="store.listState === 'LOADING'" class="scene-status-box" role="status">
        <span class="scene-status-dot" aria-hidden="true" />
        <span>正在加载场景列表…</span>
      </div>
      <div v-else-if="store.listState === 'EMPTY'" class="scene-empty-box">
        <el-empty description="暂无场景，请新建场景或从模板创建。" />
      </div>
      <div v-else class="console-table-frame scene-table-frame">
        <el-table :data="displayedScenes" stripe row-key="config.scenario.id" :default-sort="tableDefaultSort" empty-text="暂无匹配场景" data-testid="scene-table" @selection-change="selectedScenes = $event" @sort-change="handleSortChange">
          <el-table-column v-if="canWrite" type="selection" width="48" align="center" :selectable="canSelectForDeletion" />
          <el-table-column type="index" label="序号" width="64" align="center" />
          <el-table-column prop="config.scenario.name" label="场景名称" min-width="220" show-overflow-tooltip>
            <template #default="{ row }"><span class="scene-name-cell">{{ row.config.scenario.name }}</span></template>
          </el-table-column>
          <el-table-column prop="updatedAt" label="修改时间" width="184" sortable="custom" :sort-orders="['descending', 'ascending']">
            <template #default="{ row }">
              <span :class="scenarioModifiedAt(row) ? 'scene-time-cell' : 'scene-muted-cell'">{{ scenarioModifiedAt(row) ? formatDateTime(scenarioModifiedAt(row)!) : '暂无数据' }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="revision" label="修订" width="88" align="center">
            <template #default="{ row }"><span class="scene-rev-pill">{{ row.revision }}</span></template>
          </el-table-column>
          <el-table-column label="节点 / 链路" width="136" align="center">
            <template #default="{ row }"><span class="scene-metrics-cell">{{ row.config.platforms.length }} / {{ row.config.links.length }}</span></template>
          </el-table-column>
          <el-table-column label="状态" width="136" align="center">
            <template #default="{ row }"><el-tag :type="row.locked ? 'warning' : 'success'">{{ row.locked ? '运行中 · 已锁定' : '已保存' }}</el-tag></template>
          </el-table-column>
          <el-table-column label="操作" width="300" fixed="right" align="center">
            <template #default="{ row }">
              <div class="scene-row-actions">
                <el-button link type="primary" :disabled="sceneSelectionDisabled" :data-testid="`scene-select-${row.config.scenario.id}`" @click="selectScene(row)">选用场景</el-button>
                <el-button link type="primary" :disabled="busy" :data-testid="`scene-edit-${row.config.scenario.id}`" @click="open(row)">{{ row.locked ? '查看' : '编辑' }}</el-button>
                <el-button link type="primary" :disabled="busy || !canWrite" :data-testid="`scene-copy-${row.config.scenario.id}`" @click="open(row, true)">复制</el-button>
                <el-button link type="primary" :disabled="busy" :data-testid="`scene-export-${row.config.scenario.id}`" @click="exportJson(row)">导出</el-button>
                <el-button link type="danger" :disabled="busy || row.locked || !canWrite" :data-testid="`scene-delete-${row.config.scenario.id}`" @click="remove([row])">删除</el-button>
              </div>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>

    <el-dialog :model-value="!!laserImport" class="scenario-dialog" title="预览旧场景的激光链路" width="min(600px, calc(100vw - 2rem))" @update:model-value="laserImport = undefined">
      <template v-if="laserImport">
        <p>文件中有 {{ laserImport.preview.options.length }} 条激光链路。请选择一条导入，原 JSON 文件保持完整。</p>
        <el-form label-position="top">
          <el-form-item label="保留的激光链路" required>
            <el-select v-model="selectedLaserId" filterable placeholder="按链路编号或节点名称选择" style="width: 100%" data-testid="laser-import-select">
              <el-option v-for="link in laserImport.preview.options" :key="link.id" :value="link.id" :label="link.label" />
            </el-select>
          </el-form-item>
        </el-form>
        <div v-if="laserChoice && (laserChoice.detachedDemands.length || laserChoice.affectedChains.length)" class="laser-import-references">
          <p v-if="laserChoice.detachedDemands.length">以下业务将保留配置并解除原链路关联：{{ laserChoice.detachedDemands.join('、') }}。</p>
          <p v-if="laserChoice.affectedChains.length">以下热链引用了未保留的链路：{{ laserChoice.affectedChains.join('、') }}。</p>
        </div>
        <el-checkbox v-if="laserChoice?.affectedChains.length" v-model="removeAffectedChains" data-testid="laser-import-chains">同意从导入副本移除上述整条热链及其业务参数</el-checkbox>
      </template>
      <template #footer>
        <el-button data-testid="laser-import-cancel" @click="laserImport = undefined">取消</el-button>
        <el-button type="primary" data-testid="laser-import-confirm" :disabled="!canWrite || !laserChoice || (!!laserChoice.affectedChains.length && !removeAffectedChains)" @click="confirmLaserImport">确认选择并导入</el-button>
      </template>
    </el-dialog>
    <el-dialog v-model="templateDialog" class="scenario-dialog" title="从模板创建场景" width="min(480px, calc(100vw - 2rem))" :close-on-click-modal="!selecting" :show-close="!selecting">
      <el-form label-position="top">
        <el-form-item label="场景模板"><el-select v-model="templateId" style="width: 100%" :loading="store.templateState === 'LOADING'" :disabled="selecting" placeholder="请选择场景模板" data-testid="scene-template-select">
          <el-option v-for="item in store.templates" :key="item.templateId" :label="item.name" :value="item.templateId" />
        </el-select></el-form-item>
        <el-form-item label="新场景名称"><el-input v-model="templateName" placeholder="请输入新场景名称" :disabled="selecting" data-testid="scene-template-name" /></el-form-item>
      </el-form>
      <el-alert v-if="store.templateState === 'ERROR'" type="error" :title="store.templateResultMessage" :closable="false" />
      <el-empty v-else-if="store.templateState === 'EMPTY'" description="暂无场景模板" />
      <template #footer><el-button :disabled="selecting" @click="templateDialog = false">取消</el-button><el-button type="primary" :loading="selecting" :disabled="!templateId || !templateName.trim() || !canWrite" data-testid="scene-template-confirm" @click="fromTemplate">创建场景</el-button></template>
    </el-dialog>
  </section>
</template>

<style scoped>
.laser-import-references {
  max-height: 20vh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.scene-list {
  display: grid;
  align-content: start;
  min-width: 0;
  gap: var(--space-3, 0.75rem);
}

.scene-list-card {
  display: grid;
  align-content: start;
  min-width: 0;
  gap: var(--space-3, 0.75rem);
  padding: var(--space-4, 1rem);
  box-shadow: none;
}

.scene-list__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3, 0.75rem);
  padding-bottom: var(--space-3, 0.75rem);
  border-bottom: 1px solid color-mix(in srgb, var(--console-border, #1e3448) 85%, transparent);
}

.scene-list__heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3, 0.75rem);
  min-width: 0;
}

.scene-list__heading h2 {
  margin: 0;
  color: var(--console-text, var(--el-text-color-primary));
  font-size: 1.05rem;
  font-weight: 600;
}

.summary-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 0.5rem);
}

.summary-strip .console-chip {
  min-height: 1.7rem;
  padding: 0 var(--space-2, 0.5rem);
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-weight: 500;
  font-size: var(--console-font-size-min, 12px);
}

.summary-strip b {
  color: var(--console-cyan, #44d2ff);
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 0.875rem;
}

.summary-strip .summary-chip--locked {
  border-color: color-mix(in srgb, #fbbf24 55%, var(--console-border, #1e3448));
}

.summary-chip--locked b {
  color: #fbbf24;
}

.scene-list__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2, 0.5rem);
}

.scene-list__actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.scene-list__toolbar {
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

.scene-list__search-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  flex: 1 1 320px;
  min-width: 0;
}

.scene-search-input {
  width: 280px;
  max-width: 100%;
}

.scene-list__meta {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.scene-list__meta b {
  color: var(--console-cyan, #44d2ff);
  font-family: Consolas, "SFMono-Regular", monospace;
}

.scene-list__bulk {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.scene-status-box {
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

.scene-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--console-cyan, #44d2ff);
  box-shadow: 0 0 8px var(--console-cyan, #44d2ff);
}

.scene-empty-box {
  padding: 1rem 0;
  border: 1px solid color-mix(in srgb, var(--console-border, var(--el-border-color)) 75%, transparent);
  border-radius: 8px;
}

.scene-table-frame {
  min-width: 0;
  overflow: hidden;
  border-radius: 8px;
}

.scene-name-cell {
  font-weight: 500;
  color: var(--console-text, var(--el-text-color-primary));
}

.scene-time-cell,
.scene-metrics-cell {
  font-family: Consolas, "SFMono-Regular", monospace;
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
}

.scene-muted-cell {
  color: var(--console-text-muted, var(--el-text-color-secondary));
  font-size: 12.5px;
}

.scene-rev-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2rem;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid rgba(56, 189, 248, 0.32);
  background: rgba(14, 116, 144, 0.2);
  color: #7dd3fc;
  font-family: Consolas, "SFMono-Regular", monospace;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
}

.scene-row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.65rem;
}

.scene-row-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
</style>
