import type {
  DeploymentDomain,
  InformationDemand,
  Jammer,
  JammerUiExtension,
  Link,
  OutputConfig,
  Platform,
  PlatformType,
  ScenarioIdentity,
  ScenarioConfig,
  TaskPhase,
  Sensor,
  SensorUiExtension,
  ValidationIssue,
  ValidationResult,
} from '../../contracts/domain-models'

import { metersBetween } from './position-distance'
import { JAMMER_CALC_DEFAULTS, isJammerPlatformType, JAMMER_MAX_POWER_DBW, JAMMER_MAX_POWER_WATTS, JAMMER_RANGE_METERS } from './jammer-settings'
import { CHANNEL_ENCODING_OPTIONS, directionalDataRateBounds, JAMMING_RANGE_KM, LASER_LINK_MODULATION, RAIN_RATE_MAX, RAIN_TIER_RATES, SEA_STATE_MAX, TRAFFIC_DISTANCE_FIELDS, TRAFFIC_DISTANCE_KEYS } from './link-calc-defaults'
import { hotLinkChainError } from './hot-links'
import { formatPositionRange, PLATFORM_POSITION_RULES, SATELLITE_GEO_POSITION } from './platform-position-rules'
import { taskPhaseIssue } from './task-phases'
import { isLinkParameterSource } from './link-parameter-source'
import { isConfiguredLinkEnabled, readLinkSettings, RETIRED_LINK_SETTINGS_KEYS } from './link-settings'
import { scenarioPlatformLabel } from './scenario-basic'
import { formatSpectrumConflictLink } from './validation-field-labels'
import { TEMPLATE_ANTENNA_NAMES, TEMPLATE_COMM_PORT_META, TEMPLATE_PLATFORM_TYPES, TEMPLATE_PORT_PARAMETER_SOURCE_FIELDS, readPortParameters, resolveLinkRequiredCommPorts, resolveTemplateLinkPorts } from './template-defaults'

const ROOT_KEYS = [
  'schemaVersion',
  'scenario',
  'platforms',
  'links',
  'jammers',
  'sensors',
  'output',
  'informationDemand',
] as const
const SCENARIO_KEYS = ['id', 'name', 'description', 'startTime', 'duration', 'timeStep', 'environment'] as const
const ENVIRONMENT_KEYS = [
  'seaState',
  'rainRateMmPerHour',
  'multipathEnabled',
] as const
const RETIRED_ENVIRONMENT_KEYS = ['temperatureC', 'humidityPercent', 'rainLossDbPerKm', 'transmissionDistance'] as const
const OPTIONAL_ENVIRONMENT_KEYS = [...RETIRED_ENVIRONMENT_KEYS, 'simClockSpeed', 'rainCloudAttenuation',
  'cloudAltitudeMinM', 'cloudAltitudeMaxM', 'cloudWaterDensityGM3', 'seaPolygon',
  'rainEnabled', 'rainAltitudeLimitM', 'rainAttenuationDb', 'cloudEnabled', 'atmosphereEnabled', 'atmosphereModel', 'simplifiedAttenuationDbPerKm',
  'polarizationMismatchDb', 'pointingErrorDb', 'seaLowAltitudeThresholdM', 'seaPathOverSeaThresholdKm', 'seaModel',
  'seaPolarization', 'seaWaterTempC', 'seaSurfaceRoughnessM'] as const
const POLARIZATIONS = ['vertical', 'horizontal'] as const
/** natural_environment 数值字段：键、中文名、下限、上限（文档给出的取值范围）。 */
const NATURAL_ENVIRONMENT_NUMBERS = [
  ['rainAltitudeLimitM', '雨区顶部高度', 0, 30000],
  ['rainAttenuationDb', '固定雨衰兜底值', 0, Infinity],
  ['simplifiedAttenuationDbPerKm', '简化大气衰减率', 0, Infinity],
  ['polarizationMismatchDb', '极化失配损耗', 0, Infinity],
  ['pointingErrorDb', '指向误差损耗', 0, Infinity],
  ['seaLowAltitudeThresholdM', '贴海飞行高度阈值', 0, Infinity],
  ['seaPathOverSeaThresholdKm', '跨海距离阈值', 0, Infinity],
  ['seaWaterTempC', '海水温度', -2, 30],
  ['seaSurfaceRoughnessM', '海面高度标准差', 0, 5],
] as const
const LINK_CALC_KEYS = ['emergencyThreshold', 'warningThreshold', 'valueThresholdBer', 'jammingRangeKm', 'channelEncodingScheme'] as const
const GEO_POINT_KEYS = ['longitude', 'latitude'] as const
/** 海面区域至少需要 3 个顶点才能围成多边形；上限防止误操作生成过大的脚本参数。 */
export const SEA_POLYGON_LIMITS = { minPoints: 3, maxPoints: 64 } as const
const PLATFORM_KEYS = ['id', 'name', 'type', 'category', 'initialPosition', 'waypoints', 'linkIds', 'sensorIds', 'jammerIds'] as const
/** 已删除的平台字段（初始航向、节点通信范围）：旧数据中接受但不检查，由 dropRetiredScenarioFields 丢弃。 */
const RETIRED_PLATFORM_KEYS = ['heading', 'communicationRangeM'] as const
const OPTIONAL_PLATFORM_KEYS = ['satelliteType', 'faction', 'loiterWaypoints', 'returnPlan', ...RETIRED_PLATFORM_KEYS] as const
const LINK_KEYS = ['id', 'type', 'sourcePlatformId', 'targetPlatformId', 'frequency', 'bandwidth', 'txPower', 'antennaGain', 'modulation', 'berThreshold', 'dataRate', 'direction'] as const
/** 已删除的链路字段（链路级信道编码）：旧数据接受但不检查，由 dropRetiredScenarioFields 丢弃。 */
const RETIRED_LINK_KEYS = ['coding'] as const
const OPTIONAL_LINK_KEYS = ['enabled', 'inheritPortParameters', 'antennaGainCorrectionDb', 'antiJammingGainDb', 'spatialIsolationDb', 'relayPlatformId', 'band',
  'rxFrequency', 'rxBandwidth', 'txPolarization', 'rxPolarization', 'noiseFigureDb', 'eirpDbw', 'gtDbk', 'laser', 'parameterSource', 'forwardDataRate', 'reverseDataRate', ...RETIRED_LINK_KEYS] as const
const LASER_KEYS = ['txApertureDiameterM', 'rxApertureDiameterM', 'pulseWidthS', 'modulation'] as const
export const DATALINK_BANDS = ['C', 'L'] as const
const JAMMER_KEYS = ['id', 'platformId', 'type', 'defaultPower', 'frequency', 'bandwidth', 'detectionRange', 'jammingRange'] as const
const JAMMER_BAND_KEYS = ['frequency', 'bandwidth'] as const
const OPTIONAL_JAMMER_BAND_KEYS = ['mode', 'spotBandwidthMHz', 'sweepDutyCycle'] as const
const RETIRED_JAMMER_KEYS = ['autoDetect'] as const
const OPTIONAL_JAMMER_KEYS = ['weaponBands', 'radarFrequency', 'radarBandwidth', 'radarPower', 'noiseFigureDb', 'gtDbk', 'eirpDbw', 'antennaGainDbi', 'txLossDb', 'sweepDutyCycle', 'triggerTimeS', 'plannedStartFrame', 'plannedStopFrame', 'releaseRange', 'detectionMinimumRange', 'detectionDelayS', 'jammingDurationS', ...RETIRED_JAMMER_KEYS] as const
const SENSOR_KEYS = ['id', 'platformId', 'frequencyRange', 'detectionRange'] as const
const FREQUENCY_RANGE_KEYS = ['min', 'max'] as const
const OUTPUT_KEYS = ['directory', 'writeInterval', 'linkQualityEnabled', 'eventsEnabled', 'linkSwitchEnabled'] as const
const INFORMATION_DEMAND_KEYS = ['id', 'sourcePlatformId', 'destinationPlatformIds', 'informationType', 'volumeMb', 'frequencyHz', 'priority', 'maxLatencyMs', 'minDataRateMbps'] as const
const UI_EXTENSION_KEYS = ['jammers', 'sensors'] as const
const JAMMER_UI_EXTENSION_KEYS = ['jammerId', 'direction', 'enabled'] as const
const RETIRED_JAMMER_UI_EXTENSION_KEYS = ['duration'] as const
const OPTIONAL_JAMMER_UI_EXTENSION_KEYS = ['elevation', ...RETIRED_JAMMER_UI_EXTENSION_KEYS] as const
const SENSOR_UI_EXTENSION_KEYS = ['sensorId', 'type', 'direction', 'probability', 'enabled'] as const
const OPTIONAL_SENSOR_UI_EXTENSION_KEYS = ['esm'] as const
const NATIVE_ESM_KEYS = ['sensitivityDbw', 'detectionThresholdDb', 'dwellTimeS', 'revisitTimeS'] as const
const ANTENNA_GAIN_KEYS = ['tx', 'rx'] as const
const POSITION_KEYS = ['longitude', 'latitude', 'altitude'] as const
const WAYPOINT_KEYS = [...POSITION_KEYS, 'speed', 'arrivalTime'] as const
const OPTIONAL_WAYPOINT_KEYS = ['heading', 'acceleration'] as const
/**
 * 可配置普通航点的平台类型，与 2026-11-01 新模板一致：只有任务无人机和前出中继。
 * 机载干扰平台从初始位置直接进入盘旋，只配盘旋航点；后方通信车、指挥车、卫星、地面干扰站位置固定，只设初始位置。
 */
export const WAYPOINT_PLATFORM_TYPES = ['AIRBORNE_MISSION_CLUSTER', 'FORWARD_RELAY_NODE'] as const
export const BUSINESS_INFORMATION_NODE_TYPES = [
  'REAR_COMMAND_NODE',
  'FORWARD_RELAY_NODE',
  'GROUND_CLUSTER_COMMAND_NODE',
  'AIRBORNE_MISSION_CLUSTER',
] as const
export const SUPPORTING_ENTITY_TYPES = ['COMMUNICATION_SATELLITE', 'GROUND_JAMMER_DETECTION_STATION', 'AIRBORNE_JAMMER_PLATFORM'] as const
const PLATFORM_TYPES = [...BUSINESS_INFORMATION_NODE_TYPES, ...SUPPORTING_ENTITY_TYPES] as const
export const PLATFORM_TYPE_DOMAINS: Record<PlatformType, DeploymentDomain> = {
  REAR_COMMAND_NODE: 'ground',
  FORWARD_RELAY_NODE: 'air',
  GROUND_CLUSTER_COMMAND_NODE: 'ground',
  AIRBORNE_MISSION_CLUSTER: 'air',
  COMMUNICATION_SATELLITE: 'space',
  GROUND_JAMMER_DETECTION_STATION: 'ground',
  AIRBORNE_JAMMER_PLATFORM: 'air',
}
export const SATELLITE_TYPES = ['TIANTONG'] as const
/** 平台阵营枚举；缺省表示未显式配置，读取时按平台类型推断，不自动回写旧数据。 */
export const FACTIONS = ['BLUE', 'RED', 'NEUTRAL'] as const
/**
 * 业务信息节点的受保护容量上限。50 节点是验收基线而非硬边界；保留有限上限，
 * 让验收后的扩展配置在进入真实引擎压测前仍可被完整保存和校验。
 */
export const INFORMATION_NODE_LIMIT = 64
export const INFORMATION_NODE_TYPE_LIMITS = {
  REAR_COMMAND_NODE: 1,
  FORWARD_RELAY_NODE: 2,
  GROUND_CLUSTER_COMMAND_NODE: 1,
  AIRBORNE_MISSION_CLUSTER: 61,
} as const
const INFORMATION_NODE_TYPE_LABELS = {
  REAR_COMMAND_NODE: '公共服务平台后方节点',
  FORWARD_RELAY_NODE: '公共服务平台前出节点',
  GROUND_CLUSTER_COMMAND_NODE: '无人集群指挥车节点',
  AIRBORNE_MISSION_CLUSTER: '无人机集群',
} as const
const DEPLOYMENT_DOMAINS = ['ground', 'air', 'space'] as const
export const LINK_TYPES = ['SAT', 'MICROWAVE', 'DATALINK', 'LASER', 'FIBER'] as const
export const INFORMATION_TYPES = ['态势信息', '目标指令', '侦察信息', '状态信息'] as const
type InformationTypeName = (typeof INFORMATION_TYPES)[number]
/** 四类业务类型的既定方向：态势、目标指令为前向；侦察、状态为返向。写入校验与脚本生成共用。 */
export const INFORMATION_TYPE_DIRECTIONS: Readonly<Record<InformationTypeName, 'FORWARD' | 'REVERSE'>> = {
  '态势信息': 'FORWARD', '目标指令': 'FORWARD', '侦察信息': 'REVERSE', '状态信息': 'REVERSE',
}
const directionLabel = (direction: 'FORWARD' | 'REVERSE') => (direction === 'FORWARD' ? '前向' : '返向')
export const JAMMER_TYPES = ['BARRAGE', 'SPOT', 'SWEEP'] as const
export const LINK_MHZ_MINIMUM_STEP = 0.001
const MODULATIONS = ['BPSK', 'QPSK'] as const
const LINK_DIRECTIONS = ['FORWARD', 'REVERSE'] as const
const RFC3339_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/

export interface ScenarioInspection {
  result: ValidationResult
  identity?: ScenarioIdentity
  platforms?: Platform[]
  links?: Link[]
  jammers?: Jammer[]
  sensors?: Sensor[]
  output?: OutputConfig
  informationDemand?: InformationDemand[]
}

export interface ScenarioUiExtensionsInspection {
  result: ValidationResult
  jammers?: JammerUiExtension[]
  sensors?: SensorUiExtension[]
}

/**
 * 判断未知值是否是仅包含指定键的普通对象。
 * @param value 待校验的未知值。
 * @param keys 对象必须包含的键。
 * @param optionalKeys 兼容旧配置时允许省略的新增键，其他未知键仍拒绝。
 * @returns 值满足闭合对象形状时返回 `true`。
 * @remarks 纯校验函数，不修改输入值。
 */
function isClosedObject(value: unknown, keys: readonly string[], optionalKeys: readonly string[] = []): value is Record<string, unknown> {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && Object.keys(value).every((key) => keys.includes(key) || optionalKeys.includes(key))
    && keys.every((key) => Object.hasOwn(value, key))
}

/**
 * 原地删除场景中已下线的温湿度、雨衰、干扰自动检测、平台初始航向和阶段切换规则，
 * 以及热链已去掉的终点平台类型（endPlatformType），
 * 以及不可配置普通航点的平台上残留的航点（界面不显示这些航点），返回同一对象。
 * 通信卫星的初始位置同样不在界面显示，统一改为 GEO 定点。
 * 只处理结构正确的部分，结构错误留给 inspectScenarioConfig 报告。
 * @param config 从数据库、备份或请求中得到的场景配置。
 */
export function dropRetiredScenarioFields<T>(config: T): T {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return config
  const root = config as Record<string, unknown>
  const scenario = typeof root.scenario === 'object' && root.scenario !== null ? root.scenario as Record<string, unknown> : undefined
  const environment = scenario?.environment
  if (typeof environment === 'object' && environment !== null && !Array.isArray(environment)) {
    for (const key of RETIRED_ENVIRONMENT_KEYS) delete (environment as Record<string, unknown>)[key]
  }
  if (Array.isArray(root.jammers)) for (const jammer of root.jammers) {
    if (typeof jammer !== 'object' || jammer === null || Array.isArray(jammer)) continue
    for (const key of RETIRED_JAMMER_KEYS) delete jammer[key]
  }
  if (Array.isArray(root.links)) for (const link of root.links) {
    if (typeof link !== 'object' || link === null || Array.isArray(link)) continue
    const record = link as Record<string, unknown>
    for (const key of RETIRED_LINK_KEYS) delete record[key]
    const source = record.parameterSource
    if (typeof source === 'object' && source !== null && !Array.isArray(source)) {
      const fields = (source as { fields?: unknown }).fields
      if (Array.isArray(fields) && fields.includes('coding')) {
        const remaining = fields.filter(item => item !== 'coding')
        if (remaining.length > 0) (source as { fields: unknown[] }).fields = remaining
        else delete record.parameterSource
      }
    }
  }
  // 热链已去掉“终点平台类型”配置；旧数据里残留的 endPlatformType 与已下线的神通卫星开关/端口在读入/校验/保存前统一丢弃。
  const linkSettings = typeof root.linkSettings === 'object' && root.linkSettings !== null && !Array.isArray(root.linkSettings)
    ? root.linkSettings as Record<string, unknown> : undefined
  if (linkSettings !== undefined) {
    for (const key of RETIRED_LINK_SETTINGS_KEYS) delete linkSettings[key]
    const enabledSatellites = linkSettings.enabledSatellites
    if (typeof enabledSatellites === 'object' && enabledSatellites !== null && !Array.isArray(enabledSatellites)) {
      delete (enabledSatellites as Record<string, unknown>).SHENTONG
    }
  }
  const deviceParameters = typeof root.deviceParameters === 'object' && root.deviceParameters !== null && !Array.isArray(root.deviceParameters)
    ? root.deviceParameters as Record<string, unknown> : undefined
  if (deviceParameters !== undefined) {
    for (const section of ['ports', 'commPorts'] as const) {
      const map = deviceParameters[section]
      if (typeof map === 'object' && map !== null && !Array.isArray(map)) {
        delete (map as Record<string, unknown>).SHEN_TONG_SAT
      }
    }
  }
  const hotLinks = linkSettings !== undefined && typeof linkSettings.hotLinks === 'object' && linkSettings.hotLinks !== null && !Array.isArray(linkSettings.hotLinks)
    ? linkSettings.hotLinks as Record<string, unknown> : undefined
  if (hotLinks !== undefined) delete hotLinks.endPlatformType
  const platforms = typeof config === 'object' && config !== null ? (config as { platforms?: unknown }).platforms : undefined
  if (!Array.isArray(platforms)) return config
  for (const platform of platforms) {
    if (typeof platform !== 'object' || platform === null) continue
    for (const key of RETIRED_PLATFORM_KEYS) delete (platform as Record<string, unknown>)[key]
    if ((platform as { type?: unknown }).type === 'COMMUNICATION_SATELLITE') {
      const position = (platform as { initialPosition?: unknown }).initialPosition
      if (typeof position === 'object' && position !== null && !Array.isArray(position)) Object.assign(position, SATELLITE_GEO_POSITION)
    }
    const waypoints = (platform as { waypoints?: unknown }).waypoints
    if (!Array.isArray(waypoints)) continue
    const type = (platform as { type?: unknown }).type
    if (typeof type === 'string' && type in PLATFORM_TYPE_DOMAINS && !(WAYPOINT_PLATFORM_TYPES as readonly string[]).includes(type)) {
      waypoints.length = 0
      continue
    }
  }
  return config
}

/** 原地删除旧场景界面扩展中的干扰持续时间；交互页的运行命令不受影响。 */
export function dropRetiredUiExtensionFields<T>(uiExtensions: T): T {
  const jammers = typeof uiExtensions === 'object' && uiExtensions !== null ? (uiExtensions as { jammers?: unknown }).jammers : undefined
  if (Array.isArray(jammers)) for (const jammer of jammers) {
    if (typeof jammer !== 'object' || jammer === null || Array.isArray(jammer)) continue
    for (const key of RETIRED_JAMMER_UI_EXTENSION_KEYS) delete jammer[key]
  }
  return uiExtensions
}

/**
 * 场景/模板 JSON 导入迁移：原地移除已下线的神通卫星平台，并清理引用该平台的链路、传感器、干扰机与信息需求。
 * 保留天通卫星及其他节点；未包含神通卫星时不产生副作用。
 */
export function dropRetiredShentongPlatforms<T>(config: T, uiExtensions?: unknown): T {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return config
  const root = config as Record<string, unknown>
  if (!Array.isArray(root.platforms)) return config
  const removedPlatformIds = new Set<string>()
  const keptPlatforms: unknown[] = []
  let removedAny = false
  for (const platform of root.platforms) {
    if (typeof platform === 'object' && platform !== null && !Array.isArray(platform)
      && (platform as { type?: unknown }).type === 'COMMUNICATION_SATELLITE'
      && (platform as { satelliteType?: unknown }).satelliteType === 'SHENTONG') {
      removedAny = true
      const id = (platform as { id?: unknown }).id
      if (typeof id === 'string' && id.trim() !== '') removedPlatformIds.add(id)
      continue
    }
    keptPlatforms.push(platform)
  }
  if (!removedAny) return config
  root.platforms = keptPlatforms
  if (removedPlatformIds.size === 0) return config

  const removedLinkIds = new Set<string>()
  if (Array.isArray(root.links)) {
    root.links = root.links.filter(link => {
      if (typeof link !== 'object' || link === null || Array.isArray(link)) return true
      const record = link as { id?: unknown; sourcePlatformId?: unknown; targetPlatformId?: unknown; relayPlatformId?: unknown }
      const referencesRemoved = (typeof record.sourcePlatformId === 'string' && removedPlatformIds.has(record.sourcePlatformId))
        || (typeof record.targetPlatformId === 'string' && removedPlatformIds.has(record.targetPlatformId))
        || (typeof record.relayPlatformId === 'string' && removedPlatformIds.has(record.relayPlatformId))
      if (!referencesRemoved) return true
      if (typeof record.id === 'string' && record.id.trim() !== '') removedLinkIds.add(record.id)
      return false
    })
  }

  const hotLinks = (root.linkSettings as { hotLinks?: unknown } | undefined)?.hotLinks
  if (removedLinkIds.size && isClosedObject(hotLinks, ['forward', 'reverse'], ['forwardParams', 'reverseParams'])) {
    for (const direction of ['forward', 'reverse'] as const) {
      const chains = hotLinks[direction]
      const paramsKey = direction === 'forward' ? 'forwardParams' : 'reverseParams'
      const params = hotLinks[paramsKey]
      if (Array.isArray(chains)) {
        const keptIndices: number[] = []
        // 热链是完整路径，只删掉其中一跳会改变路径含义。
        hotLinks[direction] = chains.filter((chain, index) => {
          const keep = !Array.isArray(chain) || !chain.every(id => typeof id === 'string') || !chain.some(id => removedLinkIds.has(id))
          if (keep) keptIndices.push(index)
          return keep
        })
        if (Array.isArray(params)) {
          const nextParams = keptIndices.map(index => params[index] ?? null)
          while (nextParams.length > 0 && nextParams[nextParams.length - 1] === null) nextParams.pop()
          if (nextParams.some(item => item !== null)) hotLinks[paramsKey] = nextParams
          else delete hotLinks[paramsKey]
        }
      }
    }
  }

  const removedSensorIds = new Set<string>()
  if (Array.isArray(root.sensors)) {
    root.sensors = root.sensors.filter(sensor => {
      if (typeof sensor !== 'object' || sensor === null || Array.isArray(sensor)) return true
      const record = sensor as { id?: unknown; platformId?: unknown }
      if (typeof record.platformId !== 'string' || !removedPlatformIds.has(record.platformId)) return true
      if (typeof record.id === 'string' && record.id.trim() !== '') removedSensorIds.add(record.id)
      return false
    })
  }

  const removedJammerIds = new Set<string>()
  if (Array.isArray(root.jammers)) {
    root.jammers = root.jammers.filter(jammer => {
      if (typeof jammer !== 'object' || jammer === null || Array.isArray(jammer)) return true
      const record = jammer as { id?: unknown; platformId?: unknown }
      if (typeof record.platformId !== 'string' || !removedPlatformIds.has(record.platformId)) return true
      if (typeof record.id === 'string' && record.id.trim() !== '') removedJammerIds.add(record.id)
      return false
    })
  }

  if (removedLinkIds.size > 0 || removedSensorIds.size > 0 || removedJammerIds.size > 0) {
    for (const platform of keptPlatforms) {
      if (typeof platform !== 'object' || platform === null || Array.isArray(platform)) continue
      const record = platform as Record<string, unknown>
      if (removedLinkIds.size > 0 && Array.isArray(record.linkIds)) {
        record.linkIds = record.linkIds.filter(id => typeof id !== 'string' || !removedLinkIds.has(id))
      }
      if (removedSensorIds.size > 0 && Array.isArray(record.sensorIds)) {
        record.sensorIds = record.sensorIds.filter(id => typeof id !== 'string' || !removedSensorIds.has(id))
      }
      if (removedJammerIds.size > 0 && Array.isArray(record.jammerIds)) {
        record.jammerIds = record.jammerIds.filter(id => typeof id !== 'string' || !removedJammerIds.has(id))
      }
    }
  }

  if (Array.isArray(root.informationDemand)) {
    root.informationDemand = root.informationDemand.filter(demand => {
      if (typeof demand !== 'object' || demand === null || Array.isArray(demand)) return true
      const record = demand as Record<string, unknown>
      if (typeof record.linkId === 'string' && removedLinkIds.has(record.linkId)) return false
      if (typeof record.sourcePlatformId === 'string' && removedPlatformIds.has(record.sourcePlatformId)) return false
      if (Array.isArray(record.destinationPlatformIds)) {
        const hadDestinations = record.destinationPlatformIds.length > 0
        record.destinationPlatformIds = record.destinationPlatformIds.filter(id => typeof id !== 'string' || !removedPlatformIds.has(id))
        if (hadDestinations && (record.destinationPlatformIds as unknown[]).length === 0) return false
      }
      if (removedLinkIds.size > 0 && Array.isArray(record.assignedLinkIds)) {
        record.assignedLinkIds = record.assignedLinkIds.filter(id => typeof id !== 'string' || !removedLinkIds.has(id))
      }
      return true
    })
  }

  if (typeof uiExtensions === 'object' && uiExtensions !== null && !Array.isArray(uiExtensions)) {
    const ext = uiExtensions as Record<string, unknown>
    if (removedJammerIds.size > 0 && Array.isArray(ext.jammers)) {
      ext.jammers = ext.jammers.filter(item => typeof item !== 'object' || item === null || Array.isArray(item)
        || typeof (item as { jammerId?: unknown }).jammerId !== 'string'
        || !removedJammerIds.has((item as { jammerId: string }).jammerId))
    }
    if (removedSensorIds.size > 0 && Array.isArray(ext.sensors)) {
      ext.sensors = ext.sensors.filter(item => typeof item !== 'object' || item === null || Array.isArray(item)
        || typeof (item as { sensorId?: unknown }).sensorId !== 'string'
        || !removedSensorIds.has((item as { sensorId: string }).sensorId))
    }
  }

  return config
}

/** 只用于旧数据读取/导入：原地补回必填运动字段，不改已有值，不在保存入口调用。 */
export function restoreRequiredMotionFields(config: unknown, uiExtensions?: unknown): void {
  const root = config as { scenario?: { duration?: unknown }; platforms?: unknown }
  if (typeof root === 'object' && root !== null && Array.isArray(root.platforms)) {
    for (const platform of root.platforms) {
      if (typeof platform !== 'object' || platform === null || !Array.isArray(platform.waypoints)) continue
      let previous = platform.initialPosition
      let previousTime = 0
      const restored = new Set<number>()
      platform.waypoints.forEach((point: unknown, index: number) => {
        if (typeof point !== 'object' || point === null || Array.isArray(point)) return
        const waypoint = point as Record<string, unknown>
        if (!Object.hasOwn(waypoint, 'arrivalTime') && previous
          && isFiniteNumber(previous.longitude, -180, 180) && isFiniteNumber(previous.latitude, -90, 90)
          && isFiniteNumber(waypoint.longitude, -180, 180) && isFiniteNumber(waypoint.latitude, -90, 90)
          && isFiniteNumber(waypoint.speed, Number.MIN_VALUE)) {
          waypoint.arrivalTime = previousTime + Math.max(1, metersBetween(previous, {
            longitude: waypoint.longitude, latitude: waypoint.latitude,
          }) / waypoint.speed)
          restored.add(index)
        }
        if (isFiniteNumber(waypoint.arrivalTime, 0)) previousTime = waypoint.arrivalTime
        previous = waypoint
      })
      // 从末点向前为缺失值预留 1 秒；无法容纳时留给写入校验，绝不改写已有时刻。
      let nextTime = isFiniteNumber(root.scenario?.duration, 0) ? root.scenario.duration + 1 : Infinity
      for (let index = platform.waypoints.length - 1; index >= 0; index -= 1) {
        const waypoint = platform.waypoints[index]
        if (typeof waypoint !== 'object' || waypoint === null || !isFiniteNumber(waypoint.arrivalTime, 0)) continue
        if (restored.has(index) && nextTime >= 1) waypoint.arrivalTime = Math.min(waypoint.arrivalTime, nextTime - 1)
        nextTime = waypoint.arrivalTime
      }
    }
  }
  const extensions = uiExtensions as { jammers?: unknown }
  if (typeof extensions === 'object' && extensions !== null && Array.isArray(extensions.jammers)) {
    for (const jammer of extensions.jammers) {
      if (typeof jammer === 'object' && jammer !== null && !Array.isArray(jammer) && !Object.hasOwn(jammer, 'direction')) jammer.direction = 0
    }
  }
}

/** 存储读取和备份校验共用：原地清理已下线字段，再补缺失必填字段；不写回存储。 */
export function normalizeStoredScenario<C, U>(config: C, uiExtensions?: U): { config: C; uiExtensions: U | undefined } {
  dropRetiredScenarioFields(config)
  if (uiExtensions !== undefined) dropRetiredUiExtensionFields(uiExtensions)
  restoreRequiredMotionFields(config, uiExtensions)
  return { config, uiExtensions }
}

/**
 * 判断未知值是否是有限数值且满足给定范围。
 * @param value 待校验的未知值。
 * @param minimum 可选最小值。
 * @param maximum 可选最大值。
 * @returns 数值有效且位于范围内时返回 `true`。
 * @remarks 纯校验函数，不进行单位换算或状态修改。
 */
function isFiniteNumber(value: unknown, minimum = -Infinity, maximum = Infinity): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0
}

/**
 * 按公历规则校验 RFC 3339 时间戳。
 * @param value 待校验的时间文本。
 * @returns 文本格式和日历日期均有效时返回 `true`。
 * @remarks 纯算术校验，不读取系统时间。
 */
export function isRfc3339DateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = RFC3339_DATE_TIME.exec(value)
  if (match === null) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12) return false
  const leapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= monthLengths[month - 1]!
}

/**
 * 追加一个中文字段校验错误。
 * @param errors 当前错误集合。
 * @param code 稳定错误代码。
 * @param message 面向用户的中文提示。
 * @param fieldPath 对应场景合同字段路径。
 * @returns 无返回值。
 * @remarks 仅向传入数组追加一项错误。
 */
function addError(errors: ValidationIssue[], code: string, message: string, fieldPath: string): void {
  errors.push({ severity: 'ERROR', code, message, fieldPath })
}

export type JsonTextParseResult =
  | { valid: true; value: unknown }
  | { valid: false; issue: ValidationIssue }

function jsonTextLocationAtOffset(text: string, offset: number): { line: number; column: number } {
  const boundedOffset = Math.min(Math.max(offset, 0), text.length)
  const prefix = text.slice(0, boundedOffset)
  return {
    line: prefix.split('\n').length,
    // String offsets and JSON parser "position" values are both UTF-16 code-unit based.
    column: boundedOffset - prefix.lastIndexOf('\n'),
  }
}

function jsonSyntaxIssueAt(line: number, column: number): ValidationIssue {
  return {
    severity: 'ERROR',
    code: 'JSON_SYNTAX_ERROR',
    message: `第 ${line} 行，第 ${column} 列 JSON 语法不正确。`,
    fieldPath: `$[${line}:${column}]`,
  }
}

/**
 * 解析 JSON 并把宿主返回的字符偏移转换为稳定的一基行列位置。
 * @remarks 不同浏览器的 SyntaxError 文案不一致；无法取得偏移时仍返回根路径，
 * 但不会伪造某个字段位置。
 */
export function parseJsonText(text: string): JsonTextParseResult {
  try {
    return { valid: true, value: JSON.parse(text) as unknown }
  } catch (error) {
    const detail = error instanceof Error ? error.message : ''
    // Firefox reports an already-calculated line/column; retain it instead of
    // reverse-engineering a byte offset from its localized message.
    const hostLocation = /(?:\bat\s+)?\bline\s+(\d+)\s+column\s+(\d+)\b/i.exec(detail)
    if (hostLocation !== null) return { valid: false, issue: jsonSyntaxIssueAt(Number(hostLocation[1]), Number(hostLocation[2])) }

    const position = /(?:position|at)\s+(\d+)/i.exec(detail)?.[1]
    if (position !== undefined) {
      const location = jsonTextLocationAtOffset(text, Number(position))
      return { valid: false, issue: jsonSyntaxIssueAt(location.line, location.column) }
    }

    // V8 omits an offset for EOF. Text length is the only exact position in
    // that case, including trailing whitespace and CRLF line endings.
    if (/unexpected end of (?:json )?input|unexpected end of data/i.test(detail)) {
      const location = jsonTextLocationAtOffset(text, text.length)
      return { valid: false, issue: jsonSyntaxIssueAt(location.line, location.column) }
    }

    const unexpectedToken = /^Unexpected token '([^\r\n])',/u.exec(detail)?.[1]
    if (unexpectedToken !== undefined) {
      const offset = text.indexOf(unexpectedToken)
      if (offset >= 0 && offset === text.lastIndexOf(unexpectedToken)) {
        const location = jsonTextLocationAtOffset(text, offset)
        return { valid: false, issue: jsonSyntaxIssueAt(location.line, location.column) }
      }
      return { valid: false, issue: { severity: 'ERROR', code: 'JSON_SYNTAX_ERROR',
        message: `JSON 语法不正确，遇到意外字符 ${JSON.stringify(unexpectedToken)}。`, fieldPath: '$' } }
    }
    return { valid: false, issue: { severity: 'ERROR', code: 'JSON_SYNTAX_ERROR', message: 'JSON 语法不正确，解析器未返回可定位的位置。', fieldPath: '$' } }
  }
}

/**
 * 判断节点是否计入业务信息节点容量。
 * @param type 节点类型。
 * @returns 属于文档规定的四类业务信息节点时返回 `true`。
 * @remarks 纯分类判断，不修改场景数据。
 */
export function isBusinessInformationNodeType(type: unknown): boolean {
  return typeof type === 'string' && (BUSINESS_INFORMATION_NODE_TYPES as readonly string[]).includes(type)
}

/**
 * 读取集合中可用于引用校验的字符串 ID。
 * @param value 待读取的配置集合。
 * @returns 集合内合法字符串 ID 的集合。
 * @remarks 忽略形状错误的条目；各集合自身的完整校验负责报告具体字段错误。
 */
function collectIds(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.flatMap((item) => (
    typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string'
      ? [(item as { id: string }).id]
      : []
  )))
}

/**
 * 校验平台关联 ID 数组的类型、唯一性和引用闭合性。
 * @param value 待校验的关联 ID 数组。
 * @param knownIds 对应目标集合中的有效 ID。
 * @param fieldPath 当前关联字段路径。
 * @param errors 接收中文字段错误的集合。
 * @returns 无返回值。
 * @remarks 只追加校验错误，不修改关联数组。
 */
function inspectReferenceIds(
  value: unknown,
  knownIds: ReadonlySet<string>,
  ownedIds: ReadonlySet<string>,
  fieldPath: string,
  errors: ValidationIssue[],
): void {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || id.trim() === '')) {
    addError(errors, 'REFERENCE_LIST_INVALID', '关联 ID 必须是非空字符串数组。', fieldPath)
    return
  }
  if (new Set(value).size !== value.length) addError(errors, 'REFERENCE_DUPLICATED', '关联 ID 不允许重复。', fieldPath)
  if (value.some((id) => !knownIds.has(id))) addError(errors, 'REFERENCE_NOT_FOUND', '关联 ID 必须引用当前场景中存在的对象。', fieldPath)
  if (value.some((id) => knownIds.has(id) && !ownedIds.has(id))) {
    addError(errors, 'REFERENCE_OWNERSHIP_MISMATCH', '关联对象不属于当前节点。', fieldPath)
  }
}

/** 读取归属于指定平台的关联对象 ID。 */
function collectOwnedIds(items: unknown, platformId: string, fields: readonly string[]): Set<string> {
  if (!Array.isArray(items)) return new Set()
  return collectIds(items.filter((item) => (
    typeof item === 'object'
    && item !== null
    && fields.some((field) => (item as Record<string, unknown>)[field] === platformId)
  )))
}

export function waypointSpeedError(value: unknown): string {
  return isFiniteNumber(value, 1) ? '' : '航点速度必填且必须至少为 1 m/s；固定节点请删除航点，仅设置初始位置。'
}

/**
 * 校验初始位置或航点坐标。
 * @param value 待校验的位置对象。
 * @param fieldPath 当前对象路径。
 * @param waypoint 是否同时校验航点速度和到达时间。
 * @param errors 接收中文字段错误的集合。
 * @returns 无返回值。
 * @remarks 只追加校验错误，不修改坐标或单位。
 */
function inspectPosition(value: unknown, fieldPath: string, waypoint: boolean, errors: ValidationIssue[], mode: 'read' | 'write' = 'read'): void {
  if (!isClosedObject(value, waypoint ? WAYPOINT_KEYS.filter(key => key !== 'arrivalTime') : POSITION_KEYS, waypoint ? [...OPTIONAL_WAYPOINT_KEYS, 'arrivalTime'] : [])) {
    addError(errors, 'POSITION_SHAPE_INVALID', waypoint ? '航点结构不正确。' : '初始位置结构不正确。', fieldPath)
    return
  }
  if (!isFiniteNumber(value.longitude, -180, 180)) addError(errors, 'LONGITUDE_INVALID', '经度必须在 -180 至 180 之间。', `${fieldPath}.longitude`)
  if (!isFiniteNumber(value.latitude, -90, 90)) addError(errors, 'LATITUDE_INVALID', '纬度必须在 -90 至 90 之间。', `${fieldPath}.latitude`)
  if (!isFiniteNumber(value.altitude, 0)) addError(errors, 'ALTITUDE_INVALID', '高度不能小于 0。', `${fieldPath}.altitude`)
  if (waypoint) {
    if (mode === 'write') {
      const message = waypointSpeedError(value.speed)
      if (message) addError(errors, 'SPEED_INVALID', message, `${fieldPath}.speed`)
    } else if (!isFiniteNumber(value.speed, 0)) addError(errors, 'SPEED_INVALID', '速度不能小于 0。', `${fieldPath}.speed`)
    if (!isFiniteNumber(value.arrivalTime, 0)) addError(errors, 'ARRIVAL_TIME_INVALID', '到达时间必填且不能小于 0。', `${fieldPath}.arrivalTime`)
    if (Object.hasOwn(value, 'heading') && !isFiniteNumber(value.heading, 0, 360)) addError(errors, 'WAYPOINT_HEADING_INVALID', '航点航向必须在 0 至 360 度之间。', `${fieldPath}.heading`)
    if (Object.hasOwn(value, 'acceleration') && !isFiniteNumber(value.acceleration)) addError(errors, 'WAYPOINT_ACCELERATION_INVALID', '航点加速度必须为有限数值。', `${fieldPath}.acceleration`)
  }
}

/**
 * 校验一条信息链路的完整参数和平台端点。
 * @param value 待校验的链路对象。
 * @param index 链路在场景集合中的位置。
 * @param platformIds 当前场景中存在的平台 ID。
 * @param errors 接收中文字段错误的集合。
 * @returns 无返回值。
 * @remarks 只追加校验错误，不修改链路或平台关联数组。
 */
function inspectLink(value: unknown, index: number, platformIds: ReadonlySet<string>, errors: ValidationIssue[], mode: 'read' | 'write'): void {
  const path = `links[${index}]`
  if (!isClosedObject(value, LINK_KEYS, OPTIONAL_LINK_KEYS)) {
    addError(errors, 'LINK_SHAPE_INVALID', '链路结构不正确。', path)
    return
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') addError(errors, 'LINK_ID_INVALID', '链路 ID 为必填项。', `${path}.id`)
  if (Object.hasOwn(value, 'enabled') && typeof value.enabled !== 'boolean') addError(errors, 'LINK_ENABLED_INVALID', '链路启用状态必须为布尔值。', `${path}.enabled`)
  if (Object.hasOwn(value, 'inheritPortParameters') && (value.inheritPortParameters !== true || value.type === 'LASER')) {
    addError(errors, 'LINK_PORT_INHERITANCE_INVALID', '仅非激光链路可启用平台端口参数继承。', `${path}.inheritPortParameters`)
  }
  if (Object.hasOwn(value, 'parameterSource') && !isLinkParameterSource(value.parameterSource)) {
    addError(errors, 'LINK_PARAMETER_SOURCE_INVALID', '链路参数来源结构不正确。', `${path}.parameterSource`)
  }
  if (typeof value.type !== 'string' || !(LINK_TYPES as readonly string[]).includes(value.type)) addError(errors, 'LINK_TYPE_INVALID', '链路类型不正确。', `${path}.type`)
  if (Object.hasOwn(value, 'laser')) {
    if (value.type !== 'LASER') addError(errors, 'LASER_TYPE_INVALID', '光学参数仅用于激光链路。', `${path}.laser`)
    if (!isClosedObject(value.laser, LASER_KEYS)) {
      addError(errors, 'LASER_PARAMETERS_INVALID', '请填写完整的激光光学口径、脉宽和光调制方式。', `${path}.laser`)
    } else {
      for (const [key, label] of [['txApertureDiameterM', '发射光学口径（m）'], ['rxApertureDiameterM', '接收光学口径（m）'], ['pulseWidthS', '激光脉宽（s）']] as const) {
        if (!isPositiveFiniteNumber(value.laser[key])) addError(errors, 'LASER_PARAMETER_INVALID', `${label}必须为大于 0 的有限数值。`, `${path}.laser.${key}`)
      }
      if (value.laser.modulation !== LASER_LINK_MODULATION) addError(errors, 'LASER_MODULATION_INVALID', '激光调制方式请选择 OOK。', `${path}.laser.modulation`)
    }
  }
  if (mode === 'write' && value.type === 'LASER' && value.enabled !== false) {
    if (!isPositiveFiniteNumber(value.txPower)) addError(errors, 'LASER_POWER_INVALID', '激光光功率必须大于 0 W。', `${path}.txPower`)
    if (!isPositiveFiniteNumber(value.dataRate)) addError(errors, 'LASER_RATE_INVALID', '激光链路介质传输速率必须大于 0 Mbit/s。', `${path}.dataRate`)
  }
  if (typeof value.sourcePlatformId !== 'string' || !platformIds.has(value.sourcePlatformId)) addError(errors, 'LINK_SOURCE_INVALID', '链路发送端必须引用当前节点。', `${path}.sourcePlatformId`)
  if (typeof value.targetPlatformId !== 'string' || !platformIds.has(value.targetPlatformId)) addError(errors, 'LINK_TARGET_INVALID', '链路接收端必须引用当前节点。', `${path}.targetPlatformId`)
  if (typeof value.sourcePlatformId === 'string' && value.sourcePlatformId === value.targetPlatformId) addError(errors, 'LINK_ENDPOINT_DUPLICATED', '链路发送端和接收端不能相同。', `${path}.targetPlatformId`)
  if (!isPositiveFiniteNumber(value.frequency)) addError(errors, 'LINK_FREQUENCY_INVALID', '链路频率必须大于 0 MHz。', `${path}.frequency`)
  if (!isPositiveFiniteNumber(value.bandwidth)) addError(errors, 'LINK_BANDWIDTH_INVALID', '链路带宽必须大于 0 MHz。', `${path}.bandwidth`)
  if (!isFiniteNumber(value.txPower, 0)) addError(errors, 'LINK_POWER_INVALID', '链路发射功率不能小于 0 W。', `${path}.txPower`)
  if (!isClosedObject(value.antennaGain, ANTENNA_GAIN_KEYS)) {
    addError(errors, 'ANTENNA_GAIN_INVALID', '收发天线增益结构不正确。', `${path}.antennaGain`)
  } else {
    if (!isFiniteNumber(value.antennaGain.tx)) addError(errors, 'TX_ANTENNA_GAIN_INVALID', '发射天线增益必须是有效数值。', `${path}.antennaGain.tx`)
    if (!isFiniteNumber(value.antennaGain.rx)) addError(errors, 'RX_ANTENNA_GAIN_INVALID', '接收天线增益必须是有效数值。', `${path}.antennaGain.rx`)
  }
  if (typeof value.modulation !== 'string' || !(MODULATIONS as readonly string[]).includes(value.modulation)) addError(errors, 'MODULATION_INVALID', '调制方式不正确。', `${path}.modulation`)
  if (!isFiniteNumber(value.berThreshold, 0, 1)) addError(errors, 'BER_THRESHOLD_INVALID', '误码率阈值必须在 0 至 1 之间。', `${path}.berThreshold`)
  if (!isFiniteNumber(value.dataRate, 0)) addError(errors, 'DATA_RATE_INVALID', '数据速率不能小于 0 Mbit/s。', `${path}.dataRate`)
  const validLinkType = typeof value.type === 'string' && (LINK_TYPES as readonly string[]).includes(value.type) ? value.type as Link['type'] : undefined
  const linkBand = value.band === 'L' ? 'L' : 'C'
  const linkTypePrefix: Record<Link['type'], string> = {
    SAT: '卫星',
    MICROWAVE: '微波',
    DATALINK: `${linkBand} 波段数传`,
    LASER: '激光',
    FIBER: '光纤',
  }
  for (const [key, direction, label] of [['forwardDataRate', 'FORWARD', '前向数据速率'], ['reverseDataRate', 'REVERSE', '返向数据速率']] as const) {
    if (!Object.hasOwn(value, key)) continue
    if (!isPositiveFiniteNumber(value[key])) {
      addError(errors, 'DIRECTIONAL_DATA_RATE_INVALID', `${label}必须大于 0 Mbit/s。`, `${path}.${key}`)
      continue
    }
    if (validLinkType !== undefined) {
      const bounds = directionalDataRateBounds(validLinkType, direction, linkBand)
      if (!isFiniteNumber(value[key], bounds.min, bounds.max)) {
        const code = validLinkType === 'SAT'
          ? (direction === 'FORWARD' ? 'SAT_FORWARD_RATE_INVALID' : 'SAT_REVERSE_RATE_INVALID')
          : 'DIRECTIONAL_DATA_RATE_OUT_OF_RANGE'
        addError(
          errors,
          code,
          `${linkTypePrefix[validLinkType]}${direction === 'FORWARD' ? '前向' : '返向'}速率必须在 ${bounds.min}～${bounds.max} Mbit/s。`,
          `${path}.${key}`,
        )
      }
    }
  }
  if (typeof value.direction !== 'string' || !(LINK_DIRECTIONS as readonly string[]).includes(value.direction)) addError(errors, 'LINK_DIRECTION_INVALID', '链路方向不正确。', `${path}.direction`)
  for (const [key, label, minimum] of [
    ['antennaGainCorrectionDb', '天线增益修正值', -Infinity],
    ['antiJammingGainDb', '波形抗干扰增益', 0],
    ['spatialIsolationDb', '空域隔离量', 0],
    ['eirpDbw', 'EIRP', -Infinity],
    ['gtDbk', '接收 G/T', -Infinity],
  ] as const) {
    if (Object.hasOwn(value, key) && !isFiniteNumber(value[key], minimum)) {
      addError(errors, 'LINK_GAIN_INVALID', `${label}必须为${minimum === 0 ? '非负' : ''}有限数值。`, `${path}.${key}`)
    }
  }
  if (Object.hasOwn(value, 'relayPlatformId') && value.relayPlatformId !== null) {
    const relayAllowed = value.type === 'SAT' || value.type === 'MICROWAVE' || value.type === 'DATALINK'
    if (!relayAllowed || typeof value.relayPlatformId !== 'string' || !platformIds.has(value.relayPlatformId)) {
      addError(errors, 'LINK_RELAY_INVALID', '中继仅可用于卫星/微波/数传链路，且必须引用场景中已有平台。', `${path}.relayPlatformId`)
    }
  }
  if (Object.hasOwn(value, 'band') && (value.type !== 'DATALINK' || !(DATALINK_BANDS as readonly unknown[]).includes(value.band))) {
    addError(errors, 'LINK_BAND_INVALID', '波段仅用于数传链路，请选择 C 或 L 波段。', `${path}.band`)
  }
  for (const [key, label] of [['rxFrequency', '接收频率'], ['rxBandwidth', '接收带宽']] as const) {
    if (Object.hasOwn(value, key) && !isPositiveFiniteNumber(value[key])) addError(errors, 'LINK_RX_INVALID', `${label}必须大于 0 MHz。`, `${path}.${key}`)
  }
  for (const [key, label] of [['txPolarization', '发射极化'], ['rxPolarization', '接收极化']] as const) {
    if (Object.hasOwn(value, key) && !(POLARIZATIONS as readonly unknown[]).includes(value[key])) addError(errors, 'LINK_POLARIZATION_INVALID', `${label}请选择垂直或水平极化。`, `${path}.${key}`)
  }
  if (Object.hasOwn(value, 'noiseFigureDb') && !isFiniteNumber(value.noiseFigureDb, 0, 100)) {
    addError(errors, 'LINK_NOISE_FIGURE_INVALID', '接收机噪声系数必须在 0～100 dB 之间。', `${path}.noiseFigureDb`)
  }
}

/**
 * 校验卫星开关和切换策略，同时兼容历史类型开关的结构校验。
 * @param value 未受信任的链路设置。
 * @param platforms 未受信任的节点集合，用于核对卫星类型。
 * @param errors 接收错误的数组；错误路径用于页面定位。
 * @returns 热链中是否已显式配置业务。
 */
function inspectLinkSettings(value: unknown, platforms: unknown, errors: ValidationIssue[], mode: 'read' | 'write',
  links: unknown = []): boolean {
  if (!isClosedObject(value, ['enabledSatellites', 'switchCooldownS'], ['messageIntervalS', 'enabledTypes', ...RETIRED_LINK_SETTINGS_KEYS, 'linkCalc', 'hotLinks', 'switchStableChecks', 'switchConsistencyCheck', 'minimumGxbDb', 'maximumBer', 'minimumGxbImprovementDb', 'minimumBerImprovementFactor', 'switchCooldownFrames', 'minimumSpatialIsolationDb', 'minimumReceivedPowerDbm', 'failureGxbDb', 'failureBer'])) {
    addError(errors, 'LINK_SETTINGS_INVALID', '链路启停与切换策略结构不正确。', 'linkSettings')
    return false
  }
  if (Object.hasOwn(value, 'enabledTypes')) {
    const keys = mode === 'read' && typeof value.enabledTypes === 'object' && value.enabledTypes !== null && !Object.hasOwn(value.enabledTypes, 'FIBER')
      ? LINK_TYPES.filter(type => type !== 'FIBER') : LINK_TYPES
    if (!isClosedObject(value.enabledTypes, keys)) {
      addError(errors, 'LINK_SWITCHES_INVALID', '历史链路类型开关格式不正确，请修正导入配置。', 'linkSettings.enabledTypes')
    } else for (const type of keys) {
      if (typeof value.enabledTypes[type] !== 'boolean') addError(errors, 'LINK_SWITCH_INVALID', '历史链路类型开关必须为布尔值，请修正导入配置。', `linkSettings.enabledTypes.${type}`)
    }
  }
  // 旧草稿可能仍带神通开关；保存时会移除，预校验只检查现用的天通开关。
  if (!isClosedObject(value.enabledSatellites, SATELLITE_TYPES, ['SHENTONG'])) {
    addError(errors, 'SATELLITE_SWITCHES_INVALID', '必须配置天通卫星启用开关。', 'linkSettings.enabledSatellites')
  } else for (const type of SATELLITE_TYPES) {
    const path = `linkSettings.enabledSatellites.${type}`
    if (typeof value.enabledSatellites[type] !== 'boolean') addError(errors, 'SATELLITE_SWITCH_INVALID', '卫星启用开关必须为布尔值。', path)
    else if (value.enabledSatellites[type] && Array.isArray(platforms) && !platforms.some((p) => (
      typeof p === 'object' && p !== null && p.type === 'COMMUNICATION_SATELLITE' && p.satelliteType === type
    ))) addError(errors, 'SATELLITE_NOT_CONFIGURED', '请先在节点配置中配置天通卫星。', path)
  }
  if (!isFiniteNumber(value.switchCooldownS, 0)) addError(errors, 'LINK_COOLDOWN_INVALID', '防乒乓滞回时间必须为非负有限秒数。', 'linkSettings.switchCooldownS')
  if (Object.hasOwn(value, 'switchStableChecks') && !(Number.isInteger(value.switchStableChecks) && isFiniteNumber(value.switchStableChecks, 1, 100))) {
    addError(errors, 'LINK_STABLE_CHECKS_INVALID', '连续稳定检查次数必须为 1～100 的整数。', 'linkSettings.switchStableChecks')
  }
  if (Object.hasOwn(value, 'switchConsistencyCheck') && typeof value.switchConsistencyCheck !== 'boolean') {
    addError(errors, 'LINK_CONSISTENCY_CHECK_INVALID', '选路一致性校验开关必须为布尔值。', 'linkSettings.switchConsistencyCheck')
  }
  for (const [key, label, minimum, maximum, integer] of [
    ['minimumGxbDb', '最小 GXB', -Infinity, Infinity, false],
    ['maximumBer', '可用性误码率上限', 0, 1, false],
    ['minimumGxbImprovementDb', '最小 GXB 改善值', 0, Infinity, false],
    ['minimumBerImprovementFactor', '最小误码率改善倍数', 1, Infinity, false],
    ['switchCooldownFrames', '切换冷却帧数', 0, Infinity, true],
    ['minimumSpatialIsolationDb', '最小空域隔离量', 0, Infinity, false],
    ['minimumReceivedPowerDbm', '最小接收功率', -Infinity, Infinity, false],
    ['failureGxbDb', '失效 GXB 门限', -Infinity, Infinity, false],
    ['failureBer', '误码率失效上限', 0, 1, false],
  ] as const) {
    if (Object.hasOwn(value, key) && (!isFiniteNumber(value[key], minimum, maximum) || (integer && !Number.isSafeInteger(value[key])))) {
      addError(errors, 'LINK_DECISION_SETTING_INVALID', `${label}取值不正确。`, `linkSettings.${key}`)
    }
  }
  const effectiveMinimumGxb = Object.hasOwn(value, 'minimumGxbDb') ? value.minimumGxbDb : 6
  const effectiveMaximumBer = Object.hasOwn(value, 'maximumBer') ? value.maximumBer : 1e-5
  if (Object.hasOwn(value, 'failureGxbDb') && isFiniteNumber(value.failureGxbDb) && isFiniteNumber(effectiveMinimumGxb)
    && value.failureGxbDb > effectiveMinimumGxb) {
    addError(errors, 'FAILURE_GXB_THRESHOLD_INVALID', '失效 GXB 门限不能高于可用 GXB 门限。', 'linkSettings.failureGxbDb')
  }
  if (Object.hasOwn(value, 'failureBer') && isFiniteNumber(value.failureBer, 0, 1) && isFiniteNumber(effectiveMaximumBer, 0, 1)
    && value.failureBer < effectiveMaximumBer) {
    addError(errors, 'FAILURE_BER_THRESHOLD_INVALID', '误码率失效上限不能低于可用性误码率上限。', 'linkSettings.failureBer')
  }
  if (Object.hasOwn(value, 'messageIntervalS') && !isPositiveFiniteNumber(value.messageIntervalS)) addError(errors, 'MESSAGE_INTERVAL_INVALID', '业务发送周期必须大于 0 秒。', 'linkSettings.messageIntervalS')
  if (Object.hasOwn(value, 'linkCalc')) inspectLinkCalc(value.linkCalc, errors)
  return Object.hasOwn(value, 'hotLinks') && inspectHotLinks(value.hotLinks, links, errors)
}

/** 校验热链路径与业务参数，并返回是否有已配置的业务类型。 */
function inspectHotLinks(value: unknown, links: unknown, errors: ValidationIssue[]): boolean {
  if (!isClosedObject(value, ['forward', 'reverse'], ['forwardParams', 'reverseParams'])) {
    addError(errors, 'HOT_LINKS_INVALID', '热链配置结构不正确。', 'linkSettings.hotLinks')
    return false
  }
  let hasTraffic = false
  const knownLinks = Array.isArray(links) ? links.filter((link): link is Link => typeof link === 'object' && link !== null) : []
  for (const [key, direction, paramsKey] of [['forward', 'FORWARD', 'forwardParams'], ['reverse', 'REVERSE', 'reverseParams']] as const) {
    const chains = value[key]
    if (!Array.isArray(chains) || chains.some(chain => !Array.isArray(chain) || chain.some(id => typeof id !== 'string'))) {
      addError(errors, 'HOT_LINKS_INVALID', '热链须为链路编号列表。', `linkSettings.hotLinks.${key}`)
      continue
    }
    chains.forEach((chain: string[], index) => {
      const reason = hotLinkChainError(chain, knownLinks, direction)
      if (reason !== null) addError(errors, 'HOT_LINK_CHAIN_INVALID', reason, `linkSettings.hotLinks.${key}[${index}]`)
    })
    if (Object.hasOwn(value, paramsKey) && value[paramsKey] !== undefined) {
      const params = value[paramsKey]
      if (!Array.isArray(params) || params.length > chains.length) {
        addError(errors, 'HOT_LINKS_INVALID', '热链参数列表结构不正确。', `linkSettings.hotLinks.${paramsKey}`)
        continue
      }
      params.forEach((entry: unknown, index) => {
        if (entry === null || entry === undefined) return
        if (!isClosedObject(entry, [], ['traffics', 'trafficTypes', 'dataVolumeBits', 'rateBps', 'rateMbps', 'transFrequencyHz'])) {
          addError(errors, 'HOT_LINKS_INVALID', '热链参数项结构不正确。', `linkSettings.hotLinks.${paramsKey}[${index}]`)
          return
        }
        const allowedTypes = direction === 'FORWARD'
          ? new Set(['kForwardSituation', 'kForwardTarget'])
          : new Set(['kReturnReconVideo', 'kReturnReconStatus'])
        const typeMessage = direction === 'FORWARD' ? '前向热链业务类型仅支持态势信息或目标指令。' : '返向热链业务类型仅支持侦察信息或状态信息。'
        if (Object.hasOwn(entry, 'traffics') && entry.traffics !== undefined) {
          if (!Array.isArray(entry.traffics) || entry.traffics.length === 0) {
            addError(errors, 'HOT_LINK_TRAFFIC_TYPE_INVALID', '热链业务列表至少需要 1 项。', `linkSettings.hotLinks.${paramsKey}[${index}].traffics`)
          } else {
            const seenTypes = new Set<string>()
            entry.traffics.forEach((item: unknown, itemIndex) => {
              const itemPath = `linkSettings.hotLinks.${paramsKey}[${index}].traffics[${itemIndex}]`
              if (!isClosedObject(item, ['trafficType'], ['dataVolumeBits', 'transFrequencyHz', 'rateBps'])) {
                addError(errors, 'HOT_LINKS_INVALID', '热链业务项结构不正确。', itemPath)
                return
              }
              if (typeof item.trafficType !== 'string' || !allowedTypes.has(item.trafficType)) {
                addError(errors, 'HOT_LINK_TRAFFIC_TYPE_INVALID', typeMessage, `${itemPath}.trafficType`)
              } else if (seenTypes.has(item.trafficType)) {
                addError(errors, 'HOT_LINK_TRAFFIC_TYPE_DUPLICATED', '同一条热链内不能配置重复的业务类型。', `${itemPath}.trafficType`)
              } else {
                seenTypes.add(item.trafficType)
                hasTraffic = true
              }
              if (Object.hasOwn(item, 'dataVolumeBits') && item.dataVolumeBits !== undefined && (!isFiniteNumber(item.dataVolumeBits, 0) || item.dataVolumeBits <= 0)) {
                addError(errors, 'HOT_LINK_DATA_VOLUME_INVALID', '热链数据量必须大于 0 bit。', `${itemPath}.dataVolumeBits`)
              }
              if (Object.hasOwn(item, 'transFrequencyHz') && item.transFrequencyHz !== undefined && (!isFiniteNumber(item.transFrequencyHz, 0) || item.transFrequencyHz <= 0)) {
                addError(errors, 'HOT_LINK_FREQUENCY_INVALID', '热链传输频次必须大于 0 次/秒。', `${itemPath}.transFrequencyHz`)
              }
              if (Object.hasOwn(item, 'rateBps') && item.rateBps !== undefined && (!isFiniteNumber(item.rateBps, 0) || item.rateBps <= 0)) {
                addError(errors, 'HOT_LINK_RATE_INVALID', '热链速率必须大于 0 bit/s。', `${itemPath}.rateBps`)
              }
            })
          }
        }
        if (Object.hasOwn(entry, 'trafficTypes') && entry.trafficTypes !== undefined) {
          const validTypes = Array.isArray(entry.trafficTypes)
            && entry.trafficTypes.length > 0
            && entry.trafficTypes.every(item => typeof item === 'string' && allowedTypes.has(item))
            && new Set(entry.trafficTypes).size === entry.trafficTypes.length
          if (validTypes) hasTraffic = true
          else {
            addError(
              errors,
              'HOT_LINK_TRAFFIC_TYPE_INVALID',
              typeMessage,
              `linkSettings.hotLinks.${paramsKey}[${index}].trafficTypes`,
            )
          }
        }
        if (Object.hasOwn(entry, 'dataVolumeBits') && entry.dataVolumeBits !== undefined && (!isFiniteNumber(entry.dataVolumeBits, 0) || entry.dataVolumeBits <= 0)) {
          addError(errors, 'HOT_LINK_DATA_VOLUME_INVALID', '热链数据量必须大于 0 bit。', `linkSettings.hotLinks.${paramsKey}[${index}].dataVolumeBits`)
        }
        if (Object.hasOwn(entry, 'rateBps') && entry.rateBps !== undefined && (!isFiniteNumber(entry.rateBps, 0) || entry.rateBps <= 0)) {
          addError(errors, 'HOT_LINK_RATE_INVALID', '热链速率必须大于 0 bit/s。', `linkSettings.hotLinks.${paramsKey}[${index}].rateBps`)
        }
        if (Object.hasOwn(entry, 'rateMbps') && entry.rateMbps !== undefined && (!isFiniteNumber(entry.rateMbps, 0) || entry.rateMbps <= 0)) {
          addError(errors, 'HOT_LINK_RATE_INVALID', '热链速率必须大于 0 Mbit/s。', `linkSettings.hotLinks.${paramsKey}[${index}].rateMbps`)
        }
        if (Object.hasOwn(entry, 'transFrequencyHz') && entry.transFrequencyHz !== undefined && (!isFiniteNumber(entry.transFrequencyHz, 0) || entry.transFrequencyHz <= 0)) {
          addError(errors, 'HOT_LINK_FREQUENCY_INVALID', '热链传输频次必须大于 0 次/秒。', `linkSettings.hotLinks.${paramsKey}[${index}].transFrequencyHz`)
        }
      })
    }
  }
  return hasTraffic
}

/** 校验 link_calc 全局阈值、干扰圈半径、信道编码与链路最大传输距离。 */
function inspectLinkCalc(value: unknown, errors: ValidationIssue[]): void {
  if (!isClosedObject(value, LINK_CALC_KEYS, ['updateIntervalS', 'trafficDistance'])) {
    addError(errors, 'LINK_CALC_INVALID', '链路计算阈值结构不正确。', 'linkSettings.linkCalc')
    return
  }
  for (const [key, label] of [['emergencyThreshold', '紧急阈值'], ['warningThreshold', '告警阈值'], ['valueThresholdBer', '质量阈值']] as const) {
    if (!isFiniteNumber(value[key], 0, 1) || value[key] === 0) addError(errors, 'LINK_CALC_THRESHOLD_INVALID', `${label}必须是大于 0、不大于 1 的误码率。`, `linkSettings.linkCalc.${key}`)
  }
  if (isFiniteNumber(value.emergencyThreshold, 0, 1) && value.emergencyThreshold > 0
    && isFiniteNumber(value.warningThreshold, 0, 1) && value.warningThreshold > 0
    && value.warningThreshold > value.emergencyThreshold) {
    addError(errors, 'LINK_CALC_THRESHOLD_INVALID', '告警阈值不能高于紧急阈值。', 'linkSettings.linkCalc.warningThreshold')
  }
  if (isFiniteNumber(value.warningThreshold, 0, 1) && value.warningThreshold > 0
    && isFiniteNumber(value.valueThresholdBer, 0, 1) && value.valueThresholdBer > 0
    && value.valueThresholdBer > value.warningThreshold) {
    addError(errors, 'LINK_CALC_THRESHOLD_INVALID', '质量阈值不能高于告警阈值。', 'linkSettings.linkCalc.valueThresholdBer')
  }
  if (!isFiniteNumber(value.jammingRangeKm, JAMMING_RANGE_KM.min, JAMMING_RANGE_KM.max)) {
    addError(errors, 'LINK_CALC_JAMMING_RANGE_INVALID', `干扰圈半径必须在 ${JAMMING_RANGE_KM.min}～${JAMMING_RANGE_KM.max} km 之间。`, 'linkSettings.linkCalc.jammingRangeKm')
  }
  if (Object.hasOwn(value, 'updateIntervalS') && !isPositiveFiniteNumber(value.updateIntervalS)) addError(errors, 'LINK_CALC_INTERVAL_INVALID', '链路计算更新周期必须大于 0 秒。', 'linkSettings.linkCalc.updateIntervalS')
  if (!CHANNEL_ENCODING_OPTIONS.some(option => option.value === value.channelEncodingScheme)) {
    addError(errors, 'LINK_CALC_ENCODING_INVALID', '信道编码请选择 -1、0、5.0、6.5、3.5 或 8.0。', 'linkSettings.linkCalc.channelEncodingScheme')
  }
  if (Object.hasOwn(value, 'trafficDistance') && value.trafficDistance !== undefined) {
    const td = value.trafficDistance
    if (!isClosedObject(td, [], TRAFFIC_DISTANCE_KEYS)) {
      addError(errors, 'LINK_CALC_DISTANCE_INVALID', '链路最大传输距离结构不正确。', 'linkSettings.linkCalc.trafficDistance')
    } else {
      for (const field of TRAFFIC_DISTANCE_FIELDS) {
        if (Object.hasOwn(td, field.key) && !isPositiveFiniteNumber(td[field.key])) {
          addError(errors, 'LINK_CALC_DISTANCE_INVALID', `${field.label.replace('（km）', '')}最大传输距离必须大于 0 km。`, `linkSettings.linkCalc.trafficDistance.${field.key}`)
        }
      }
    }
  }
}

/**
 * 校验一台干扰设备的完整参数和归属平台。
 * @param value 待校验的干扰设备对象。
 * @param index 干扰设备在场景集合中的位置。
 * @param platformIds 当前场景中存在的平台 ID。
 * @param errors 接收中文字段错误的集合。
 * @returns 无返回值。
 * @remarks 只追加校验错误，不修改干扰设备或平台关联数组。
 */
function inspectTemplateRoutePoints(value: unknown, fieldPath: string, errors: ValidationIssue[], mode: 'read' | 'write'): boolean {
  if (!Array.isArray(value) || value.length === 0) {
    addError(errors, 'TEMPLATE_ROUTE_INVALID', '模板路线至少需要一个位置点。', fieldPath)
    return false
  }
  value.forEach((point, index) => {
    const path = `${fieldPath}[${index}]`
    if (!isClosedObject(point, [...POSITION_KEYS, 'speed'])) {
      addError(errors, 'TEMPLATE_ROUTE_POINT_INVALID', '模板路线点必须包含经度、纬度、高度和速度。', path)
      return
    }
    if (!isFiniteNumber(point.longitude, -180, 180)) addError(errors, 'LONGITUDE_INVALID', '经度必须在 -180 至 180 之间。', `${path}.longitude`)
    if (!isFiniteNumber(point.latitude, -90, 90)) addError(errors, 'LATITUDE_INVALID', '纬度必须在 -90 至 90 之间。', `${path}.latitude`)
    if (!isFiniteNumber(point.altitude, 0)) addError(errors, 'ALTITUDE_INVALID', '高度不能小于 0。', `${path}.altitude`)
    if (mode === 'write' ? !isFiniteNumber(point.speed, 1) : !isPositiveFiniteNumber(point.speed)) {
      addError(errors, 'TEMPLATE_ROUTE_SPEED_INVALID', mode === 'write' ? '模板路线点速度必须至少为 1 m/s。' : '模板路线点速度必须大于 0 m/s。', `${path}.speed`)
    }
  })
  return true
}

function inspectTemplatePlatformRoutes(value: Record<string, unknown>, index: number, duration: number, errors: ValidationIssue[], mode: 'read' | 'write'): void {
  const path = `platforms[${index}]`
  const loiterSupported = value.type === 'AIRBORNE_MISSION_CLUSTER' || value.type === 'FORWARD_RELAY_NODE' || value.type === 'AIRBORNE_JAMMER_PLATFORM'
  const returnSupported = value.type === 'AIRBORNE_MISSION_CLUSTER' || value.type === 'FORWARD_RELAY_NODE'
  if (Object.hasOwn(value, 'loiterWaypoints')) {
    if (!loiterSupported) addError(errors, 'LOITER_NOT_APPLICABLE', '盘旋路线仅支持任务无人机、前出中继或机载干扰平台。', `${path}.loiterWaypoints`)
    else {
      const loiter = value.loiterWaypoints
      const valid = inspectTemplateRoutePoints(loiter, `${path}.loiterWaypoints`, errors, mode)
      if (valid && Array.isArray(loiter)) {
        if (loiter.length < 2) addError(errors, 'LOITER_POINT_COUNT_INVALID', '盘旋路线至少需要两个位置点。', `${path}.loiterWaypoints`)
        const approach = Array.isArray(value.waypoints) ? value.waypoints : []
        const previous = approach.length > 0 ? approach.at(-1) : value.initialPosition
        const first: unknown = loiter[0]
        if (mode === 'write' && isClosedObject(first, [...POSITION_KEYS, 'speed'])
          && isClosedObject(previous, POSITION_KEYS, ['speed', 'arrivalTime', ...OPTIONAL_WAYPOINT_KEYS])
          && POSITION_KEYS.every(key => isFiniteNumber(first[key]) && previous[key] === first[key])) {
          const previousLabel = approach.length > 0 ? '普通航线末点' : '初始位置'
          addError(errors, 'LOITER_ENTRY_COINCIDENT', `节点 ${value.id} 的盘旋首点与${previousLabel}重合，请调整盘旋首点。`, `${path}.loiterWaypoints[0].longitude`)
        }
      }
    }
  }
  if (Object.hasOwn(value, 'returnPlan')) {
    if (!returnSupported) {
      addError(errors, 'RETURN_NOT_APPLICABLE', '返航计划仅支持任务无人机或前出中继。', `${path}.returnPlan`)
    } else if (!isClosedObject(value.returnPlan, ['timeS', 'waypoints'])) {
      addError(errors, 'RETURN_PLAN_INVALID', '返航计划必须包含返航时刻和航点。', `${path}.returnPlan`)
    } else {
      if (!isPositiveFiniteNumber(value.returnPlan.timeS) || (isPositiveFiniteNumber(duration) && value.returnPlan.timeS >= duration)) {
        addError(errors, 'RETURN_TIME_INVALID', '返航时刻必须大于 0 且早于仿真结束时刻。', `${path}.returnPlan.timeS`)
      }
      inspectTemplateRoutePoints(value.returnPlan.waypoints, `${path}.returnPlan.waypoints`, errors, mode)
    }
  }
}

function inspectDeviceParameters(value: unknown, errors: ValidationIssue[], mode: 'read' | 'write'): void {
  if (!isClosedObject(value, [], ['ports', 'commPorts', 'antennaGains'])) {
    addError(errors, 'DEVICE_PARAMETERS_INVALID', '通信设备参数结构不正确。', 'deviceParameters')
    return
  }
  if (Object.hasOwn(value, 'ports')) {
    if (value.ports === null || typeof value.ports !== 'object' || Array.isArray(value.ports)) {
      addError(errors, 'DEVICE_PORTS_INVALID', '通信端口参数必须为对象。', 'deviceParameters.ports')
    } else for (const [platformType, ports] of Object.entries(value.ports)) {
      if (mode === 'read' && platformType === 'SHEN_TONG_SAT') continue
      const platformPath = `deviceParameters.ports.${platformType}`
      if (!(TEMPLATE_PLATFORM_TYPES as readonly string[]).includes(platformType) || ports === null || typeof ports !== 'object' || Array.isArray(ports)) {
        addError(errors, 'DEVICE_PORTS_INVALID', '通信平台类型或端口参数不正确。', platformPath)
        continue
      }
      for (const [portName, parameters] of Object.entries(ports)) {
        const path = `${platformPath}.${portName}`
        if (readPortParameters({ deviceParameters: undefined }, platformType as (typeof TEMPLATE_PLATFORM_TYPES)[number], portName) === undefined) {
          addError(errors, 'DEVICE_PORT_UNKNOWN', '该平台类型不包含指定通信端口。', path)
          continue
        }
        if (!isClosedObject(parameters, ['txFrequency', 'txBandwidth', 'txPower', 'rxFrequency', 'rxBandwidth', 'noiseFigureDb', 'transferRate'], ['parameterSource', 'eirpDbw', 'gtDbk'])) {
          addError(errors, 'DEVICE_PORT_INVALID', '通信端口参数结构不正确。', path)
          continue
        }
        for (const [key, label] of [['txFrequency', '发射频率'], ['txBandwidth', '发射带宽'], ['txPower', '发射功率'], ['rxFrequency', '接收频率'], ['rxBandwidth', '接收带宽'], ['transferRate', '传输速率']] as const) {
          if (!isPositiveFiniteNumber(parameters[key])) addError(errors, 'DEVICE_PORT_VALUE_INVALID', `${label}必须大于 0。`, `${path}.${key}`)
        }
        if (!isFiniteNumber(parameters.noiseFigureDb, 0)) addError(errors, 'DEVICE_PORT_VALUE_INVALID', '接收机噪声系数必须为非负有限数值。', `${path}.noiseFigureDb`)
        for (const [key, label] of [['eirpDbw', 'EIRP'], ['gtDbk', 'G/T']] as const) {
          if (Object.hasOwn(parameters, key) && !isFiniteNumber(parameters[key])) addError(errors, 'DEVICE_PORT_VALUE_INVALID', `${label}必须为有限数值。`, `${path}.${key}`)
        }
        if (Object.hasOwn(parameters, 'parameterSource')) {
          if (!isLinkParameterSource(parameters.parameterSource)) addError(errors, 'DEVICE_PORT_SOURCE_INVALID', '通信端口参数来源结构不正确。', `${path}.parameterSource`)
          else if (parameters.parameterSource.fields.some(field => !(TEMPLATE_PORT_PARAMETER_SOURCE_FIELDS as readonly string[]).includes(field))) {
            addError(errors, 'DEVICE_PORT_SOURCE_FIELD_INVALID', '通信端口来源只能引用频率、带宽、功率、接收参数、速率或噪声系数。', `${path}.parameterSource.fields`)
          } else if (parameters.parameterSource.entryKey !== undefined) {
            addError(errors, 'DEVICE_PORT_SOURCE_ENTRY_INVALID', '通信端口来源不支持枚举条目。', `${path}.parameterSource.entryKey`)
          }
        }
      }
    }
  }
  if (Object.hasOwn(value, 'commPorts')) {
    const commPorts = value.commPorts
    if (commPorts === null || typeof commPorts !== 'object' || Array.isArray(commPorts)) {
      addError(errors, 'DEVICE_COMM_PORTS_INVALID', '通信端口清单必须为对象。', 'deviceParameters.commPorts')
    } else for (const [platformType, ports] of Object.entries(commPorts)) {
      if (mode === 'read' && platformType === 'SHEN_TONG_SAT') continue
      const platformPath = `deviceParameters.commPorts.${platformType}`
      if (!(TEMPLATE_PLATFORM_TYPES as readonly string[]).includes(platformType) || ports === null || typeof ports !== 'object' || Array.isArray(ports)) {
        addError(errors, 'DEVICE_COMM_PORTS_INVALID', '通信平台类型或端口清单不正确。', platformPath)
        continue
      }
      const templatePorts = TEMPLATE_COMM_PORT_META[platformType as (typeof TEMPLATE_PLATFORM_TYPES)[number]]
      for (const [portName, definition] of Object.entries(ports)) {
        const path = `${platformPath}.${portName}`
        const expected = templatePorts[portName]
        if (expected === undefined) {
          addError(errors, 'DEVICE_COMM_PORT_UNKNOWN', '该平台类型不包含指定的模板通信端口。', path)
          continue
        }
        if (!isClosedObject(definition, ['deviceType', 'network'], [])) {
          addError(errors, 'DEVICE_COMM_PORT_INVALID', '通信端口定义结构不正确。', path)
          continue
        }
        const portDefinition = definition as { deviceType?: unknown; network?: unknown }
        if (portDefinition.deviceType !== expected.deviceType) {
          addError(errors, 'DEVICE_COMM_PORT_DEVICE_INVALID', `端口设备类型必须为 ${expected.deviceType}。`, `${path}.deviceType`)
        }
        if (portDefinition.network !== expected.network) {
          addError(errors, 'DEVICE_COMM_PORT_NETWORK_INVALID', `端口网络必须为 ${expected.network}。`, `${path}.network`)
        }
      }
    }
  }
  if (Object.hasOwn(value, 'antennaGains')) {
    if (value.antennaGains === null || typeof value.antennaGains !== 'object' || Array.isArray(value.antennaGains)) {
      addError(errors, 'ANTENNA_GAINS_INVALID', '天线增益必须为对象。', 'deviceParameters.antennaGains')
    } else for (const [name, gain] of Object.entries(value.antennaGains)) {
      if (!(TEMPLATE_ANTENNA_NAMES as readonly string[]).includes(name)) {
        addError(errors, 'ANTENNA_GAIN_INVALID', '天线类型不正确。', `deviceParameters.antennaGains.${name}`)
      } else if (!isFiniteNumber(gain)) {
        addError(errors, 'ANTENNA_GAIN_INVALID', '天线峰值增益必须为有限数值。', `deviceParameters.antennaGains.${name}`)
      }
    }
  }
}

function inspectJammer(value: unknown, index: number, platformIds: ReadonlySet<string>, errors: ValidationIssue[], warnings: ValidationIssue[], mode: 'read' | 'write', duration: number, jammerPlatformIds: ReadonlySet<string>, enabledLinkFrequencies: ReadonlySet<number>): void {
  const path = `jammers[${index}]`
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && !Object.hasOwn(value, 'jammingRange')) {
    addError(errors, 'JAMMER_JAMMING_RANGE_INVALID', '缺少必填的干扰范围 jammingRange，不支持该旧格式，请使用新版场景数据。', `${path}.jammingRange`)
    return
  }
  if (!isClosedObject(value, JAMMER_KEYS, OPTIONAL_JAMMER_KEYS)) {
    addError(errors, 'JAMMER_SHAPE_INVALID', '干扰设备结构不正确。', path)
    return
  }
  for (const key of ['radarFrequency', 'radarBandwidth', 'radarPower', 'noiseFigureDb', 'gtDbk', 'eirpDbw', 'antennaGainDbi', 'txLossDb', 'sweepDutyCycle'] as const) {
    if (!Object.hasOwn(value, key)) continue
    const positive = key === 'radarBandwidth' || key === 'radarPower' || key === 'sweepDutyCycle'
    if (!(positive ? isPositiveFiniteNumber(value[key]) : isFiniteNumber(value[key])) || (key === 'sweepDutyCycle' && (value[key] as number) > 1)) {
      addError(errors, 'JAMMER_CALC_PARAMETER_INVALID', `${key}须为${positive ? '大于 0 的' : ''}有限数值${key === 'sweepDutyCycle' ? '，且不超过 1' : ''}。`, `${path}.${key}`)
    }
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') addError(errors, 'JAMMER_ID_INVALID', '干扰设备 ID 为必填项。', `${path}.id`)
  if (typeof value.platformId !== 'string' || !platformIds.has(value.platformId)) addError(errors, 'JAMMER_PLATFORM_INVALID', '干扰设备必须归属于当前节点。', `${path}.platformId`)
  else if (mode === 'write' && !jammerPlatformIds.has(value.platformId)) addError(errors, 'JAMMER_PLATFORM_TYPE_INVALID', '请选择地面干扰站或机载干扰平台作为所属干扰节点。', `${path}.platformId`)
  if (typeof value.type !== 'string' || !(JAMMER_TYPES as readonly string[]).includes(value.type)) addError(errors, 'JAMMER_TYPE_INVALID', '干扰设备类型不正确。', `${path}.type`)
  if (mode === 'write' ? !isPositiveFiniteNumber(value.defaultPower) : !isFiniteNumber(value.defaultPower, 0)) {
    addError(errors, 'JAMMER_POWER_INVALID', mode === 'write' ? '干扰功率必须大于 0 W。' : '干扰功率不能小于 0 W。', `${path}.defaultPower`)
  } else if (mode === 'write' && (value.defaultPower as number) > JAMMER_MAX_POWER_WATTS) {
    addError(errors, 'JAMMER_POWER_INVALID', `干扰功率不能超过 ${JAMMER_MAX_POWER_WATTS} W（${JAMMER_MAX_POWER_DBW} dBW）。`, `${path}.defaultPower`)
  }
  if (!isPositiveFiniteNumber(value.frequency)) addError(errors, 'JAMMER_FREQUENCY_INVALID', '干扰频率必须大于 0 MHz。', `${path}.frequency`)
  if (!isPositiveFiniteNumber(value.bandwidth)) addError(errors, 'JAMMER_BANDWIDTH_INVALID', '干扰带宽必须大于 0 MHz。', `${path}.bandwidth`)
  let band0SpotChecked = false
  if (Object.hasOwn(value, 'weaponBands')) {
    if (!Array.isArray(value.weaponBands) || value.weaponBands.length === 0) {
      addError(errors, 'JAMMER_WEAPON_BANDS_INVALID', '干扰频段至少保留 1 组。', `${path}.weaponBands`)
    } else {
      value.weaponBands.forEach((band, bandIndex) => {
        const bandPath = `${path}.weaponBands[${bandIndex}]`
        if (!isClosedObject(band, JAMMER_BAND_KEYS, OPTIONAL_JAMMER_BAND_KEYS)) {
          addError(errors, 'JAMMER_WEAPON_BAND_INVALID', '干扰频段结构不正确。', bandPath)
          return
        }
        if (!isPositiveFiniteNumber(band.frequency)) addError(errors, 'JAMMER_FREQUENCY_INVALID', '干扰频率必须大于 0 MHz。', `${bandPath}.frequency`)
        if (!isPositiveFiniteNumber(band.bandwidth)) addError(errors, 'JAMMER_BANDWIDTH_INVALID', '干扰带宽必须大于 0 MHz。', `${bandPath}.bandwidth`)
        if (Object.hasOwn(band, 'mode') && (typeof band.mode !== 'string' || !(JAMMER_TYPES as readonly string[]).includes(band.mode))) {
          addError(errors, 'JAMMER_TYPE_INVALID', '干扰设备类型不正确。', `${bandPath}.mode`)
        }
        const effectiveMode = typeof band.mode === 'string' && (JAMMER_TYPES as readonly string[]).includes(band.mode) ? band.mode : value.type
        if (Object.hasOwn(band, 'spotBandwidthMHz')) {
          const validSpot = effectiveMode === 'SPOT'
            ? isPositiveFiniteNumber(band.spotBandwidthMHz)
            : isFiniteNumber(band.spotBandwidthMHz, 0)
          if (!validSpot) {
            addError(errors, 'JAMMER_SPOT_BANDWIDTH_INVALID', effectiveMode === 'SPOT' ? '瞄准带宽必须大于 0 MHz。' : '瞄准带宽必须为非负有限数值。', `${bandPath}.spotBandwidthMHz`)
          }
        }
        if (Object.hasOwn(band, 'sweepDutyCycle')) {
          const validDuty = effectiveMode === 'SWEEP'
            ? isPositiveFiniteNumber(band.sweepDutyCycle) && (band.sweepDutyCycle as number) <= 1
            : isFiniteNumber(band.sweepDutyCycle, 0, 1)
          if (!validDuty) {
            addError(errors, 'JAMMER_CALC_PARAMETER_INVALID', effectiveMode === 'SWEEP' ? '扫频占空比须大于 0 且不超过 1。' : '扫频占空比须在 0～1 之间。', `${bandPath}.sweepDutyCycle`)
          }
        }
        if (bandIndex === 0) band0SpotChecked = true
        if (effectiveMode === 'SPOT' && isPositiveFiniteNumber(band.frequency) && !enabledLinkFrequencies.has(band.frequency)) {
          warnings.push({
            severity: 'WARNING',
            code: 'JAMMER_SPOT_FREQUENCY_UNMATCHED',
            message: bandIndex === 0 ? '瞄准式干扰中心频率未对准任何链路工作频率。' : `瞄准式干扰第 ${bandIndex + 1} 组中心频率未对准任何链路工作频率。`,
            fieldPath: bandIndex === 0 ? `${path}.frequency` : `${bandPath}.frequency`,
          })
        }
      })
    }
  }
  if (!band0SpotChecked && value.type === 'SPOT' && isPositiveFiniteNumber(value.frequency) && !enabledLinkFrequencies.has(value.frequency)) {
    warnings.push({ severity: 'WARNING', code: 'JAMMER_SPOT_FREQUENCY_UNMATCHED', message: '瞄准式干扰中心频率未对准任何链路工作频率。', fieldPath: `${path}.frequency` })
  }
  if (!isFiniteNumber(value.detectionRange, 0)) addError(errors, 'JAMMER_RANGE_INVALID', '探测范围不能小于 0 m。', `${path}.detectionRange`)
  else if (mode === 'write' && !isFiniteNumber(value.detectionRange, JAMMER_RANGE_METERS.min, JAMMER_RANGE_METERS.max)) addError(errors, 'JAMMER_RANGE_INVALID', '干扰探测范围必须在 1～100 km 之间。', `${path}.detectionRange`)
  if (!isFiniteNumber(value.jammingRange, 0)) addError(errors, 'JAMMER_JAMMING_RANGE_INVALID', '干扰范围不能小于 0 m。', `${path}.jammingRange`)
  else if (mode === 'write' && !isFiniteNumber(value.jammingRange, 0, JAMMER_RANGE_METERS.max)) addError(errors, 'JAMMER_JAMMING_RANGE_INVALID', '干扰范围必须在 0～100 km 之间，0 表示不触发。', `${path}.jammingRange`)
  else if (isFiniteNumber(value.detectionRange, 0) && value.jammingRange > value.detectionRange) {
    warnings.push({ severity: 'WARNING', code: 'JAMMER_RANGE_ORDER', message: '干扰范围大于探测范围；自动探测仍先按探测范围发现目标，仅在干扰范围内启停干扰。', fieldPath: `${path}.jammingRange` })
  }
  if (Object.hasOwn(value, 'releaseRange')) {
    if (!isFiniteNumber(value.releaseRange, 0, JAMMER_RANGE_METERS.max)) addError(errors, 'JAMMER_RELEASE_RANGE_INVALID', '释放范围必须在 0～100 km 之间。', `${path}.releaseRange`)
    else if (isFiniteNumber(value.jammingRange, 0) && value.releaseRange < value.jammingRange) addError(errors, 'JAMMER_RELEASE_RANGE_INVALID', '释放范围不能小于干扰范围。', `${path}.releaseRange`)
  }
  if (Object.hasOwn(value, 'detectionMinimumRange')) {
    if (!isFiniteNumber(value.detectionMinimumRange, 0)) addError(errors, 'JAMMER_DETECTION_MINIMUM_RANGE_INVALID', '最小探测距离必须为非负有限数值。', `${path}.detectionMinimumRange`)
    else if (isFiniteNumber(value.detectionRange, 0) && value.detectionMinimumRange >= value.detectionRange) addError(errors, 'JAMMER_DETECTION_MINIMUM_RANGE_INVALID', '最小探测距离必须小于探测范围。', `${path}.detectionMinimumRange`)
  }
  for (const [field, label] of [['detectionDelayS', '干扰延迟'], ['jammingDurationS', '干扰持续时长']] as const) {
    if (Object.hasOwn(value, field) && (!isFiniteNumber(value[field], 0, isPositiveFiniteNumber(duration) ? duration : Infinity)
      || (field === 'jammingDurationS' && value[field] === 0))) {
      addError(errors, 'JAMMER_TIMING_INVALID', `${label}须${field === 'jammingDurationS' ? '大于' : '大于等于'} 0 且不超过仿真总时长；未填写时请省略该字段。`, `${path}.${field}`)
    }
  }
  // 时长本身非法时由场景字段报错，不连带误报合法触发时刻。
  // 触发时间、计划帧不写入脚本，界面已不提供编辑；旧值异常只提示，不阻止保存（2026-11-24）。
  const hidden = (code: string, message: string, fieldPath: string) => { warnings.push({ severity: 'WARNING', code, message: `${message}该字段不参与仿真，界面已不再提供配置，仅作提示。`, fieldPath }) }
  if (Object.hasOwn(value, 'triggerTimeS') && !isFiniteNumber(value.triggerTimeS, 0, isPositiveFiniteNumber(duration) ? duration : Infinity)) hidden('JAMMER_TRIGGER_TIME_INVALID', '干扰触发时间须在 0 秒至仿真总时长之间。', `${path}.triggerTimeS`)
  // 计划帧：非负整数，且停止帧严格大于启动帧；0 是合法的显式值，不当作未配置。
  for (const [key, label] of [['plannedStartFrame', '计划启动帧'], ['plannedStopFrame', '计划停止帧']] as const) {
    if (Object.hasOwn(value, key) && !(Number.isSafeInteger(value[key]) && (value[key] as number) >= 0)) {
      hidden('JAMMER_PLANNED_FRAME_INVALID', `${label}必须为非负整数。`, `${path}.${key}`)
    }
  }
  if (Object.hasOwn(value, 'plannedStartFrame') && Object.hasOwn(value, 'plannedStopFrame')
    && Number.isSafeInteger(value.plannedStartFrame) && Number.isSafeInteger(value.plannedStopFrame)
    && (value.plannedStopFrame as number) <= (value.plannedStartFrame as number)) {
    hidden('JAMMER_PLANNED_FRAME_ORDER_INVALID', '计划停止帧必须大于计划启动帧。', `${path}.plannedStopFrame`)
  }
}

/** D6：同类干扰平台共用参数，每个平台至多挂接一台干扰设备。 */
function inspectTemplateJammerConsistency(jammers: unknown[], platforms: unknown[], errors: ValidationIssue[]): void {
  const platformTypes = new Map<string, string>()
  platforms.forEach((platform) => {
    const entry = platform as { id?: unknown; type?: unknown }
    if (typeof platform === 'object' && platform !== null && typeof entry.id === 'string' && typeof entry.type === 'string') platformTypes.set(entry.id, entry.type)
  })
  const byPlatform = new Set<string>()
  const baselineByType = new Map<string, Record<string, unknown>>()
  jammers.forEach((jammer, index) => {
    const entry = jammer as Record<string, unknown>
    if (typeof jammer !== 'object' || jammer === null || typeof entry.platformId !== 'string') return
    const path = `jammers[${index}]`
    if (byPlatform.has(entry.platformId)) addError(errors, 'JAMMER_PLATFORM_DUPLICATED', '每个干扰平台只允许配置一台干扰设备。', `${path}.platformId`)
    byPlatform.add(entry.platformId)
    const platformType = platformTypes.get(entry.platformId)
    if (!platformType) return
    const normalizedBands = Array.isArray(entry.weaponBands) && entry.weaponBands.length > 0
      ? entry.weaponBands.map(band => {
        const record = band as Record<string, unknown>
        return [record?.frequency, record?.bandwidth]
      })
      : [[entry.frequency, entry.bandwidth]]
    const current = {
      frequency: entry.frequency,
      bandwidth: entry.bandwidth,
      weaponBands: JSON.stringify(normalizedBands),
      defaultPower: entry.defaultPower,
      detectionRange: entry.detectionRange,
      detectionMinimumRange: Object.hasOwn(jammer, 'detectionMinimumRange') ? entry.detectionMinimumRange : 1000,
    }
    const radarFields = ['radarFrequency', 'radarBandwidth', 'radarPower', 'noiseFigureDb'] as const
    const shared: Record<string, unknown> = { ...current }
    for (const key of radarFields) shared[key] = Object.hasOwn(jammer, key) ? entry[key] : JAMMER_CALC_DEFAULTS[key]
    const baseline = baselineByType.get(platformType)
    if (!baseline) {
      baselineByType.set(platformType, shared)
      return
    }
    for (const [key, label] of [['frequency', '频率'], ['bandwidth', '带宽'], ['defaultPower', '功率'], ['detectionRange', '探测范围'], ['detectionMinimumRange', '最小探测距离'], ['radarFrequency', '侦测雷达频率'], ['radarBandwidth', '侦测雷达带宽'], ['radarPower', '侦测雷达功率'], ['noiseFigureDb', '侦测接收噪声系数']] as const) {
      if (baseline[key] !== shared[key]) addError(errors, 'JAMMER_PLATFORM_PARAMETER_CONFLICT', `同一干扰平台类型的${label}必须保持一致。`, `${path}.${key}`)
    }
    if (baseline.frequency === shared.frequency && baseline.bandwidth === shared.bandwidth && baseline.weaponBands !== shared.weaponBands) {
      addError(errors, 'JAMMER_PLATFORM_PARAMETER_CONFLICT', '同一干扰平台类型的干扰频段必须保持一致。', `${path}.weaponBands`)
    }
  })
}

/** 取对象的占用频段 [f-B/2, f+B/2]（MHz）；参数无效时返回 undefined，由字段校验另行报错。 */
function occupiedBand(value: Record<string, unknown>): [number, number] | undefined {
  if (!isPositiveFiniteNumber(value.frequency) || !isPositiveFiniteNumber(value.bandwidth)) return undefined
  return [value.frequency - value.bandwidth / 2, value.frequency + value.bandwidth / 2]
}

/** 读取干扰设备的全部有效占用频段；支持多频段 weaponBands，旧数据回退为顶层单频段。 */
function occupiedJammerBands(value: Record<string, unknown>): [number, number][] {
  if (Array.isArray(value.weaponBands) && value.weaponBands.length > 0) {
    return value.weaponBands.flatMap(band => {
      if (typeof band !== 'object' || band === null || Array.isArray(band)) return []
      const item = occupiedBand(band as Record<string, unknown>)
      return item ? [item] : []
    })
  }
  const single = occupiedBand(value)
  return single ? [single] : []
}

function bandsOverlap(a: [number, number], b: [number, number]): boolean {
  return a[0] < b[1] && b[0] < a[1]
}

/**
 * 跨对象频段冲突检测，结果为可定位到字段的警告。
 * 1. 两条启用链路终止于同一接收平台且发射频段重叠（同体制同信道的网络共用除外）：接收端存在同频互扰。
 * 2. 干扰设备频段不与任何启用链路重叠：该干扰对场景内链路无作用。
 * @remarks 不阻断保存，生成脚本前按警告确认；不判断阵营，也不推算实际干扰效果。
 */
function inspectSpectrumConflicts(links: readonly unknown[], jammers: readonly unknown[], warnings: ValidationIssue[], platforms: readonly unknown[] = []): void {
  const platformLabels: readonly Pick<Platform, 'id' | 'name'>[] = platforms.flatMap(item =>
    typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string' && typeof (item as { name?: unknown }).name === 'string'
      ? [{ id: (item as { id: string }).id, name: (item as { name: string }).name }]
      : [],
  )
  const active = links.flatMap((link, index) => {
    // 光纤为导引介质，不占用射频频段，不参与同频互扰与干扰覆盖判断。
    if (!isClosedObject(link, LINK_KEYS, OPTIONAL_LINK_KEYS) || link.enabled === false || link.type === 'FIBER' || typeof link.targetPlatformId !== 'string') return []
    const band = occupiedBand(link)
    return band
      ? [{
          index,
          id: String(link.id),
          type: link.type,
          bandName: link.type === 'DATALINK' && typeof link.band === 'string' ? link.band : undefined,
          direction: typeof link.direction === 'string' ? link.direction : undefined,
          source: typeof link.sourcePlatformId === 'string' ? link.sourcePlatformId : '',
          relay: typeof link.relayPlatformId === 'string' ? link.relayPlatformId : undefined,
          target: link.targetPlatformId,
          band,
        }]
      : []
  })
  // 同体制且频点、带宽完全相同视为同一网络共用信道（分时复用），不按互扰报警。
  const sharedChannel = (a: typeof active[number], b: typeof active[number]) => a.type === b.type && a.band[0] === b.band[0] && a.band[1] === b.band[1]
  for (const link of active) {
    const other = active.find(candidate => candidate.index !== link.index && candidate.target === link.target
      && bandsOverlap(candidate.band, link.band) && !sharedChannel(candidate, link))
    if (!other) continue
    const targetLabel = scenarioPlatformLabel(platformLabels, link.target)
    warnings.push({ severity: 'WARNING', code: 'LINK_FREQUENCY_CONFLICT',
      message: `与${formatSpectrumConflictLink(other, platformLabels)}在同一接收平台「${targetLabel}」的频段重叠（${link.band[0]}～${link.band[1]} MHz 与 ${other.band[0]}～${other.band[1]} MHz），接收端存在同频互扰，请调整频率或带宽。`,
      fieldPath: `links[${link.index}].frequency` })
  }
  jammers.forEach((jammer, index) => {
    if (!isClosedObject(jammer, JAMMER_KEYS, OPTIONAL_JAMMER_KEYS)) return
    const bands = occupiedJammerBands(jammer)
    if (bands.length === 0 || active.length === 0 || bands.some(band => active.some(link => bandsOverlap(link.band, band)))) return
    const ranges = bands.map(band => `${band[0]}～${band[1]} MHz`).join('、')
    warnings.push({ severity: 'WARNING', code: 'JAMMER_BAND_UNMATCHED',
      message: `干扰频段 ${ranges} 未覆盖任何启用链路，该干扰设备对场景链路无作用。`, fieldPath: `jammers[${index}].frequency` })
  })
}

/** 校验一台传感器的规范参数和归属平台。 */
function inspectSensor(value: unknown, index: number, platformIds: ReadonlySet<string>, errors: ValidationIssue[], mode: 'read' | 'write', warnings: ValidationIssue[]): void {
  const path = `sensors[${index}]`
  // 传感器页已并入干扰设备，config.sensors 仅为兼容旧场景保留；数值异常只提示，不阻止保存。
  const legacy = (code: string, message: string, fieldPath: string) => { warnings.push({ severity: 'WARNING', code, message: `${message}该字段不参与仿真，界面已不再提供配置，仅作提示。`, fieldPath }) }
  if (!isClosedObject(value, SENSOR_KEYS)) {
    addError(errors, 'SENSOR_SHAPE_INVALID', '传感器结构不正确。', path)
    return
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') addError(errors, 'SENSOR_ID_INVALID', '传感器 ID 为必填项。', `${path}.id`)
  if (typeof value.platformId !== 'string' || !platformIds.has(value.platformId)) legacy('SENSOR_PLATFORM_INVALID', '传感器必须归属于当前节点。', `${path}.platformId`)
  if (!isClosedObject(value.frequencyRange, FREQUENCY_RANGE_KEYS)) {
    addError(errors, 'SENSOR_FREQUENCY_RANGE_INVALID', '传感器频率范围结构不正确。', `${path}.frequencyRange`)
  } else {
    const minimum = value.frequencyRange.min
    const maximum = value.frequencyRange.max
    const minimumValid = isPositiveFiniteNumber(minimum)
    const maximumValid = isPositiveFiniteNumber(maximum)
    if (!minimumValid) legacy('SENSOR_FREQUENCY_MIN_INVALID', '最低频率必须大于 0 MHz。', `${path}.frequencyRange.min`)
    if (!maximumValid) legacy('SENSOR_FREQUENCY_MAX_INVALID', '最高频率必须大于 0 MHz。', `${path}.frequencyRange.max`)
    if (minimumValid && maximumValid && maximum < minimum) {
      legacy('SENSOR_FREQUENCY_RANGE_REVERSED', '最高频率不能小于最低频率。', `${path}.frequencyRange.max`)
    }
  }
  if (mode === 'write' ? !isPositiveFiniteNumber(value.detectionRange) : !isFiniteNumber(value.detectionRange, 0)) {
    legacy('SENSOR_RANGE_INVALID', mode === 'write' ? '侦测距离必须大于 0 m。' : '侦测距离不能小于 0 m。', `${path}.detectionRange`)
  }
}

/** 校验输出目录合同、写入间隔和三个输出开关。 */
function inspectOutput(value: unknown, timeStep: unknown, errors: ValidationIssue[]): void {
  if (!isClosedObject(value, OUTPUT_KEYS)) {
    addError(errors, 'OUTPUT_SHAPE_INVALID', '输出配置结构不正确。', 'output')
    return
  }
  if (typeof value.directory !== 'string' || value.directory.trim() === '') addError(errors, 'OUTPUT_DIRECTORY_INVALID', '输出目录合同不能为空。', 'output.directory')
  if (!isPositiveFiniteNumber(value.writeInterval)) {
    addError(errors, 'OUTPUT_INTERVAL_INVALID', '输出写入间隔必须大于 0 秒。', 'output.writeInterval')
  } else if (isPositiveFiniteNumber(timeStep) && value.writeInterval < timeStep) {
    addError(errors, 'OUTPUT_INTERVAL_BELOW_TIME_STEP', '输出写入间隔不能小于场景时间步长。', 'output.writeInterval')
  }
  if (typeof value.linkQualityEnabled !== 'boolean') addError(errors, 'OUTPUT_LINK_QUALITY_INVALID', '链路质量输出开关格式不正确。', 'output.linkQualityEnabled')
  if (typeof value.eventsEnabled !== 'boolean') addError(errors, 'OUTPUT_EVENTS_INVALID', '事件输出开关格式不正确。', 'output.eventsEnabled')
  if (typeof value.linkSwitchEnabled !== 'boolean') addError(errors, 'OUTPUT_LINK_SWITCH_INVALID', '链路切换输出开关格式不正确。', 'output.linkSwitchEnabled')
}

/** 在指定方向上判断两端是否可由启用链路连通；仅用于生成器识别无法写入模板的目标。 */
function isDemandReachable(links: readonly Link[], sourcePlatformId: string, targetPlatformId: string, direction: 'FORWARD' | 'REVERSE' | undefined, includeLaser: boolean): boolean {
  const queue = [sourcePlatformId]
  const visited = new Set(queue)
  while (queue.length > 0) {
    const current = queue.shift()!
    if (current === targetPlatformId) return true
    for (const link of links) {
      if (link.enabled === false || (!includeLaser && link.type === 'LASER') || (direction !== undefined && link.direction !== direction)) continue
      if (link.sourcePlatformId !== current || visited.has(link.targetPlatformId)) continue
      visited.add(link.targetPlatformId)
      queue.push(link.targetPlatformId)
    }
  }
  return false
}

/**
 * 激光链路不建立可执行链路/路由映射（涉及无人机时仅保留模板 lazer_link 端口定义）。业务绑定激光链路，或同方向仅能
 * 通过激光到达目标时返回精确的业务/目标索引，供生成器过滤；不作为界面校验警告。
 */
export function laserOnlyBusinessPaths(config: ScenarioConfig): Array<{ fieldPath: string; demandIndex: number; targetIndex: number | 'ALL' }> {
  const paths: Array<{ fieldPath: string; demandIndex: number; targetIndex: number | 'ALL' }> = []
  const settings = readLinkSettings(config)
  const links = config.links.filter(link => isConfiguredLinkEnabled(link, settings, config.platforms))
  const demands = config.informationDemand
  demands.forEach((demand, index) => {
    if (!isClosedObject(demand, INFORMATION_DEMAND_KEYS, ['direction', 'enabled', 'linkId']) || demand.enabled === false) return
    const path = `informationDemand[${index}]`
    if (typeof demand.linkId === 'string') {
      const bound = links.find(link => link.id === demand.linkId)
      if (bound?.enabled !== false && bound?.type === 'LASER') {
        paths.push({ fieldPath: path + '.linkId', demandIndex: index, targetIndex: 'ALL' })
      }
      return
    }
    const sourcePlatformId = demand.sourcePlatformId
    const destinationPlatformIds = demand.destinationPlatformIds
    if (typeof sourcePlatformId !== 'string' || !Array.isArray(destinationPlatformIds)) return
    const direction = demand.direction === 'FORWARD' || demand.direction === 'REVERSE'
      ? demand.direction
      : typeof demand.informationType === 'string' && Object.hasOwn(INFORMATION_TYPE_DIRECTIONS, demand.informationType)
        ? INFORMATION_TYPE_DIRECTIONS[demand.informationType as InformationTypeName]
        : undefined
    destinationPlatformIds.forEach((target, targetIndex) => {
      if (typeof target !== 'string'
        || !isDemandReachable(links, sourcePlatformId, target, direction, true)
        || isDemandReachable(links, sourcePlatformId, target, direction, false)) return
      paths.push({ fieldPath: path + '.destinationPlatformIds[' + targetIndex + ']', demandIndex: index, targetIndex })
    })
  })
  return paths
}

/** 校验一项信息需求的引用、数量、优先级和性能约束。 */
function inspectInformationDemand(value: unknown, index: number, platformIds: ReadonlySet<string>, errors: ValidationIssue[], links: readonly Link[], assignedLinks: Set<string>, mode: 'read' | 'write'): void {
  const path = `informationDemand[${index}]`
  if (!isClosedObject(value, INFORMATION_DEMAND_KEYS, ['direction', 'enabled', 'linkId'])) {
    addError(errors, 'INFORMATION_DEMAND_SHAPE_INVALID', '信息需求结构不正确。', path)
    return
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') addError(errors, 'INFORMATION_DEMAND_ID_INVALID', '信息需求 ID 为必填项。', `${path}.id`)
  const explicitDirection = Object.hasOwn(value, 'direction')
  const expectedDirection = mode === 'write' && typeof value.informationType === 'string' && Object.hasOwn(INFORMATION_TYPE_DIRECTIONS, value.informationType)
    ? INFORMATION_TYPE_DIRECTIONS[value.informationType as InformationTypeName] : undefined
  if (Object.hasOwn(value, 'linkId')) {
    const link = links.find(item => item?.id === value.linkId)
    if (typeof value.linkId !== 'string' || !value.linkId.trim() || !link) {
      addError(errors, 'INFORMATION_DEMAND_LINK_INVALID', '业务必须关联当前场景中的有效链路。', `${path}.linkId`)
    } else {
      if (assignedLinks.has(value.linkId)) addError(errors, 'INFORMATION_DEMAND_LINK_DUPLICATED', '一条链路只能配置一项业务。', `${path}.linkId`)
      assignedLinks.add(value.linkId)
      if (value.sourcePlatformId !== link.sourcePlatformId || !Array.isArray(value.destinationPlatformIds)
        || value.destinationPlatformIds.length !== 1 || value.destinationPlatformIds[0] !== link.targetPlatformId) {
        addError(errors, 'INFORMATION_DEMAND_LINK_ENDPOINT_MISMATCH', '业务端点必须与所属链路一致。', `${path}.destinationPlatformIds`)
      }
      // 未填方向且类型与链路方向冲突时只报下方的类型方向错误，避免同一问题重复提示。
      const reportedAsTypeConflict = !explicitDirection && expectedDirection !== undefined && link.direction !== expectedDirection
      if (value.direction !== link.direction && !reportedAsTypeConflict) addError(errors, 'INFORMATION_DEMAND_LINK_DIRECTION_MISMATCH', '业务方向必须与所属链路一致。', `${path}.direction`)
    }
  }
  if (typeof value.sourcePlatformId !== 'string' || !platformIds.has(value.sourcePlatformId)) addError(errors, 'INFORMATION_DEMAND_SOURCE_INVALID', '信息需求源节点必须引用当前节点。', `${path}.sourcePlatformId`)
  if (!Array.isArray(value.destinationPlatformIds) || value.destinationPlatformIds.length === 0
    || value.destinationPlatformIds.some((id) => typeof id !== 'string' || !platformIds.has(id))) {
    addError(errors, 'INFORMATION_DEMAND_DESTINATION_INVALID', '信息需求至少需要一个有效目标节点。', `${path}.destinationPlatformIds`)
  } else if (new Set(value.destinationPlatformIds).size !== value.destinationPlatformIds.length) {
    addError(errors, 'INFORMATION_DEMAND_DESTINATION_DUPLICATED', '信息需求目标节点不允许重复。', `${path}.destinationPlatformIds`)
  }
  if (typeof value.informationType !== 'string' || !value.informationType.trim()) addError(errors, 'INFORMATION_DEMAND_TYPE_INVALID', '信息类型格式不正确。', `${path}.informationType`)
  else if (/[\u0000-\u001f\u007f"\\]/.test(value.informationType)) addError(errors, 'INFORMATION_DEMAND_TYPE_INVALID', 'AFSIM 字符串不支持双引号、反斜杠或控制字符，无法无损生成。', `${path}.informationType`)
  else if (mode === 'write' && !(INFORMATION_TYPES as readonly string[]).includes(value.informationType)) addError(errors, 'INFORMATION_DEMAND_TYPE_INVALID', '信息类型须为态势信息、目标指令、侦察信息或状态信息。', `${path}.informationType`)
  if (Object.hasOwn(value, 'direction') && value.direction !== 'FORWARD' && value.direction !== 'REVERSE') addError(errors, 'INFORMATION_DEMAND_DIRECTION_INVALID', '业务方向必须为前向或返向。', `${path}.direction`)
  // 有效方向取显式业务方向，未指定时取已关联链路方向；均缺省的旧业务由生成器按实际主路由兜底。
  if (expectedDirection !== undefined) {
    const effective = explicitDirection ? value.direction : Object.hasOwn(value, 'linkId') ? links.find(item => item?.id === value.linkId)?.direction : undefined
    if ((effective === 'FORWARD' || effective === 'REVERSE') && effective !== expectedDirection) {
      addError(errors, 'INFORMATION_DEMAND_TYPE_DIRECTION_MISMATCH',
        `${value.informationType}须使用${directionLabel(expectedDirection)}，当前业务方向为${directionLabel(effective)}。`, `${path}.${explicitDirection ? 'direction' : 'linkId'}`)
    }
  }
  if (Object.hasOwn(value, 'enabled') && typeof value.enabled !== 'boolean') addError(errors, 'INFORMATION_DEMAND_ENABLED_INVALID', '业务启用状态必须为布尔值。', `${path}.enabled`)
  if (!isFiniteNumber(value.volumeMb, 0)) addError(errors, 'INFORMATION_DEMAND_VOLUME_INVALID', '数据量不能小于 0 MB。', `${path}.volumeMb`)
  if (!isFiniteNumber(value.frequencyHz, 0)) addError(errors, 'INFORMATION_DEMAND_FREQUENCY_INVALID', '发送频率不能小于 0 Hz。', `${path}.frequencyHz`)
  if (value.priority !== 'HIGH' && value.priority !== 'NORMAL') addError(errors, 'INFORMATION_DEMAND_PRIORITY_INVALID', '信息需求优先级不正确。', `${path}.priority`)
  if (!isFiniteNumber(value.maxLatencyMs, 0)) addError(errors, 'INFORMATION_DEMAND_LATENCY_INVALID', '最大时延不能小于 0 ms。', `${path}.maxLatencyMs`)
  if (!isFiniteNumber(value.minDataRateMbps, 0)) addError(errors, 'INFORMATION_DEMAND_RATE_INVALID', '最低速率不能小于 0 Mbit/s。', `${path}.minDataRateMbps`)
}

/** 校验干扰设备和传感器 UI 扩展与规范对象 ID 的一一对应关系。 */
export function inspectScenarioUiExtensions(
  value: unknown,
  jammerIds: readonly string[],
  sensorIds: readonly string[] = [],
): ScenarioUiExtensionsInspection {
  const errors: ValidationIssue[] = []
  if (!isClosedObject(value, UI_EXTENSION_KEYS) || !Array.isArray(value.jammers) || !Array.isArray(value.sensors)) {
    addError(errors, 'UI_EXTENSIONS_SHAPE_INVALID', '场景界面扩展结构不正确。', 'uiExtensions')
    return { result: { valid: false, errors, warnings: [] } }
  }

  // 干扰指向、俯仰与旧传感器扩展不参与仿真且界面不再提供编辑；值异常只提示（2026-11-24）。
  const uiWarnings: ValidationIssue[] = []
  const uiHidden = (code: string, message: string, fieldPath: string) => { uiWarnings.push({ severity: 'WARNING', code, message: `${message}该字段不参与仿真，界面已不再提供配置，仅作提示。`, fieldPath }) }

  value.jammers.forEach((extension, index) => {
    const path = `uiExtensions.jammers[${index}]`
    if (!isClosedObject(extension, JAMMER_UI_EXTENSION_KEYS.filter(key => key !== 'direction'), [...OPTIONAL_JAMMER_UI_EXTENSION_KEYS, 'direction'])) {
      addError(errors, 'JAMMER_UI_EXTENSION_SHAPE_INVALID', '干扰设备界面扩展结构不正确。', path)
      return
    }
    if (typeof extension.jammerId !== 'string' || extension.jammerId.trim() === '') addError(errors, 'JAMMER_UI_EXTENSION_ID_INVALID', '干扰设备扩展 ID 为必填项。', `${path}.jammerId`)
    if (!isFiniteNumber(extension.direction, 0, 360)) uiHidden('JAMMER_UI_EXTENSION_DIRECTION_INVALID', '干扰方向必须在 0 至 360 度之间。', `${path}.direction`)
    if (Object.hasOwn(extension, 'elevation') && !isFiniteNumber(extension.elevation, -10, 60)) uiHidden('JAMMER_UI_EXTENSION_ELEVATION_INVALID', '干扰俯仰角必须在 -10 至 60 度之间。', `${path}.elevation`)
    if (typeof extension.enabled !== 'boolean') addError(errors, 'JAMMER_UI_EXTENSION_ENABLED_INVALID', '干扰设备启用开关格式不正确。', `${path}.enabled`)
  })

  const extensionIds = value.jammers.flatMap((extension) => (
    typeof extension === 'object' && extension !== null && typeof extension.jammerId === 'string'
      ? [extension.jammerId]
      : []
  ))
  if (new Set(extensionIds).size !== extensionIds.length) addError(errors, 'JAMMER_UI_EXTENSION_ID_DUPLICATED', '干扰设备扩展 ID 不允许重复。', 'uiExtensions.jammers')
  const canonicalIds = new Set(jammerIds)
  if (extensionIds.length !== jammerIds.length || extensionIds.some((id) => !canonicalIds.has(id))) {
    addError(errors, 'JAMMER_UI_EXTENSION_IDS_MISMATCH', '干扰设备与界面扩展必须按 ID 一一对应。', 'uiExtensions.jammers')
  }

  value.sensors.forEach((extension, index) => {
    const path = `uiExtensions.sensors[${index}]`
    if (!isClosedObject(extension, SENSOR_UI_EXTENSION_KEYS, OPTIONAL_SENSOR_UI_EXTENSION_KEYS)) {
      addError(errors, 'SENSOR_UI_EXTENSION_SHAPE_INVALID', '传感器界面扩展结构不正确。', path)
      return
    }
    if (typeof extension.sensorId !== 'string' || extension.sensorId.trim() === '') addError(errors, 'SENSOR_UI_EXTENSION_ID_INVALID', '传感器扩展 ID 为必填项。', `${path}.sensorId`)
    if (extension.type !== 'ESM') addError(errors, 'SENSOR_UI_EXTENSION_TYPE_INVALID', '传感器扩展类型必须为 ESM。', `${path}.type`)
    if (extension.direction !== 'OMNI' && !isFiniteNumber(extension.direction, 0, 360)) uiHidden('SENSOR_UI_EXTENSION_DIRECTION_INVALID', '传感器方向必须为全向或 0 至 360 度。', `${path}.direction`)
    if (!isFiniteNumber(extension.probability, 0, 1)) uiHidden('SENSOR_UI_EXTENSION_PROBABILITY_INVALID', '传感器侦测概率必须在 0 至 1 之间。', `${path}.probability`)
    if (typeof extension.enabled !== 'boolean') addError(errors, 'SENSOR_UI_EXTENSION_ENABLED_INVALID', '传感器启用开关格式不正确。', `${path}.enabled`)
    // Native ESM 参数直接对应 WSF_ESM_SENSOR 的 mode 指令；没有把旧概率、距离或方向换算进去。
    if (Object.hasOwn(extension, 'esm')) {
      const esmPath = `${path}.esm`
      if (!isClosedObject(extension.esm, NATIVE_ESM_KEYS)) {
        addError(errors, 'NATIVE_ESM_SETTINGS_SHAPE_INVALID', '原生 ESM 参数结构不正确。', esmPath)
      } else {
        if (!isFiniteNumber(extension.esm.sensitivityDbw) || extension.esm.sensitivityDbw > 0) uiHidden('NATIVE_ESM_SENSITIVITY_INVALID', '原生 ESM 灵敏度必须为不大于 0 的有限 dBW 值。', `${esmPath}.sensitivityDbw`)
        if (!isFiniteNumber(extension.esm.detectionThresholdDb, 0)) uiHidden('NATIVE_ESM_THRESHOLD_INVALID', '原生 ESM 检测阈值必须为不小于 0 的有限 dB 值。', `${esmPath}.detectionThresholdDb`)
        if (!isPositiveFiniteNumber(extension.esm.dwellTimeS)) uiHidden('NATIVE_ESM_DWELL_INVALID', '原生 ESM 驻留时间必须大于 0 秒。', `${esmPath}.dwellTimeS`)
        if (!isPositiveFiniteNumber(extension.esm.revisitTimeS)) uiHidden('NATIVE_ESM_REVISIT_INVALID', '原生 ESM 重访时间必须大于 0 秒。', `${esmPath}.revisitTimeS`)
      }
    }
  })

  const sensorExtensionIds = value.sensors.flatMap((extension) => (
    typeof extension === 'object' && extension !== null && typeof extension.sensorId === 'string'
      ? [extension.sensorId]
      : []
  ))
  if (new Set(sensorExtensionIds).size !== sensorExtensionIds.length) addError(errors, 'SENSOR_UI_EXTENSION_ID_DUPLICATED', '传感器扩展 ID 不允许重复。', 'uiExtensions.sensors')
  const canonicalSensorIds = new Set(sensorIds)
  if (sensorExtensionIds.length !== sensorIds.length || sensorExtensionIds.some((id) => !canonicalSensorIds.has(id))) {
    addError(errors, 'SENSOR_UI_EXTENSION_IDS_MISMATCH', '传感器与界面扩展必须按 ID 一一对应。', 'uiExtensions.sensors')
  }

  const result: ValidationResult = { valid: errors.length === 0, errors, warnings: uiWarnings }
  return result.valid
    ? { result, jammers: value.jammers as JammerUiExtension[], sensors: value.sensors as SensorUiExtension[] }
    : { result }
}

/**
 * 校验其他集合中指向平台的引用，防止删除平台后留下悬空关系。
 * @param items 链路、传感器或信息需求集合。
 * @param fields 需要检查的平台 ID 字段。
 * @param platformIds 当前平台 ID 集合。
 * @param collectionPath 集合合同路径。
 * @param errors 接收中文字段错误的集合。
 * @returns 无返回值。
 * @remarks 仅检查已有字符串引用；对应集合的完整字段校验按功能阶段开放。
 */
function inspectPlatformReferences(
  items: unknown,
  fields: readonly string[],
  platformIds: ReadonlySet<string>,
  collectionPath: string,
  errors: ValidationIssue[],
): void {
  if (!Array.isArray(items)) return
  items.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) return
    fields.forEach((field) => {
      const reference = (item as Record<string, unknown>)[field]
      if (typeof reference === 'string' && !platformIds.has(reference)) {
        addError(errors, 'PLATFORM_REFERENCE_NOT_FOUND', '引用的平台不存在。', `${collectionPath}[${index}].${field}`)
      }
      if (Array.isArray(reference) && reference.some((id) => typeof id === 'string' && !platformIds.has(id))) {
        addError(errors, 'PLATFORM_REFERENCE_NOT_FOUND', '引用的平台不存在。', `${collectionPath}[${index}].${field}`)
      }
    })
  })
}

export type SavedLinkEndpoints = Pick<Link, 'type' | 'id' | 'sourcePlatformId' | 'targetPlatformId' | 'relayPlatformId'>

/**
 * 校验场景配置 1.0 的全部规范字段，并读取安全配置对象。
 * @param value 待校验的完整场景配置。
 * @param mode 读取兼容旧卫星与旧干扰距离；写入要求明确子类型及 1～24 海里距离。
 * @param savedLinks 仅保存已有草稿时传入其已持久化的链路，用于核对历史超限链路的编号和端点。
 * @returns 校验结果；通过时额外返回重建后的场景身份对象。
 * @remarks 覆盖平台、链路、干扰器、传感器、输出和信息需求，不修改原始配置。
 */
export function inspectScenarioConfig(value: unknown, mode: 'read' | 'write' = 'read', savedLinks: readonly SavedLinkEndpoints[] = []): ScenarioInspection {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  if (!isClosedObject(value, ROOT_KEYS, ['linkSettings', 'jammingEnabled', 'deviceParameters'])) {
    addError(errors, 'SCENARIO_SHAPE_INVALID', '场景配置结构不正确。', 'config')
    return { result: { valid: false, errors, warnings } }
  }
  if (value.schemaVersion !== '1.0') addError(errors, 'SCHEMA_VERSION_INVALID', '配置版本必须为 1.0。', 'schemaVersion')
  if (!Array.isArray(value.platforms) || value.platforms.length === 0) addError(errors, 'PLATFORMS_INVALID', '场景至少需要一个平台。', 'platforms')
  if (!Array.isArray(value.links)) addError(errors, 'LINKS_INVALID', '链路配置格式不正确。', 'links')
  if (!Array.isArray(value.jammers)) addError(errors, 'JAMMERS_INVALID', '干扰设备配置格式不正确。', 'jammers')
  if (!Array.isArray(value.sensors)) addError(errors, 'SENSORS_INVALID', '传感器配置格式不正确。', 'sensors')
  if (typeof value.output !== 'object' || value.output === null || Array.isArray(value.output)) addError(errors, 'OUTPUT_INVALID', '输出配置格式不正确。', 'output')
  const hasHotLinkTraffic = Object.hasOwn(value, 'linkSettings') && inspectLinkSettings(value.linkSettings, value.platforms, errors, mode, value.links)
  if (!Array.isArray(value.informationDemand)) {
    addError(errors, 'INFORMATION_DEMAND_INVALID', '历史信息需求须为列表。', 'informationDemand')
  } else if (value.informationDemand.length === 0 && !hasHotLinkTraffic) {
    addError(errors, 'INFORMATION_DEMAND_INVALID', '请在链路设置的热链配置中添加至少一项业务。', 'linkSettings.hotLinks')
  }
  if (Object.hasOwn(value, 'jammingEnabled') && typeof value.jammingEnabled !== 'boolean') addError(errors, 'JAMMING_ENABLED_INVALID', '干扰总开关必须为布尔值。', 'jammingEnabled')

  if (!isClosedObject(value.scenario, SCENARIO_KEYS, ['phases', 'realtime'])) {
    addError(errors, 'SCENARIO_IDENTITY_INVALID', '场景基础信息结构不正确。', 'scenario')
    return { result: { valid: false, errors, warnings } }
  }
  const scenario = value.scenario
  if (typeof scenario.id !== 'string' || !scenario.id.startsWith('SCN-')) addError(errors, 'ID_INVALID', '场景编号必须以 SCN- 开头。', 'scenario.id')
  if (typeof scenario.name !== 'string' || scenario.name.trim().length === 0 || scenario.name.length > 128) addError(errors, 'NAME_INVALID', '场景名称为必填项，且不能超过 128 个字符。', 'scenario.name')
  if (typeof scenario.description !== 'string' || scenario.description.length > 512) addError(errors, 'DESCRIPTION_INVALID', '场景描述不能超过 512 个字符。', 'scenario.description')
  if (!isRfc3339DateTime(scenario.startTime)) addError(errors, 'START_TIME_INVALID', '开始时间必须是有效时间。', 'scenario.startTime')
  if (!isFiniteNumber(scenario.duration, Number.MIN_VALUE)) addError(errors, 'DURATION_INVALID', '仿真时长必须大于 0 秒。', 'scenario.duration')
  if (!isFiniteNumber(scenario.timeStep, Number.MIN_VALUE)) addError(errors, 'TIME_STEP_INVALID', '时间步长必须大于 0 秒。', 'scenario.timeStep')
  if (Object.hasOwn(scenario, 'realtime') && typeof scenario.realtime !== 'boolean') addError(errors, 'REALTIME_INVALID', '实时运行开关必须为布尔值。', 'scenario.realtime')
  const phaseIssue = taskPhaseIssue(scenario.phases, typeof scenario.duration === 'number' ? scenario.duration : 0)
  if (phaseIssue) addError(errors, 'TASK_PHASE_INVALID', phaseIssue.message, phaseIssue.fieldPath)

  if (!isClosedObject(scenario.environment, ENVIRONMENT_KEYS, OPTIONAL_ENVIRONMENT_KEYS)) {
    addError(errors, 'ENVIRONMENT_INVALID', '环境参数结构不正确。', 'scenario.environment')
    return { result: { valid: false, errors, warnings } }
  }
  const environment = scenario.environment
  if (Object.hasOwn(environment, 'simClockSpeed') && !isPositiveFiniteNumber(environment.simClockSpeed)) {
    addError(errors, 'CLOCK_SPEED_INVALID', '仿真时钟倍速必须大于 0。', 'scenario.environment.simClockSpeed')
  }
  if (Object.hasOwn(environment, 'rainCloudAttenuation') && !Object.hasOwn(RAIN_TIER_RATES, environment.rainCloudAttenuation as string)) {
    addError(errors, 'WEATHER_INVALID', '雨强档位请选择无雨、小雨、中雨、大雨或暴雨。', 'scenario.environment.rainCloudAttenuation')
  }
  for (const key of ['rainEnabled', 'cloudEnabled', 'atmosphereEnabled'] as const) {
    if (Object.hasOwn(environment, key) && typeof environment[key] !== 'boolean') addError(errors, 'NATURAL_ENVIRONMENT_SWITCH_INVALID', '开关格式不正确。', `scenario.environment.${key}`)
  }
  for (const [key, label, minimum, maximum] of NATURAL_ENVIRONMENT_NUMBERS) {
    if (Object.hasOwn(environment, key) && !isFiniteNumber(environment[key], minimum, maximum)) {
      addError(errors, 'NATURAL_ENVIRONMENT_INVALID', maximum === Infinity ? `${label}必须为非负有限数值。` : `${label}必须在 ${minimum}～${maximum} 之间。`, `scenario.environment.${key}`)
    }
  }
  if (Object.hasOwn(environment, 'atmosphereModel') && !['itu', 'simplified', 'auto'].includes(environment.atmosphereModel as string)) {
    addError(errors, 'ATMOSPHERE_MODEL_INVALID', '大气模型请选择 itu、simplified 或 auto。', 'scenario.environment.atmosphereModel')
  }
  if (Object.hasOwn(environment, 'seaModel') && !['coarse', 'fine'].includes(environment.seaModel as string)) {
    addError(errors, 'SEA_MODEL_INVALID', '海况损耗模式请选择经验模型或多径模型。', 'scenario.environment.seaModel')
  }
  if (Object.hasOwn(environment, 'seaPolarization') && !(POLARIZATIONS as readonly unknown[]).includes(environment.seaPolarization)) {
    addError(errors, 'SEA_POLARIZATION_INVALID', '反射系数极化请选择垂直或水平极化。', 'scenario.environment.seaPolarization')
  }
  // 以下两项为 2026-11-25 插件实测得出的“配置有效但结果恒为 0”情形：保存时阻断，读取/导入旧场景时仅提示。
  const effectIssue = (code: string, message: string, fieldPath: string): void => {
    if (mode === 'write') addError(errors, code, message, fieldPath)
    else warnings.push({ severity: 'WARNING', code, message, fieldPath })
  }
  const simplifiedRate = environment.simplifiedAttenuationDbPerKm
  if (environment.atmosphereEnabled !== false && environment.atmosphereModel === 'simplified' && (simplifiedRate === undefined || simplifiedRate === 0)) {
    effectIssue('ATMOSPHERE_SIMPLIFIED_RATE_REQUIRED', '简化模型需填写大于 0 的衰减率，否则大气损耗为 0。', 'scenario.environment.simplifiedAttenuationDbPerKm')
  }
  // 存量场景普遍启用多径但未框选，保存与导入均只提示，不阻断。
  if (environment.multipathEnabled === true && !Object.hasOwn(environment, 'seaPolygon')) {
    warnings.push({ severity: 'WARNING', code: 'SEA_POLYGON_REQUIRED', message: '已启用海面多径但未框选海面区域，多径损耗将始终为 0，请在地图上框选海面区域。', fieldPath: 'scenario.environment.seaPolygon' })
  }
  if (isFiniteNumber(environment.rainRateMmPerHour, 0) && environment.rainRateMmPerHour > RAIN_RATE_MAX) {
    warnings.push({ severity: 'WARNING', code: 'RAIN_RATE_CAPPED', message: `降雨强度超过 ${RAIN_RATE_MAX} mm/h，链路计算按 ${RAIN_RATE_MAX} 封顶。`, fieldPath: 'scenario.environment.rainRateMmPerHour' })
  }
  for (const [key, label] of [['cloudAltitudeMinM', '云层下限高度'], ['cloudAltitudeMaxM', '云层上限高度'], ['cloudWaterDensityGM3', '云中液态水密度']] as const) {
    if (Object.hasOwn(environment, key) && !isFiniteNumber(environment[key], 0)) {
      addError(errors, 'CLOUD_INVALID', `${label}必须为非负有限数值。`, `scenario.environment.${key}`)
    }
  }
  if (isFiniteNumber(environment.cloudAltitudeMinM, 0) && isFiniteNumber(environment.cloudAltitudeMaxM, 0)
    && environment.cloudAltitudeMaxM <= environment.cloudAltitudeMinM) {
    addError(errors, 'CLOUD_RANGE_INVALID', '云层上限高度必须高于下限高度。', 'scenario.environment.cloudAltitudeMaxM')
  }
  if (Object.hasOwn(environment, 'seaPolygon')) {
    const polygon = environment.seaPolygon
    if (!Array.isArray(polygon) || polygon.length < SEA_POLYGON_LIMITS.minPoints || polygon.length > SEA_POLYGON_LIMITS.maxPoints) {
      addError(errors, 'SEA_POLYGON_INVALID', `海面区域需要 ${SEA_POLYGON_LIMITS.minPoints}～${SEA_POLYGON_LIMITS.maxPoints} 个顶点，请在地图上重新框选。`, 'scenario.environment.seaPolygon')
    } else polygon.forEach((point, index) => {
      if (!isClosedObject(point, GEO_POINT_KEYS) || !isFiniteNumber(point.longitude, -180, 180) || !isFiniteNumber(point.latitude, -90, 90)) {
        addError(errors, 'SEA_POLYGON_POINT_INVALID', '海面区域顶点的经纬度不正确。', `scenario.environment.seaPolygon[${index}]`)
      }
    })
  }
  if (!isFiniteNumber(environment.seaState, 0)) addError(errors, 'SEA_STATE_INVALID', '海况等级不能小于 0。', 'scenario.environment.seaState')
  else if (mode === 'write' && !(Number.isInteger(environment.seaState) && environment.seaState <= SEA_STATE_MAX)) {
    addError(errors, 'SEA_STATE_INVALID', `海况等级须为 0～${SEA_STATE_MAX} 的整数，0 表示不启用海况损耗。`, 'scenario.environment.seaState')
  }
  if (!isFiniteNumber(environment.rainRateMmPerHour, 0)) addError(errors, 'RAIN_RATE_INVALID', '降雨率不能小于 0。', 'scenario.environment.rainRateMmPerHour')
  if (typeof environment.multipathEnabled !== 'boolean') addError(errors, 'MULTIPATH_INVALID', '多径效应开关格式不正确。', 'scenario.environment.multipathEnabled')

  if (Array.isArray(value.platforms)) {
    const platforms = value.platforms
    const platformIds = collectIds(platforms)
    const linkIds = collectIds(value.links)
    const sensorIds = collectIds(value.sensors)
    const jammerIds = collectIds(value.jammers)
    const businessNodeCount = platforms.filter((platform) => (
      typeof platform === 'object' && platform !== null && isBusinessInformationNodeType((platform as { type?: unknown }).type)
    )).length
    const missingBusinessTypes = BUSINESS_INFORMATION_NODE_TYPES.filter((type) => !platforms.some((platform) => (
      typeof platform === 'object' && platform !== null && (platform as { type?: unknown }).type === type
    )))
    const businessTypeCounts = Object.fromEntries(BUSINESS_INFORMATION_NODE_TYPES.map((type) => [
      type,
      platforms.filter((platform) => typeof platform === 'object' && platform !== null && (platform as { type?: unknown }).type === type).length,
    ])) as Record<(typeof BUSINESS_INFORMATION_NODE_TYPES)[number], number>

    if (businessNodeCount === 0) addError(errors, 'MINIMUM_BUSINESS_NODE', '场景至少需要一个业务信息节点。', 'platforms')
    if (businessNodeCount > INFORMATION_NODE_LIMIT) addError(errors, 'NODE_LIMIT_EXCEEDED', `当前场景的信息节点不能超过 ${INFORMATION_NODE_LIMIT} 个。`, 'platforms')
    for (const type of BUSINESS_INFORMATION_NODE_TYPES) {
      const limit = INFORMATION_NODE_TYPE_LIMITS[type]
      if (businessTypeCounts[type] > limit) {
        addError(errors, 'NODE_TYPE_LIMIT_EXCEEDED', `${INFORMATION_NODE_TYPE_LABELS[type]}当前场景不能超过 ${limit} 个。`, 'platforms')
      }
    }
    const satellites = platforms.filter(platform => platform?.type === 'COMMUNICATION_SATELLITE')
    // 已保存的旧配置允许天通、神通各一颗；新写入仍只接受一颗天通。
    const legacyPair = mode === 'read' && satellites.length === 2
      && satellites.some(platform => platform.satelliteType === 'TIANTONG')
      && satellites.some(platform => platform.satelliteType === 'SHENTONG')
    if (satellites.length > 1 && !legacyPair) {
      addError(errors, 'SATELLITE_TYPE_DUPLICATED', '通信卫星（天通卫星）只能配置一颗。', 'platforms')
    }
    if (platformIds.size !== value.platforms.length) addError(errors, 'PLATFORM_ID_DUPLICATED', '节点 ID 不允许为空或重复。', 'platforms')
    if (missingBusinessTypes.length > 0) {
      warnings.push({
        severity: 'WARNING',
        code: 'CAPABILITY_COVERAGE_NOTICE',
        message: '当前场景未覆盖全部四类业务信息节点，生成脚本前需要确认。',
        fieldPath: 'platforms',
      })
    }

    platforms.forEach((platform, index) => {
      const path = `platforms[${index}]`
      if (!isClosedObject(platform, PLATFORM_KEYS, OPTIONAL_PLATFORM_KEYS)) {
        addError(errors, 'PLATFORM_SHAPE_INVALID', '节点结构不正确。', path)
        return
      }
      if (typeof platform.id !== 'string' || platform.id.trim() === '') addError(errors, 'PLATFORM_ID_INVALID', '节点 ID 为必填项。', `${path}.id`)
      if (typeof platform.name !== 'string' || platform.name.trim() === '') addError(errors, 'PLATFORM_NAME_INVALID', '节点名称为必填项。', `${path}.name`)
      const platformTypeValid = typeof platform.type === 'string' && (PLATFORM_TYPES as readonly string[]).includes(platform.type)
      if (!platformTypeValid) addError(errors, 'PLATFORM_TYPE_INVALID', '节点类型不正确。', `${path}.type`)
      if (platform.type === 'COMMUNICATION_SATELLITE') {
        // 旧数据读取兼容缺省；写入必须由用户明确指定卫星子类型。
        const legacySubtype = mode === 'read' && platform.satelliteType === 'SHENTONG'
        if ((mode === 'write' || Object.hasOwn(platform, 'satelliteType')) && !legacySubtype && !(SATELLITE_TYPES as readonly unknown[]).includes(platform.satelliteType)) {
          addError(errors, 'SATELLITE_TYPE_INVALID', '通信卫星仅支持天通卫星。', `${path}.satelliteType`)
        }
      } else if (Object.hasOwn(platform, 'satelliteType')) {
        addError(errors, 'SATELLITE_TYPE_NOT_APPLICABLE', '只有通信卫星可以配置卫星类型。', `${path}.satelliteType`)
      }
      if (Object.hasOwn(platform, 'faction') && !(FACTIONS as readonly unknown[]).includes(platform.faction)) {
        addError(errors, 'PLATFORM_FACTION_INVALID', '所属阵营请选择蓝方、红方或中立。', `${path}.faction`)
      }
      if (Object.hasOwn(platform, 'loiterWaypoints') || Object.hasOwn(platform, 'returnPlan')) {
        inspectTemplatePlatformRoutes(platform, index, typeof scenario.duration === 'number' ? scenario.duration : 0, errors, mode)
      }
      const platformCategoryValid = typeof platform.category === 'string' && (DEPLOYMENT_DOMAINS as readonly string[]).includes(platform.category)
      if (!platformCategoryValid) {
        addError(errors, 'PLATFORM_CATEGORY_INVALID', '部署域不正确。', `${path}.category`)
      } else if (platformTypeValid && platform.category !== PLATFORM_TYPE_DOMAINS[platform.type as PlatformType]) {
        addError(errors, 'PLATFORM_CATEGORY_MISMATCH', '部署域必须与节点类型一致。', `${path}.category`)
      }
      inspectPosition(platform.initialPosition, `${path}.initialPosition`, false, errors)
      if (mode === 'write' && typeof platform.type === 'string'
        && (WAYPOINT_PLATFORM_TYPES as readonly string[]).includes(platform.type)
        && isClosedObject(platform.initialPosition, POSITION_KEYS)) {
        const rule = PLATFORM_POSITION_RULES[platform.type as PlatformType]!
        const relay = platform.type === 'FORWARD_RELAY_NODE'
        const label = relay ? '前出中继初始位置' : '无人机集群编队原点'
        if (!isFiniteNumber(platform.initialPosition.longitude, rule.minLongitude, rule.maxLongitude)) {
          addError(errors, relay ? 'RELAY_LONGITUDE_INVALID' : 'FORMATION_LONGITUDE_INVALID',
            `${label}经度必须在 ${formatPositionRange(rule.minLongitude, rule.maxLongitude, 'E')} 范围内。`, `${path}.initialPosition.longitude`)
        }
        if (!isFiniteNumber(platform.initialPosition.latitude, rule.minLatitude, rule.maxLatitude)) {
          addError(errors, relay ? 'RELAY_LATITUDE_INVALID' : 'FORMATION_LATITUDE_INVALID',
            `${label}纬度必须在 ${formatPositionRange(rule.minLatitude, rule.maxLatitude, 'N')} 范围内。`, `${path}.initialPosition.latitude`)
        }
      }
      if (!Array.isArray(platform.waypoints)) {
        addError(errors, 'WAYPOINTS_INVALID', '航点必须是数组。', `${path}.waypoints`)
      } else if (mode === 'write' && platform.waypoints.length > 0 && typeof platform.type === 'string'
        && !(WAYPOINT_PLATFORM_TYPES as readonly string[]).includes(platform.type)) {
        // 只拦写入；旧场景读取不报错，打开后在平台弹框里删除航点即可保存。
        addError(errors, 'WAYPOINTS_NOT_APPLICABLE', '该类平台位置固定，不能配置航点，请删除航点，仅设置初始位置。', `${path}.waypoints`)
      } else {
        let previousArrivalTime: number | undefined
        platform.waypoints.forEach((waypoint, waypointIndex) => {
          const waypointPath = `${path}.waypoints[${waypointIndex}]`
          inspectPosition(waypoint, waypointPath, true, errors, mode)
          if (mode === 'write' && typeof waypoint === 'object' && waypoint !== null && isFiniteNumber(waypoint.arrivalTime, 0)) {
            if (isPositiveFiniteNumber(scenario.duration) && waypoint.arrivalTime > scenario.duration) {
              addError(errors, 'ARRIVAL_TIME_EXCEEDS_DURATION', '航点到达时间不能超过场景仿真时长。', `${waypointPath}.arrivalTime`)
            }
            if (previousArrivalTime !== undefined && waypoint.arrivalTime <= previousArrivalTime) {
              addError(errors, 'ARRIVAL_TIME_NOT_INCREASING', '航点到达时间必须严格递增。', `${waypointPath}.arrivalTime`)
            }
            previousArrivalTime = waypoint.arrivalTime
          }
          if (mode === 'write' && typeof platform.type === 'string'
            && (WAYPOINT_PLATFORM_TYPES as readonly string[]).includes(platform.type)
            && isClosedObject(waypoint, WAYPOINT_KEYS, OPTIONAL_WAYPOINT_KEYS)) {
            const rule = PLATFORM_POSITION_RULES[platform.type as PlatformType]!
            const relay = platform.type === 'FORWARD_RELAY_NODE'
            const label = relay ? '前出中继航点' : '无人机集群航点'
            if (!isFiniteNumber(waypoint.longitude, rule.minLongitude, rule.maxLongitude)) {
              addError(errors, relay ? 'RELAY_LONGITUDE_INVALID' : 'WAYPOINT_LONGITUDE_INVALID',
                `${label}经度必须在 ${formatPositionRange(rule.minLongitude, rule.maxLongitude, 'E')} 范围内。`, `${waypointPath}.longitude`)
            }
            if (!isFiniteNumber(waypoint.latitude, rule.minLatitude, rule.maxLatitude)) {
              addError(errors, relay ? 'RELAY_LATITUDE_INVALID' : 'WAYPOINT_LATITUDE_INVALID',
                `${label}纬度必须在 ${formatPositionRange(rule.minLatitude, rule.maxLatitude, 'N')} 范围内。`, `${waypointPath}.latitude`)
            }
          }
        })
      }
      const platformId = typeof platform.id === 'string' ? platform.id : ''
      inspectReferenceIds(platform.linkIds, linkIds, collectOwnedIds(value.links, platformId, ['sourcePlatformId', 'targetPlatformId', 'relayPlatformId']), `${path}.linkIds`, errors)
      inspectReferenceIds(platform.sensorIds, sensorIds, collectOwnedIds(value.sensors, platformId, ['platformId']), `${path}.sensorIds`, errors)
      inspectReferenceIds(platform.jammerIds, jammerIds, collectOwnedIds(value.jammers, platformId, ['platformId']), `${path}.jammerIds`, errors)
    })

    inspectPlatformReferences(value.links, ['sourcePlatformId', 'targetPlatformId'], platformIds, 'links', errors)
    inspectPlatformReferences(value.sensors, ['platformId'], platformIds, 'sensors', errors)
    inspectPlatformReferences(value.informationDemand, ['sourcePlatformId', 'destinationPlatformIds'], platformIds, 'informationDemand', errors)
  }

  if (Array.isArray(value.links)) {
    const linkIds = collectIds(value.links)
    const platformIds = collectIds(value.platforms)
    const configuredCommPorts = typeof value.deviceParameters === 'object' && value.deviceParameters !== null && !Array.isArray(value.deviceParameters)
      ? (value.deviceParameters as { commPorts?: Record<string, Record<string, unknown>> }).commPorts
      : undefined
    if (linkIds.size !== value.links.length) addError(errors, 'LINK_ID_DUPLICATED', '链路 ID 不允许为空或重复。', 'links')
    if (mode === 'write') {
      const savedLasers = new Map(savedLinks.filter(link => link.type === 'LASER').map(link => [link.id, link]))
      let laserCount = 0
      value.links.forEach((link, index) => {
        if (link?.type !== 'LASER') return
        laserCount++
        if (savedLasers.size > 1) {
          const original = savedLasers.get(link.id)
          if (!original || original.sourcePlatformId !== link.sourcePlatformId || original.targetPlatformId !== link.targetPlatformId
            || (original.relayPlatformId ?? null) !== (link.relayPlatformId ?? null)) {
            addError(errors, 'LASER_LINK_LIMIT_EXCEEDED', '历史场景只能保留或删除原有激光链路，不能新增或更换端点。', `links[${index}]`)
          }
        } else if (laserCount > 1) {
          addError(errors, 'LASER_LINK_LIMIT_EXCEEDED', '每个场景最多只能配置 1 条激光链路。', `links[${index}]`)
        }
      })
    }
    value.links.forEach((link, index) => {
      inspectLink(link, index, platformIds, errors, mode)
      if (mode === 'write' && typeof link === 'object' && link !== null && Array.isArray(value.platforms)) {
        const resolution = resolveTemplateLinkPorts({ platforms: value.platforms as Platform[] }, link as Link)
        if (resolution.status === 'ERROR') addError(errors, 'TEMPLATE_PORT_MAPPING_INVALID', resolution.message, `links[${index}]`)
        else if (resolution.status === 'WARNING' && link.type !== 'LASER') warnings.push({ severity: 'WARNING', code: 'TEMPLATE_PORT_MAPPING_WARNING', message: resolution.message, fieldPath: `links[${index}]` })
        if (configuredCommPorts !== undefined && Array.isArray(value.platforms)) {
          const platforms = value.platforms as Platform[]
          const linkSettings = readLinkSettings({ platforms, linkSettings: value.linkSettings as ScenarioConfig['linkSettings'] })
          if (isConfiguredLinkEnabled(link as Link, linkSettings, platforms)) {
            for (const side of resolveLinkRequiredCommPorts(platforms, link as Link)) {
              const allowedPorts = configuredCommPorts[side.platformType]
              if (allowedPorts !== undefined && !Object.hasOwn(allowedPorts, side.portName)) {
                addError(errors, 'COMM_PORT_NOT_CONFIGURED', `链路使用的端口 ${side.portName} 未在 deviceParameters.commPorts.${side.platformType} 中列出。`, `links[${index}]`)
              }
            }
          }
        }
      }
      if (typeof link === 'object' && link !== null && typeof link.relayPlatformId === 'string'
        && Array.isArray(value.platforms) && !value.platforms.some((p) => (
          typeof p === 'object' && p !== null && p.id === link.relayPlatformId
          && (p.type === 'COMMUNICATION_SATELLITE' || p.type === 'FORWARD_RELAY_NODE')
        ))) {
        addError(errors, 'LINK_RELAY_NOT_SATELLITE', '中继必须引用通信卫星或高空中继节点。', `links[${index}].relayPlatformId`)
      }
      if (typeof link === 'object' && link !== null && typeof link.relayPlatformId === 'string'
        && link.type === 'SAT' && Array.isArray(value.platforms)
        && value.platforms.some((p) => typeof p === 'object' && p !== null && p.id === link.relayPlatformId && p.type === 'FORWARD_RELAY_NODE')) {
        addError(errors, 'LINK_RELAY_INVALID', '卫星链路的中继必须是通信卫星。', `links[${index}].relayPlatformId`)
      }
      if (typeof link === 'object' && link !== null && typeof link.relayPlatformId === 'string'
        && (link.type === 'MICROWAVE' || link.type === 'DATALINK') && Array.isArray(value.platforms)
        && value.platforms.some((p) => typeof p === 'object' && p !== null && p.id === link.relayPlatformId && p.type === 'COMMUNICATION_SATELLITE')) {
        addError(errors, 'LINK_RELAY_INVALID', '微波/数传链路的中继必须是高空中继节点。', `links[${index}].relayPlatformId`)
      }
    })
  }

  if (Array.isArray(value.jammers)) {
    const jammerIds = collectIds(value.jammers)
    const platformIds = collectIds(value.platforms)
    if (jammerIds.size !== value.jammers.length) addError(errors, 'JAMMER_ID_DUPLICATED', '干扰设备 ID 不允许为空或重复。', 'jammers')
    const jammerPlatformIds = collectIds(Array.isArray(value.platforms)
      ? value.platforms.filter(platform => isClosedObject(platform, PLATFORM_KEYS, OPTIONAL_PLATFORM_KEYS) && isJammerPlatformType(platform.type)) : [])
    const enabledLinkFrequencies = new Set<number>(Array.isArray(value.links) ? value.links.flatMap(link =>
      isClosedObject(link, LINK_KEYS, OPTIONAL_LINK_KEYS) && link.enabled !== false && link.type !== 'LASER' && isPositiveFiniteNumber(link.frequency) ? [link.frequency] : []) : [])
    value.jammers.forEach((jammer, index) => inspectJammer(jammer, index, platformIds, errors, warnings, mode, scenario.duration as number, jammerPlatformIds, enabledLinkFrequencies))
    if (mode === 'write' && Array.isArray(value.platforms)) inspectTemplateJammerConsistency(value.jammers, value.platforms, errors)
  }

  if (Object.hasOwn(value, 'deviceParameters')) inspectDeviceParameters(value.deviceParameters, errors, mode)

  if (Array.isArray(value.links)) inspectSpectrumConflicts(value.links, Array.isArray(value.jammers) ? value.jammers : [], warnings, Array.isArray(value.platforms) ? value.platforms : [])

  if (Array.isArray(value.sensors)) {
    const sensorIds = collectIds(value.sensors)
    const platformIds = collectIds(value.platforms)
    if (sensorIds.size !== value.sensors.length) addError(errors, 'SENSOR_ID_DUPLICATED', '传感器 ID 不允许为空或重复。', 'sensors')
    value.sensors.forEach((sensor, index) => inspectSensor(sensor, index, platformIds, errors, mode, warnings))
  }

  inspectOutput(value.output, scenario.timeStep, errors)

  if (Array.isArray(value.informationDemand)) {
    const demandIds = collectIds(value.informationDemand)
    const platformIds = collectIds(value.platforms)
    if (demandIds.size !== value.informationDemand.length) addError(errors, 'INFORMATION_DEMAND_ID_DUPLICATED', '信息需求 ID 不允许为空或重复。', 'informationDemand')
    const assignedLinks = new Set<string>()
    value.informationDemand.forEach((demand, index) => inspectInformationDemand(demand, index, platformIds, errors,
      Array.isArray(value.links) ? value.links as Link[] : [], assignedLinks, mode))
  }

  const result: ValidationResult = { valid: errors.length === 0, errors, warnings }
  if (!result.valid) return { result }

  return {
    result,
    platforms: value.platforms as Platform[],
    links: value.links as Link[],
    jammers: value.jammers as Jammer[],
    sensors: value.sensors as Sensor[],
    output: value.output as OutputConfig,
    informationDemand: value.informationDemand as InformationDemand[],
    identity: {
      id: scenario.id as ScenarioIdentity['id'],
      name: scenario.name as string,
      description: scenario.description as string,
      startTime: scenario.startTime as string,
      duration: scenario.duration as number,
      timeStep: scenario.timeStep as number,
      ...(scenario.phases === undefined ? {} : { phases: (scenario.phases as TaskPhase[]).map(phase => ({ ...phase })) }),
      environment: {
        ...environment,
        seaState: environment.seaState as number,
        rainRateMmPerHour: environment.rainRateMmPerHour as number,
        multipathEnabled: environment.multipathEnabled as boolean,
      },
    },
  }
}
