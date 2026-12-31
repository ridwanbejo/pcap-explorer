// Small address helpers shared by the decoder and the topology analysis.

export type IpClass = 'private' | 'public' | 'multicast' | 'broadcast'

export function classifyIp(ip: string): IpClass {
  if (ip.includes(':')) {
    const s = ip.toLowerCase()
    if (s === '::' || s === '::1') return 'private'
    if (s.startsWith('ff')) return 'multicast'
    if (s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb'))
      return 'private' // link-local
    if (s.startsWith('fc') || s.startsWith('fd')) return 'private' // unique local
    return 'public'
  }
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return 'public'
  const [a, b] = p
  if (ip === '255.255.255.255') return 'broadcast'
  if (a >= 224 && a <= 239) return 'multicast'
  if (a === 10 || a === 127 || a === 0) return 'private'
  if (a === 172 && b >= 16 && b <= 31) return 'private'
  if (a === 192 && b === 168) return 'private'
  if (a === 169 && b === 254) return 'private'
  if (a === 100 && b >= 64 && b <= 127) return 'private' // carrier-grade NAT
  return 'public'
}

export function isUnspecified(ip: string): boolean {
  return ip === '0.0.0.0' || ip === '::'
}

export function isUnicastMac(mac: string): boolean {
  if (mac === 'ff:ff:ff:ff:ff:ff' || mac === '00:00:00:00:00:00') return false
  return (parseInt(mac.slice(0, 2), 16) & 1) === 0
}

export function isBroadcastMac(mac?: string): boolean {
  return mac === 'ff:ff:ff:ff:ff:ff'
}
