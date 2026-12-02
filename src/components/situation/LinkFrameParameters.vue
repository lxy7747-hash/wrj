<script setup lang="ts">
import { computed } from 'vue'
import type { EngineJammer, EngineLinkSegment } from '../../contracts/domain-models'
import { frameCommunicationRows, frameParameterText } from '../../features/reports/engine-segment-details'
import JammerFrameDetails from './JammerFrameDetails.vue'

const props = defineProps<{
  input?: Partial<EngineLinkSegment['inputTrace']>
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
    <section aria-label="通信参数">
      <h4>通信参数</h4>
      <dl class="link-quality-dialog__grid">
        <div v-for="[label, reading] in frameCommunicationRows(input, distanceM)" :key="label">
          <dt>{{ label }}</dt><dd>{{ frameParameterText(reading) }}</dd>
        </div>
      </dl>
    </section>
    <section aria-label="本段受扰情况">
      <h4>本段受扰情况</h4>
      <p v-if="!sources.length">本帧未提供干扰来源</p>
      <dl v-for="({ source, device, name }, index) in sources" :key="`${source.platformId}:${source.jammerName}:${index}`" class="link-quality-dialog__grid">
        <div><dt>干扰源</dt><dd><JammerFrameDetails :name="name" :source="source" :device="device" /></dd></div>
        <div><dt>干扰距离（km）</dt><dd>{{ frameParameterText(source.distanceM == null ? null : source.distanceM / 1000) }}</dd></div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.link-frame-parameters h4 { margin: .85rem 0 .35rem; }
</style>
