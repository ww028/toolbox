/** 多图拼图的拼接方案：counts 表示从上到下每行放几张图。 */
export interface CollageLayout {
  id: string
  counts: number[]
  name: string
}

const CATALOG: Record<number, number[][]> = {
  2: [[2], [1, 1]],
  3: [[3], [2, 1], [1, 2], [1, 1, 1]],
  4: [[2, 2], [4], [3, 1], [1, 3], [1, 1, 1, 1]],
  5: [[3, 2], [2, 3], [2, 2, 1], [1, 2, 2], [1, 1, 1, 1, 1]],
  6: [[3, 3], [2, 2, 2], [4, 2], [2, 4], [3, 2, 1]],
  7: [[3, 3, 1], [3, 2, 2], [2, 3, 2], [4, 3], [3, 4], [2, 2, 3]],
  8: [[4, 4], [3, 3, 2], [2, 3, 3], [4, 2, 2], [2, 2, 2, 2]],
  9: [[3, 3, 3], [4, 5], [5, 4], [3, 2, 2, 2], [2, 2, 2, 3], [4, 3, 2]],
}

const NAMES: Record<string, string> = {
  '2': '左右并排',
  '1-1': '上下堆叠',
  '3': '横向三张',
  '1-1-1': '纵向三张',
  '2-2': '四宫格',
  '4': '横向四张',
  '1-1-1-1': '纵向四张',
  '3-3': '六宫格',
  '2-2-2': '三行两列',
  '4-4': '八宫格',
  '3-3-3': '九宫格',
  '1-1-1-1-1': '纵向五张',
}

export function layoutsFor(count: number): CollageLayout[] {
  const rows = CATALOG[count]
  if (!rows) return []
  return rows.map((counts) => {
    const key = counts.join('-')
    return {
      id: `rows-${key}`,
      counts,
      name: NAMES[key] ?? counts.join(' + '),
    }
  })
}
