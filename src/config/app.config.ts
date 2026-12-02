import type { OutputConfig, Permission } from '../contracts/domain-models'

export const APP_CONFIG = {
  /** 控制报表入口与相关权限的界面显隐，保留已有授权和结果。 */
  showReports: false,
  /** 态势页“进程日志”入口显隐：普通用户一般不需要看，默认关闭，仅开发排查时打开。 */
  showMissionConsoleLog: false,
  /** 系统管理可选入口；只控制显隐，不改变路由和角色权限。 */
  systemManagement: {
    // 测试大纲 GNZB-22～28 需要以下入口可见；只控制显隐，路由和权限不变。
    showMasterData: false, // 基础数据管理，含设备参数、体制、字典和枚举
    showDatabaseBackup: true, // 数据库备份 / 恢复
    showSimulationData: false, // 仿真数据管理
    showRuntimeStatus: false, // 系统运行状态
    showDataExchange: false, // 数据交换与接口
  },
  /** 空中无人作业集群、前出中继的初始位置和普通航点共用此范围，包含边界。西经、南纬用负数。 */
  scenarioMapPickBounds: {
    minLongitude: 117,
    maxLongitude: 122,
    minLatitude: 21,
    maxLatitude: 26,
  },
  /** 仿真结果写入设置由系统统一维护，不由场景操作员逐项选择。 */
  scenarioOutput: {
    directory: 'output',
    writeInterval: 1,
    linkQualityEnabled: true,
    eventsEnabled: true,
    linkSwitchEnabled: true,
  } satisfies OutputConfig,
}

export function visibleRolePermissions(permissions: Permission[]): Permission[] {
  return permissions.filter(key =>
    (key !== 'ORDINARY_REPORT_EXPORT' || APP_CONFIG.showReports)
    && (key !== 'MASTER_DATA_MAINTAIN' || APP_CONFIG.systemManagement.showMasterData))
}

/** 场景时间步长增大时，隐藏的输出间隔也须满足写入合同。 */
export function configuredScenarioOutput(timeStep: number): OutputConfig {
  const output = APP_CONFIG.scenarioOutput
  return {
    ...output,
    writeInterval: Number.isFinite(timeStep) && timeStep > 0
      ? Math.max(output.writeInterval, timeStep)
      : output.writeInterval,
  }
}
