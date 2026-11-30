<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiFetch } from '../../features/shared/api-fetch'
import { isMissionResultRecord, type MissionResultRecord } from '../../features/results/mission-result'
import { resolveMockOrigin, useAuthStore } from '../../stores/auth'
import { useSimulationStore } from '../../stores/simulation'
import { formatDateTime } from '../../features/shared/date-time'

const props = defineProps<{ startedAt?: string; status?: string; view?: 'report' | 'replay'; refreshing?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const auth = useAuthStore()
const simulation = useSimulationStore()
const route = useRoute()
const router = useRouter()
const records = ref<MissionResultRecord[] | null>(null)
const selected = ref('')
const loading = ref(false)
const error = ref('')
const manageOpen = ref(false)
const deleting = ref(false)
const selectedIds = ref<string[]>([])
let epoch = 0
const current = computed(() => records.value?.find(r => r.resultId === selected.value))
const canManage = computed(() => !auth.principal || auth.principal.permissions.includes('SIMULATION_CONTROL'))
function syncSelected() {
  selected.value = typeof route.query.resultId === 'string' ? route.query.resultId
    : props.view === 'replay' && route.query.source === 'file' ? 'file'
    : props.view ? '' : records.value?.find(r => r.startedAt === props.startedAt)?.resultId ?? ''
  if (props.view !== 'replay' || route.path !== '/replays' || selected.value || route.query.archiveId || !records.value) return
  const sceneId = simulation.selectedScene?.config.scenario.id ?? simulation.readSelectedSceneId()
  const matches = sceneId ? records.value.filter(r => r.scenarioId === sceneId) : records.value
  const latest = matches.find(r => r.runId && r.runId === simulation.run?.runId) ?? matches[0]
  if (latest) void router.replace({ path: route.path, query: { resultId: latest.resultId } })
  else if (!sceneId && !records.value.length) void router.replace({ path: route.path, query: { source: 'file' } })
}
async function load() {
  const request = ++epoch
  if (auth.runtimeMode !== 'LOCAL') return
  loading.value = true
  error.value = ''
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/mission-results`, { headers: { 'X-Demo-Role': auth.role } })
    const payload = await response.json()
    if (!response.ok || !Array.isArray(payload.data) || !payload.data.every(isMissionResultRecord)) throw new Error(payload.error?.message ?? '运行结果目录加载失败。')
    if (request !== epoch) return
    records.value = payload.data
    syncSelected()
  } catch (e) { if (request === epoch) { records.value = null; selected.value = ''; error.value = e instanceof Error ? e.message : '运行结果目录加载失败。' } }
  finally { if (request === epoch) loading.value = false }
}
function select(id: string) {
  selected.value = id
  if (props.view) void router.push({ path: route.path, query: id === 'file' ? { source: 'file' } : { resultId: id } })
}
function refresh() { void load(); emit('refresh') }
function openManage() {
  selectedIds.value = []
  manageOpen.value = true
}
function onSelectionChange(rows: MissionResultRecord[]) {
  selectedIds.value = rows.map(row => row.resultId)
}
async function afterDeleted(deletedIds: readonly string[], skippedActiveCount = 0) {
  const deletedSet = new Set(deletedIds)
  selectedIds.value = selectedIds.value.filter(id => !deletedSet.has(id))
  const currentResultId = typeof route.query.resultId === 'string' ? route.query.resultId : ''
  await load()
  if (currentResultId && deletedSet.has(currentResultId) && props.view) {
    const nextId = records.value?.[0]?.resultId
    if (nextId) await router.replace({ path: route.path, query: { resultId: nextId } })
    else await router.replace({ path: route.path, query: props.view === 'replay' ? { source: 'file' } : {} })
  }
  emit('refresh')
  if (!records.value?.length) manageOpen.value = false
  const suffix = skippedActiveCount > 0 ? `（跳过 ${skippedActiveCount} 条正在运行的仿真结果）` : ''
  ElMessage.success(`已清理 ${deletedIds.length} 条运行结果${suffix}`)
}
async function deleteOne(record: MissionResultRecord) {
  if (deleting.value) return
  try {
    await ElMessageBox.confirm(
      `确定删除「${record.scenarioName}（${formatDateTime(record.completedAt)}）」吗？关联的评估报告、回放快照与引擎帧数据将一并清除且不可恢复。`,
      '删除运行结果',
      { type: 'warning', confirmButtonText: '确定删除', cancelButtonText: '取消' },
    )
  } catch { return }
  deleting.value = true
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/mission-results/${encodeURIComponent(record.resultId)}`, {
      method: 'DELETE',
      headers: { 'X-Demo-Role': auth.role },
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload?.error?.message ?? '删除运行结果失败。')
    await afterDeleted(payload?.data?.deletedIds ?? [record.resultId])
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除运行结果失败。')
  } finally { deleting.value = false }
}
async function cleanupResults(clearAll: boolean) {
  if (deleting.value) return
  const targetCount = clearAll ? (records.value?.length ?? 0) : selectedIds.value.length
  if (targetCount === 0) return
  const message = clearAll
    ? `确定清空全部 ${targetCount} 条历史运行结果吗？关联的评估报告、回放快照与引擎帧数据将一并清除且不可恢复。`
    : `确定删除已勾选的 ${targetCount} 条运行结果吗？关联的评估报告、回放快照与引擎帧数据将一并清除且不可恢复。`
  try {
    await ElMessageBox.confirm(message, clearAll ? '清空全部运行结果' : '批量删除运行结果', {
      type: 'warning',
      confirmButtonText: clearAll ? '确定清空' : '确定删除',
      cancelButtonText: '取消',
    })
  } catch { return }
  deleting.value = true
  try {
    const response = await apiFetch(`${resolveMockOrigin()}/api/v1/mission-results/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Role': auth.role },
      body: JSON.stringify(clearAll ? { clearAll: true } : { resultIds: selectedIds.value }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload?.error?.message ?? '运行结果清理失败。')
    const deletedIds: string[] = Array.isArray(payload?.data?.deletedIds) ? payload.data.deletedIds : []
    const skipped: string[] = Array.isArray(payload?.data?.skippedActiveIds) ? payload.data.skippedActiveIds : []
    await afterDeleted(deletedIds, skipped.length)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '运行结果清理失败。')
  } finally { deleting.value = false }
}
watch(() => [auth.runtimeMode, props.startedAt, props.status], () => { void load() }, { immediate: true })
watch(() => [route.query.resultId, route.query.archiveId, route.query.source], syncSelected)
onBeforeUnmount(() => { epoch++ })
</script>

<template>
  <div v-if="auth.runtimeMode === 'LOCAL'" class="mission-results" aria-label="仿真运行结果">
    <span>运行结果</span>
    <el-select :model-value="selected" :loading="loading" aria-label="选择仿真运行结果" placeholder="选择已完成的运行" style="width: 24rem; max-width: 100%" @update:model-value="select">
      <el-option v-if="view === 'replay'" value="file" label="本机日志文件" />
      <el-option v-for="record in records" :key="record.resultId" :value="record.resultId"
        :label="`${record.scenarioName} · 修订 ${record.revision} · ${formatDateTime(record.completedAt)}`" />
    </el-select>
    <el-button :loading="loading || refreshing" @click="refresh">{{ view === 'report' ? '刷新报告' : '刷新结果' }}</el-button>
    <el-button v-if="canManage && records?.length" data-testid="mission-results-cleanup" @click="openManage">清理结果</el-button>
    <el-button v-if="current && view !== 'replay'" @click="router.push({ path: '/replays', query: { resultId: current.resultId } })">查看回放</el-button>
    <el-button v-if="current && view !== 'report'" @click="router.push({ path: '/reports', query: { resultId: current.resultId } })">查看报告／下载</el-button>
    <span v-if="error" role="alert">{{ error }}</span>
    <span v-else-if="!loading && records?.length === 0">暂无已完成的运行结果</span>

    <el-dialog v-model="manageOpen" title="运行结果清理" width="min(860px, calc(100vw - 2rem))" append-to-body destroy-on-close>
      <div class="mission-results-dialog__bar">
        <span>共 {{ records?.length ?? 0 }} 条运行结果{{ selectedIds.length ? `（已选 ${selectedIds.length} 条）` : '' }}</span>
        <div class="mission-results-dialog__actions">
          <el-button
            type="danger"
            plain
            data-testid="mission-results-delete-selected"
            :disabled="!selectedIds.length || deleting"
            :loading="deleting"
            @click="cleanupResults(false)"
          >删除所选{{ selectedIds.length ? `（${selectedIds.length}）` : '' }}</el-button>
          <el-button
            type="danger"
            data-testid="mission-results-clear-all"
            :disabled="!records?.length || deleting"
            :loading="deleting"
            @click="cleanupResults(true)"
          >清空全部</el-button>
        </div>
      </div>
      <el-table
        :data="records ?? []"
        row-key="resultId"
        max-height="420"
        stripe
        empty-text="暂无已完成的运行结果"
        @selection-change="onSelectionChange"
      >
        <el-table-column type="selection" width="46" />
        <el-table-column prop="scenarioName" label="场景名称" min-width="220" show-overflow-tooltip />
        <el-table-column prop="revision" label="修订" width="76" />
        <el-table-column label="完成时间" width="176">
          <template #default="{ row }">{{ formatDateTime(row.completedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="84" align="right">
          <template #default="{ row }">
            <el-button
              link
              type="danger"
              :data-testid="`mission-result-delete-${row.resultId}`"
              :disabled="deleting"
              @click="deleteOne(row)"
            >删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </el-dialog>
  </div>
</template>

<style scoped>
.mission-results { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 10px; min-width: 0; }
.mission-results-dialog__bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
.mission-results-dialog__actions { display: flex; gap: 8px; }
</style>
