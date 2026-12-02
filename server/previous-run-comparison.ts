import type { MissionResultSnapshot, PreviousRunComparison } from '../src/features/results/mission-result.js'
import { compareRunParameters } from '../src/features/reports/run-parameter-diff.js'
import type { MissionResults } from './local/mission-results.js'

/** 新结果随完成快照冻结对照。老结果只使用完成时间早于它的同场景记录。 */
export async function previousRunComparison(results: MissionResults, current: Pick<MissionResultSnapshot, 'record' | 'parameters' | 'previousComparison'>): Promise<PreviousRunComparison | null> {
  if (current.previousComparison !== undefined) return current.previousComparison
  const { record, parameters } = current
  const history = (await results.list()).filter(row => row.scenarioId === record.scenarioId
    && row.executionSource === record.executionSource && Date.parse(row.completedAt) <= Date.parse(record.completedAt))
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt) || b.resultId.localeCompare(a.resultId))
  // 新结果尚未发布，索引为 -1，此时第一条就是上次运行。
  const reference = history[history.findIndex(row => row.resultId === record.resultId) + 1]
  if (!reference) return null
  const previous = results.getReportView ? await results.getReportView(reference.resultId) : await results.get(reference.resultId, false)
  if (!previous || previous.record.resultId !== reference.resultId || previous.record.scenarioId !== record.scenarioId) throw new Error('上次运行的参数快照不可读。')
  const before = previous.parameters
  if (parameters && before && (before.scenarioId !== parameters.scenarioId || before.source !== parameters.source)) return null
  const rows = compareRunParameters(before, parameters)
    .filter(row => row.changed || row.reference === '未记录' || row.current === '未记录')
    .map((row): [string, string, string] => [row.id ? row.id + ' · ' + row.field : row.field, row.reference, row.current])
  return { reference, rows }
}
