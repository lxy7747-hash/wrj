import { resolve } from 'node:path'
import { defineConfig, normalizePath } from 'vite'
import vue from '@vitejs/plugin-vue'
import * as vueCompiler from 'vue/compiler-sfc'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { createVersaTilesPlugin } from './scripts/vite-versatiles-plugin.ts'

const loopbackHost = '127.0.0.1'
const uiPort = 5173

export default defineConfig(({ mode }) => ({
  plugins: [
    // 显式传入编译器：plugin-vue 默认在 buildStart（listen 时）才解析，此前 watcher 若收到文件变更，
    // handleHotUpdate 会读取空 compiler 并把错误缓存给首个页面，形成登录页错误遮罩。
    vue({ compiler: vueCompiler }),
    AutoImport({ resolvers: [ElementPlusResolver()], dts: false }),
    Components({ resolvers: [ElementPlusResolver()], dts: false }),
    createVersaTilesPlugin(),
    {
      // 本地预览生产构建时提供与离线包启动器相同格式的运行配置；离线包由启动器按 deployment.env 生成。
      name: 'wrj-preview-runtime-config',
      configurePreviewServer(server) {
        server.middlewares.use('/runtime-config.json', (_req, res) => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ apiPort: 4173, mapPort: 4174 }))
        })
      },
    },
    {
      name: 'wrj-lan-marker',
      transformIndexHtml: () => mode === 'lan'
        ? [{ tag: 'meta', attrs: { name: 'wrj-deployment', content: 'lan' }, injectTo: 'head' as const }]
        : [],
    },
  ],
  optimizeDeps: {
    entries: ['index.html'],
    // 自动组件插件在懒路由转换时才注入样式，预构建可避免首次导航触发依赖重优化和整页重载。
    include: [
      'element-plus/es',
      // 与当前模板及消息 API 使用的组件保持一致；新增组件时同步样式入口。
      ...[
        'alert', 'base', 'button', 'card', 'checkbox', 'collapse', 'collapse-item', 'container',
        'date-picker', 'descriptions', 'descriptions-item', 'dialog', 'drawer', 'empty',
        'form', 'form-item', 'input', 'input-number', 'loading', 'main', 'menu',
        'menu-item', 'menu-item-group', 'message', 'message-box', 'option', 'option-group',
        'popconfirm', 'progress', 'radio-button', 'radio-group', 'result', 'select',
        'select-v2', 'skeleton', 'slider', 'step', 'steps', 'switch', 'tab-pane', 'table',
        'table-column', 'tabs', 'tag', 'tooltip',
      ].map((component) => `element-plus/es/components/${component}/style/css`),
    ],
  },
  server: {
    host: loopbackHost,
    port: uiPort,
    strictPort: true,
    watch: {
      // 运行产物和浏览器测试记录可达数万份，逐个建立监听会阻塞首屏模块读取。
      ignored: ['output', 'Release', 'tmp', '.playwright-cli'].map(dir =>
        `${normalizePath(resolve(import.meta.dirname, dir))}/**`,
      ),
    },
  },
  preview: {
    host: loopbackHost,
    port: uiPort,
    strictPort: true,
  },
}))
