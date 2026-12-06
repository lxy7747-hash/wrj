import type { ScenarioDraft, ScenarioSnapshot } from '../../contracts/domain-models'
import { withoutRetiredLinkSettings } from './link-settings'
export type { ScenarioSnapshot } from '../../contracts/domain-models'

/** 文件快照独立于场景配置版本，避免把界面扩展混入规范配置。 */
export const SCENARIO_SNAPSHOT_FORMAT = 'wrj.scenario.snapshot'
export const SCENARIO_SNAPSHOT_VERSION = 1

export interface ParsedScenarioSnapshot {
  config: unknown
  uiExtensions?: unknown
  versioned: boolean
  snapshotVersion?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isScenarioImportSchemaVersion(value: unknown): boolean {
  return typeof value === 'string' && /^[0-9]+\.[0-9]+(?![\s\S])/u.test(value)
}

/** 构造标准场景快照；不包含运行锁、修订号等服务器状态。 */
export function createScenarioSnapshot(draft: Pick<ScenarioDraft, 'config' | 'uiExtensions'>): ScenarioSnapshot {
  return {
    format: SCENARIO_SNAPSHOT_FORMAT,
    version: SCENARIO_SNAPSHOT_VERSION,
    config: structuredClone(withoutRetiredLinkSettings(draft.config)),
    uiExtensions: structuredClone(draft.uiExtensions),
  }
}

/**
 * 读取本地场景文件外壳。旧版纯 ScenarioConfig 仍被识别，但不接受带未知字段的快照外壳。
 * 具体配置和扩展字段继续由调用方使用其完整校验器验证。
 */
export function parseScenarioSnapshot(value: unknown): ParsedScenarioSnapshot | undefined {
  if (!isRecord(value)) return undefined
  if (Object.hasOwn(value, 'schemaVersion')) return { config: value, versioned: false }
  const keys = Object.keys(value)
  if (keys.length !== 4 || !keys.every(key => ['format', 'version', 'config', 'uiExtensions'].includes(key))
    || value.format !== SCENARIO_SNAPSHOT_FORMAT || typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 0) return undefined
  return { config: value.config, uiExtensions: value.uiExtensions, versioned: true, snapshotVersion: value.version }
}

/** 供导入覆盖提示读取文件场景编号；不将未验证内容视为有效配置。 */
export function scenarioSnapshotId(value: unknown): string | undefined {
  const snapshot = parseScenarioSnapshot(value)
  if (!snapshot || !isRecord(snapshot.config) || !isRecord(snapshot.config.scenario)) return undefined
  return typeof snapshot.config.scenario.id === 'string' ? snapshot.config.scenario.id : undefined
}

/** 只为存在多条激光链路的文件生成预览。选择作用于导入副本，原快照仍可重新选择或取消。 */
export function previewLaserLinkImport(value: unknown) {
  const snapshot = parseScenarioSnapshot(value)
  const config = snapshot?.config
  if (!snapshot || !isRecord(value) || !isRecord(config) || !Array.isArray(config.links)) return
  const links: unknown[] = config.links
  const lasers = links.filter((link): link is Record<string, unknown> => isRecord(link) && link.type === 'LASER')
  if (lasers.length <= 1) return
  const ids = new Set<string>()
  for (const link of links) {
    if (!isRecord(link) || typeof link.id !== 'string' || !link.id.trim() || ids.has(link.id)) {
      throw new Error('链路编号缺失或重复，无法区分要保留的激光链路。请检查 JSON 中的 links。')
    }
    ids.add(link.id)
  }
  const names = new Map((Array.isArray(config.platforms) ? config.platforms.filter(isRecord) : []).map(p => [p.id, p.name]))
  const endpoint = (id: unknown) => {
    if (typeof id !== 'string' || !id) return '未填写端点'
    const name = names.get(id)
    return typeof name === 'string' && name && name !== id ? `${name}（${id}）` : id
  }
  const options = lasers.map(link => ({ id: link.id as string,
    label: `${link.id} · ${endpoint(link.sourcePlatformId)} → ${endpoint(link.targetPlatformId)}` }))

  const select = (keepId: string) => {
    if (!options.some(option => option.id === keepId)) return
    const removed = new Set(options.map(option => option.id).filter(id => id !== keepId))
    const discarded = (id: unknown) => typeof id === 'string' && removed.has(id)
    const next: Record<string, unknown> = { ...config, links: links.filter(link => !isRecord(link) || !discarded(link.id)) }
    if (Array.isArray(config.platforms)) {
      next.platforms = config.platforms.map(p => isRecord(p) && Array.isArray(p.linkIds)
        ? { ...p, linkIds: p.linkIds.filter(id => !discarded(id)) } : p)
    }
    const detachedDemands: string[] = []
    if (Array.isArray(config.informationDemand)) {
      next.informationDemand = config.informationDemand.map(demand => {
        if (!isRecord(demand) || !discarded(demand.linkId)) return demand
        const copy = { ...demand }
        delete copy.linkId
        detachedDemands.push(String(demand.id))
        return copy
      })
    }
    const affectedChains: string[] = []
    const settings = config.linkSettings
    if (isRecord(settings) && isRecord(settings.hotLinks)) {
      const hotLinks = { ...settings.hotLinks }
      for (const direction of ['forward', 'reverse'] as const) {
        const chains = hotLinks[direction]
        if (!Array.isArray(chains)) continue
        const removedIndices = new Set<number>()
        chains.forEach((chain, i) => {
          if (Array.isArray(chain) && chain.some(discarded)) {
            removedIndices.add(i)
            affectedChains.push(`${direction === 'forward' ? '前向' : '返向'}热链 ${i + 1}（${chain.join(' → ')}）`)
          }
        })
        if (!removedIndices.size) continue
        hotLinks[direction] = chains.filter((_, i) => !removedIndices.has(i))
        const params = hotLinks[`${direction}Params`]
        if (Array.isArray(params)) hotLinks[`${direction}Params`] = params.filter((_, i) => !removedIndices.has(i))
      }
      next.linkSettings = { ...settings, hotLinks }
    }
    return { value: snapshot.versioned ? { ...value, config: next } : next, detachedDemands, affectedChains }
  }
  return { options, select }
}

/** 比较文件与导入结果，提示已跳过的神通卫星及旧版纯配置补齐的运动字段。 */
export function scenarioImportMigrationNotes(rawValue: unknown, imported: Pick<ScenarioDraft, 'config'>): string[] {
  const snapshot = parseScenarioSnapshot(rawValue)
  if (!snapshot || !isRecord(snapshot.config) || !Array.isArray(snapshot.config.platforms)) return []
  const platforms = snapshot.config.platforms
  const importedPlatforms = new Map(imported.config.platforms.map(platform => [platform.id, platform]))
  const notes: string[] = []
  if (platforms.some(p => isRecord(p) && p.type === 'COMMUNICATION_SATELLITE' && p.satelliteType === 'SHENTONG'
    && typeof p.id === 'string' && !importedPlatforms.has(p.id))) {
    notes.push('已跳过下线的神通卫星及其关联配置。')
  }
  if (snapshot.versioned || snapshot.config.schemaVersion !== '1.0') return notes
  platforms.forEach((platform, index) => {
    if (!isRecord(platform) || !Array.isArray(platform.waypoints)) return
    const importedPlatform = typeof platform.id === 'string' ? importedPlatforms.get(platform.id) : undefined
    platform.waypoints.forEach((point, waypointIndex) => {
      if (!isRecord(point) || Object.hasOwn(point, 'arrivalTime')) return
      const value = importedPlatform?.waypoints?.[waypointIndex]?.arrivalTime
      if (typeof value === 'number' && Number.isFinite(value)) notes.push(`已补齐 platforms[${index}].waypoints[${waypointIndex}].arrivalTime=${value}`)
    })
  })
  return notes
}
