import { clearBookCache } from './ai/cache'

/** 删除一本书时，把只属于本机的派生缓存一并清掉（两种形态共用） */
export async function clearLocalBookArtifacts(id: number) {
  await clearBookCache(id)
  // 全书页码缓存与按章节标题生成的兜底目录，按书 id 清理
  try {
    const prefixes = [`toolbox-ebook-locations:v1:${id}:`, `toolbox-ebook-toc:v1:${id}:`]
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key && prefixes.some(prefix => key.startsWith(prefix))) localStorage.removeItem(key)
    }
  } catch { /* 隐私模式等场景忽略 */ }
}
