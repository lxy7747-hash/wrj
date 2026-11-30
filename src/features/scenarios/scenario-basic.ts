import type { Platform, ScenarioConfig, ScenarioDraft, ScenarioId } from '../../contracts/domain-models'
import { configuredScenarioOutput } from '../../config/app.config.js'
import { NATURAL_ENVIRONMENT_DEFAULTS, RAIN_TIER_RATES } from './link-calc-defaults'

/** 默认按名称展示；同名或失效引用保留编号，避免隐藏后无法区分对象。 */
export function scenarioPlatformLabel(platforms: readonly Pick<Platform, 'id' | 'name'>[], id: string, showIds = false): string {
  const platform = platforms.find(item => item.id === id)
  if (!platform?.name) return id
  return showIds || platforms.some(item => item.id !== id && item.name === platform.name)
    ? `${platform.name}（${id}）` : platform.name
}

/** 默认台湾海峡纯海面多边形（严格避开福建与台湾陆地）。 */
export const DEFAULT_SEA_POLYGON = [
  { longitude: 119.630127, latitude: 25.330373 },
  { longitude: 120.585938, latitude: 24.942484 },
  { longitude: 119.94873, latitude: 23.67094 },
  { longitude: 118.685303, latitude: 23.85193 },
] as const

/** 《前端2后端配置参数》场景环境类默认值；总时长在接口中继续使用秒，仿真倍速默认全速（realtime=false, clock_rate=32）。 */
export const SCENARIO_BASIC_DEFAULTS = {
  duration: 20 * 60,
  realtime: false,
  simClockSpeed: 32,
  rainCloudAttenuation: 'lightRain',
  // 对接示例 comm_PerDefinition.txt 的云层典型值。
  cloudAltitudeMinM: 500,
  cloudAltitudeMaxM: 2000,
  cloudWaterDensityGM3: 0.5,
} as const

/** 仅创建待填写的浏览器草稿，不导入 Mock 实体；通过完整写入校验后才能入库。 */
export function createEmptyScenarioDraft(id: ScenarioId): ScenarioDraft {
  return {
    config: withScenarioBasicDefaults({
      schemaVersion: '1.0',
      scenario: {
        id, name: '', description: '', startTime: '',
        duration: SCENARIO_BASIC_DEFAULTS.duration,
        timeStep: 1,
        realtime: SCENARIO_BASIC_DEFAULTS.realtime,
        environment: {
          // 海况 3 级、小雨 10 mm/h 为《与前端字段确认说明》默认值。
          seaState: 3,
          rainRateMmPerHour: RAIN_TIER_RATES[SCENARIO_BASIC_DEFAULTS.rainCloudAttenuation], multipathEnabled: false,
        },
      },
      platforms: [], links: [], jammers: [], sensors: [], informationDemand: [],
      output: configuredScenarioOutput(1),
    }),
    uiExtensions: { jammers: [], sensors: [] },
    revision: 0,
    officialLibraryChanged: false,
    locked: false,
  }
}

/**
 * 补齐环境字段并采用系统输出设置，不覆盖场景时长或物理环境参数。
 * @param config 已通过场景校验的配置，原对象保持不变。
 * @returns 可供当前表单保存的配置副本。
 */
export function withScenarioBasicDefaults(config: ScenarioConfig): ScenarioConfig {
  const speedUnset = config.scenario.realtime === undefined && config.scenario.environment.simClockSpeed === undefined
  return {
    ...config,
    output: configuredScenarioOutput(config.scenario.timeStep),
    scenario: {
      ...(speedUnset ? { realtime: SCENARIO_BASIC_DEFAULTS.realtime } : {}),
      ...config.scenario,
      environment: {
        simClockSpeed: SCENARIO_BASIC_DEFAULTS.simClockSpeed,
        rainCloudAttenuation: SCENARIO_BASIC_DEFAULTS.rainCloudAttenuation,
        cloudAltitudeMinM: SCENARIO_BASIC_DEFAULTS.cloudAltitudeMinM,
        cloudAltitudeMaxM: SCENARIO_BASIC_DEFAULTS.cloudAltitudeMaxM,
        cloudWaterDensityGM3: SCENARIO_BASIC_DEFAULTS.cloudWaterDensityGM3,
        ...NATURAL_ENVIRONMENT_DEFAULTS,
        ...config.scenario.environment,
      },
    },
  }
}
