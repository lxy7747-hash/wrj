import type { RunPortSettings } from '../../src/features/situation/run-port-settings.js'
import type { MissionResultRecord } from '../../src/features/results/mission-result.js'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { isRunPortRecord, snapshotRunPorts } from '../run-port-settings.js'

export { snapshotRunPorts }

async function readRegularJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    if (!(await lstat(file)).isFile()) return
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return isRunPortRecord(parsed) ? parsed : undefined
  } catch { return undefined }
}

/** 旧结果未留存端口快照时，只认本次执行的回执；不按场景名称或最近一次运行匹配。 */
export async function readArchivedRunPorts(directories: string[], record: MissionResultRecord): Promise<RunPortSettings | undefined> {
  if (!record.runId || !record.taskId || record.executionSource) return
  for (const dir of directories) {
    const resolved = await realpath(dir).catch(() => null)
    if (!resolved || relative(dir, resolved) !== '') continue
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || !entry.name.startsWith('mission-')) continue
      const path = join(dir, entry.name)
      const receipt = await readRegularJson(join(path, 'execution.json'))
      if (!receipt || receipt.runId !== record.runId || receipt.taskId !== record.taskId || receipt.scenarioId !== record.scenarioId
        || receipt.revision !== record.revision || receipt.startedAt !== record.startedAt || receipt.completedAt !== record.completedAt) continue
      return snapshotRunPorts(await readRegularJson(join(path, 'mapping.json')), record.runId, record.scenarioId, record.revision)
    }
  }
}
