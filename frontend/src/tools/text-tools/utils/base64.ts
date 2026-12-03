const CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK)
    let part = ''
    for (let j = 0; j < slice.length; j += 1) part += String.fromCharCode(slice[j])
    binary += part
  }
  return btoa(binary)
}

export function base64ToBytes(input: string): Uint8Array {
  const binary = atob(input)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function encodeBase64(text: string, urlSafe = false): string {
  const out = bytesToBase64(new TextEncoder().encode(text))
  if (!urlSafe) return out
  return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function decodeBase64(input: string): string {
  let value = input.trim().replace(/\s+/g, '')
  value = value.replace(/-/g, '+').replace(/_/g, '/')
  while (value.length % 4 !== 0) value += '='
  return new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(value))
}
