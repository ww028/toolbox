import SparkMD5 from 'spark-md5'

export const HASH_ALGORITHMS = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'] as const

export type HashAlgorithm = (typeof HASH_ALGORITHMS)[number]

export type HashResults = Record<HashAlgorithm, string>

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

export async function hashBytes(data: Uint8Array): Promise<HashResults> {
  const results = {} as HashResults
  results.MD5 = SparkMD5.ArrayBuffer.hash(data.buffer as ArrayBuffer)

  const algorithms: Exclude<HashAlgorithm, 'MD5'>[] = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']
  await Promise.all(
    algorithms.map(async (algorithm) => {
      const digest = await crypto.subtle.digest(algorithm, data)
      results[algorithm] = toHex(digest)
    }),
  )
  return results
}

export async function hashText(text: string): Promise<HashResults> {
  return hashBytes(new TextEncoder().encode(text))
}
