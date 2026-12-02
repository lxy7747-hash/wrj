<script setup lang="ts">
import { computed, ref } from 'vue'
import type { EngineJammer, EngineJammerBand, EngineTraceJammer } from '../../contracts/domain-models'
import { frameParameterText } from '../../features/reports/engine-segment-details'
import { formatJamMode } from '../../features/situation/engine-narrative'

const props = defineProps<{ name: string; source?: EngineTraceJammer; device?: EngineJammer }>()
const open = ref(false)

const bands = computed(() => {
  const { source, device } = props
  const matches = device?.freqBands?.filter(band => source?.frequencyGHz == null || band.frequencyGHz === source.frequencyGHz)
  // 没有频率的链路读数不能归到设备的某个频段。
  if (!matches?.length || (matches.length > 1 && source?.frequencyGHz == null &&
    [source?.engineMode, source?.bandwidthMHz, source?.spotBandwidthMHz, source?.sweepDutyCycle].some(value => value != null))) return [undefined]
  return matches
})

function rows(band?: EngineJammerBand) {
  const { source, device } = props
  const deviceFrequency = device?.frequencyHz == null ? null : device.frequencyHz / 1e9
  // 旧帧可能将首个频段写入设备摘要，只在频段唯一且一致时使用摘要补充读数。
  const singleBand = !device?.freqBands?.length || (device.freqBands.length === 1 && band != null)
  const flat = singleBand && (source?.frequencyGHz == null || deviceFrequency == null || source.frequencyGHz === deviceFrequency) ? device : undefined
  return [
    ['干扰功率（W）', source?.powerW ?? device?.powerW],
    ['干扰天线增益（dBi）', source?.antennaGainDbi ?? device?.antennaGainDbi],
    ['干扰频率（GHz）', source?.frequencyGHz ?? band?.frequencyGHz ?? (flat ? deviceFrequency : null)],
    ['干扰带宽（MHz）', source?.bandwidthMHz ?? band?.bandwidthMHz ?? flat?.bandwidthMHz],
    ['干扰模式', formatJamMode(source?.engineMode ?? band?.engineMode ?? band?.mode ?? flat?.engineMode)],
    ['瞄准带宽（MHz）', source?.spotBandwidthMHz ?? band?.spotBandwidthMHz ?? flat?.spotBandwidthMHz],
    ['扫频占空比（0～1）', source?.sweepDutyCycle ?? band?.sweepDutyCycle ?? flat?.sweepDutyCycle],
  ] as const
}
</script>

<template>
  <button type="button" class="jammer-details-trigger" aria-haspopup="dialog" :aria-label="`查看${name}的干扰设备详情`" @click="open = true">
    <slot>{{ name }}</slot>
  </button>
  <el-dialog v-if="open" v-model="open" :title="`干扰设备详情 · ${name}`" append-to-body
    class="scenario-dialog" width="min(32rem, calc(100vw - 2rem))">
    <section v-for="(band, index) in bands" :key="index" aria-label="干扰参数">
      <h4 v-if="bands.length > 1">设备回传频段 {{ index + 1 }}</h4>
      <dl class="jammer-details-grid">
        <div v-for="[label, reading] in rows(band)" :key="label">
          <dt>{{ label }}</dt><dd>{{ frameParameterText(reading) }}</dd>
        </div>
      </dl>
    </section>
  </el-dialog>
</template>

<style scoped>
.jammer-details-trigger { padding: 0; border: 0; background: transparent; color: var(--el-color-primary); font: inherit; cursor: pointer; overflow-wrap: anywhere; }
.jammer-details-trigger:hover { text-decoration: underline; }
.jammer-details-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr)); gap: .7rem 1rem; }
.jammer-details-grid dt { color: var(--console-text-muted); }
.jammer-details-grid dd { margin: .15rem 0 0; overflow-wrap: anywhere; }
</style>
