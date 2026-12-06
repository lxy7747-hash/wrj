// @vitest-environment node
import { expect, it } from 'vitest'

const viteModule = 'vite'
const { createFilter, resolveConfig } = await import(viteModule)

it('开发监听跳过项目根目录的运行产物，保留源码和配置文件', async () => {
  const config = await resolveConfig({ logLevel: 'silent' }, 'serve')
  const rules: unknown = config.server.watch?.ignored
  const globs = (Array.isArray(rules) ? rules : [rules]).filter((rule): rule is string => typeof rule === 'string')
  const ignored = createFilter(globs, undefined, { resolve: false })

  for (const file of ['output/history/report.html', 'Release/output/results/run.json', 'tmp/probe.csv', '.playwright-cli/traces/run.zip']) {
    expect(ignored(`${config.root}/${file}`), file).toBe(true)
  }
  for (const file of ['src/main.ts', 'src/features/output/view.ts', 'vite.config.ts', 'scripts/vite-versatiles-plugin.ts']) {
    expect(ignored(`${config.root}/${file}`), file).toBe(false)
  }
})
