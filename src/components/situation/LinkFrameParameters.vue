<script setup lang="ts">
import { computed } from 'vue'
import type { EngineJammer, EngineLinkSegment } from '../../contracts/domain-models'
import { frameCommunicationRows, frameParameterText, type ConfiguredCarrier } from '../../features/reports/engine-segment-details'
import JammerFrameDetails from './JammerFrameDetails.vue'

const props = defineProps<{
  input?: Partial<EngineLinkSegment['inputTrace']>
  configured?: ConfiguredCarrier
  distanceM?: number | null
  devices?: readonly EngineJammer[]
  platformLabel: (id: string | null, name?: string | null) => string
}>()

const sources = computed(() =>
  (props.input?.jammers ?? []).map((source, index) => {
    const matches = props.devices?.filter(device => {
      if (source.platformId && device.platformId && source.platformId !== device.platformId) return false
      return source.jammerName && device.name ? device.name === source.jammerName
        : source.platformId != null && device.platformId === source.platformId
    })
    const device = matches?.length === 1 ? matches[0] : undefined
    const name = source.platformId || source.jammerName ? props.platformLabel(source.platformId, source.jammerName) : `干扰源 ${index + 1}`
    return { source, device, name }
  }),
)
</script>

<template>
  <div class="link-frame-parameters">
    <section class="link-frame-parameters__section" aria-label="通信参数">
      <h4>通信参数</h4>
      <dl class="link-quality-dialog__grid">
        <div v-for="[label, reading] in frameCommunicationRows(input, distanceM, configured)" :key="label">
          <dt>{{ label }}</dt><dd>{{ frameParameterText(reading) }}</dd>
        </div>
        <div><dt title="G/T">接收品质因数（dB/K）</dt><dd>{{ configured?.gtDbk == null ? '暂无数据' : `${frameParameterText(configured.gtDbk)}（配置值）` }}</dd></div>
      </dl>
    </section>
    <section class="link-frame-parameters__section" aria-label="本段受扰情况">
      <h4>本段受扰情况</h4>
      <p v-if="!sources.length" class="link-frame-parameters__empty">本帧未提供干扰来源</p>
      <dl v-for="({ source, device, name }, index) in sources" :key="`${source.platformId}:${source.jammerName}:${index}`" class="link-quality-dialog__grid link-frame-parameters__jammer-row">
        <div><dt>干扰源</dt><dd><JammerFrameDetails :name="name" :source="source" :device="device" /></dd></div>
        <div><dt>干扰距离（km）</dt><dd>{{ frameParameterText(source.distanceM == null ? null : source.distanceM / 1000) }}</dd></div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.link-frame-parameters {
  display: grid;
  gap: 0.65rem;
}

.link-frame-parameters__section {
  display: grid;
  gap: 0.45rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid rgba(58, 96, 132, 0.36);
  border-radius: 7px;
  background: rgba(8, 22, 36, 0.48);
}

.link-frame-parameters h4 {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0;
  color: var(--console-text);
  font-size: 0.78rem;
  font-weight: 600;
}

.link-frame-parameters h4::before {
  content: '';
  width: 3px;
  height: 0.85em;
  border-radius: 2px;
  background: var(--console-cyan);
}

.link-frame-parameters__empty {
  margin: 0;
  padding: 0.45rem 0.6rem;
  border: 1px dashed rgba(58, 96, 132, 0.45);
  border-radius: 6px;
  color: var(--console-text-muted);
  font-size: 0.75rem;
}

.link-frame-parameters__jammer-row {
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
}
</style>
