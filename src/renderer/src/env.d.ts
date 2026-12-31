import type { PcapApi } from '@shared/types'

declare global {
  interface Window {
    pcapApi: PcapApi
  }
}

export {}
