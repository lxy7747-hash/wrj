import type { ScenarioDraft, SimulationCommand } from '../../src/contracts/domain-models.js'
import type { MissionMessageSnapshot } from '../../src/features/situation/mission-messages.js'
import type { MissionPositionSnapshot } from '../../src/features/situation/mission-positions.js'
import type { MissionResultRecord } from '../../src/features/results/mission-result.js'
import type { RunPortSettings } from '../../src/features/situation/run-port-settings.js'

/**
 * 真实执行器只在引擎确认接收后才允许投影切换状态；START/STOP 仍分别由启动和进程树清理负责。
 */
export type MissionRuntimeControl = Extract<SimulationCommand, { command: 'PAUSE' | 'RESUME' | 'STEP' | 'SET_SPEED' }>

export interface MissionOutcome {
  code: number | null
  completedAt?: string
  errorMessage?: string
}

export interface MissionProcess {
  pid: number
  startedAt: string
  entryPath: string
  /** 服务端解析并验证的本次独占输出目录，供收尾发布规范 CSV。 */
  outputDirectory?: string
  /** 本次运行包已读取的实例/端口映射，供外部引擎帧绑定使用。 */
  engineManifest?: unknown
  /** 本地运行器登记的本次独占位置输出；未接入本地引擎的实现不提供此入口。 */
  readPositions?(): Promise<MissionPositionSnapshot | null>
  /** 本地运行器登记的本次独占增量收发消息输出；未接入本地引擎的实现不提供此入口。 */
  readMessages?(afterCursor?: number, options?: { simulationEnded?: boolean }): Promise<MissionMessageSnapshot | null>
  /** 操作系统确认退出；日志和结果仍可能正在落盘。 */
  exited?: Promise<void>
  completed: Promise<MissionOutcome>
  /** 运行期间发生归档故障；调用方应显示错误并继续保持进程/场景保护，直至确认关闭。 */
  dataFailure?: Promise<string>
  /** 本次运行独占控制台日志（stdout/stderr）的尾部；仅本地引擎提供。 */
  readConsoleLog?(): Promise<{ text: string; bytes: number; truncated: boolean }>
  /** 将后端启动诊断同时写入终端和本次运行目录。 */
  reportStartupDiagnostic?(line: string): void
  /** 记录本次运行的收尾阶段耗时，保留原操作结果。 */
  measureFinalization?<T>(stage: '时序留存' | '结果生成' | '引擎帧归档', work: () => Promise<T>): Promise<T>
  /** 已启用的墙钟运行超时（毫秒）；未启用时缺省。 */
  timeoutMs?: number
  /** 由具备运行中控制接口的引擎实现；缺失时调用方必须拒绝命令，不能只改投影状态。 */
  control?(command: MissionRuntimeControl): Promise<void>
  stop(): Promise<void>
}

export interface MissionSafetyStatus {
  scenarioId?: string
  runId?: string
  pid?: number
  canStop?: boolean
  message: string
}

export interface MissionExecution {
  readArchivedPorts?(record: MissionResultRecord): Promise<RunPortSettings | undefined>
  readonly maxParallelTasks?: number
  start(draft: ScenarioDraft, runId: string, taskId?: string): Promise<MissionProcess>
  safetyStatus?(taskId?: string): MissionSafetyStatus | null
  recover?(): Promise<MissionSafetyStatus[]>
  stopRecovered?(runId: string): Promise<void>
}
