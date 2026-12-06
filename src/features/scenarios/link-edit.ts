import type { Link, ScenarioConfig } from '../../contracts/domain-models'
import { toRaw } from 'vue'
import { deriveCommPortsFromLinks } from './template-defaults'

/** 编辑副本可含嵌套 Vue 代理和未填的 NaN，不能用 JSON 序列化改变草稿值。 */
export function copyScenarioEdit<T>(value: T): T {
  const raw = toRaw(value)
  if (Array.isArray(raw)) return raw.map(item => copyScenarioEdit(item)) as T
  if (raw !== null && typeof raw === 'object') {
    return Object.fromEntries(Object.entries(raw).map(([key, item]) => [key, copyScenarioEdit(item)])) as T
  }
  return raw
}

export function synchronizePlatformLinkIds(config: ScenarioConfig, linkId: string): void {
  for (const platform of config.platforms) platform.linkIds = platform.linkIds.filter(id => id !== linkId)
  const link = config.links.find(item => item.id === linkId)
  if (!link) return
  for (const id of new Set([link.sourcePlatformId, link.targetPlatformId, link.relayPlatformId])) {
    config.platforms.find(platform => platform.id === id)?.linkIds.push(linkId)
  }
}

/** 保留旧业务内容；链路被删除或更换端点、方向时只解除失效的引用。 */
export function updateLegacyLinkReferences(config: ScenarioConfig, previousId: string, replacementId?: string): void {
  for (const demand of config.informationDemand) {
    if (demand.linkId !== previousId) continue
    if (replacementId === undefined) delete demand.linkId
    else demand.linkId = replacementId
  }
}

/** 同一链路编辑用于服务端候选和本地合并，避免覆盖其他草稿内容。 */
export function applyLinkEdit(config: ScenarioConfig, link: Link, previousLinkId = link.id): void {
  const index = config.links.findIndex(item => item.id === previousLinkId)
  const previous = config.links[index]
  if (previous) {
    if (previous.sourcePlatformId !== link.sourcePlatformId || previous.targetPlatformId !== link.targetPlatformId || previous.direction !== link.direction) {
      updateLegacyLinkReferences(config, previousLinkId)
    } else if (previousLinkId !== link.id) {
      updateLegacyLinkReferences(config, previousLinkId, link.id)
    }
    config.links[index] = structuredClone(link)
  } else {
    config.links.push(structuredClone(link))
  }
  if (previousLinkId !== link.id) synchronizePlatformLinkIds(config, previousLinkId)
  synchronizePlatformLinkIds(config, link.id)
  if (config.deviceParameters?.commPorts !== undefined) {
    const derived = deriveCommPortsFromLinks(config)
    for (const [platformType, ports] of Object.entries(derived)) {
      if (!ports) continue
      const current = config.deviceParameters.commPorts[platformType as keyof typeof config.deviceParameters.commPorts]
      if (current === undefined) continue
      for (const [portName, definition] of Object.entries(ports)) {
        if (definition !== undefined && !Object.hasOwn(current, portName)) {
          current[portName] = { ...definition }
        }
      }
    }
  }
}
