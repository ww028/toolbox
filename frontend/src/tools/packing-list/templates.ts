import type { ChecklistGroup } from './types'
import { newId } from './utils'

export interface ChecklistTemplate {
  id: string
  name: string
  description: string
  groups: Array<{
    name: string
    items: Array<{ name: string; qty?: string }>
  }>
}

export const CHECKLIST_TEMPLATES: ChecklistTemplate[] = [
  {
    id: 'business',
    name: '商务出差',
    description: '证件、电子设备、正装与工作资料',
    groups: [
      {
        name: '证件',
        items: [{ name: '身份证' }, { name: '工牌' }, { name: '行程单' }],
      },
      {
        name: '电子设备',
        items: [{ name: '笔记本电脑' }, { name: '电源适配器' }, { name: '手机充电器' }, { name: '耳机' }],
      },
      {
        name: '衣物',
        items: [{ name: '正装' }, { name: '衬衫' }, { name: '内衣' }, { name: '袜子' }],
      },
      {
        name: '洗漱',
        items: [{ name: '牙刷' }, { name: '洗面奶' }, { name: '剃须刀' }],
      },
      {
        name: '工作资料',
        items: [{ name: '名片' }, { name: '合同 / 资料' }, { name: '笔' }],
      },
    ],
  },
  {
    id: 'leisure',
    name: '休闲旅行',
    description: '轻量衣物、洗漱、电子与常备药',
    groups: [
      {
        name: '证件',
        items: [{ name: '身份证' }, { name: '驾照 / 通行证' }, { name: '行程单' }],
      },
      {
        name: '衣物',
        items: [{ name: '外套' }, { name: '换洗衣物' }, { name: '内衣' }, { name: '袜子' }, { name: '泳衣' }],
      },
      {
        name: '洗漱',
        items: [{ name: '牙刷' }, { name: '洗面奶' }, { name: '防晒霜' }],
      },
      {
        name: '电子',
        items: [{ name: '手机充电器' }, { name: '充电宝' }, { name: '耳机' }],
      },
      {
        name: '药品',
        items: [{ name: '常用药' }, { name: '创可贴' }],
      },
    ],
  },
  {
    id: 'camping',
    name: '露营',
    description: '装备、炊具、食物与安全用品',
    groups: [
      {
        name: '装备',
        items: [{ name: '帐篷' }, { name: '睡袋' }, { name: '防潮垫' }, { name: '营地灯' }],
      },
      {
        name: '炊具',
        items: [{ name: '炉头' }, { name: '气罐' }, { name: '锅具' }, { name: '餐具' }],
      },
      {
        name: '食物',
        items: [{ name: '饮用水' }, { name: '主食' }, { name: '零食' }, { name: '咖啡 / 茶' }],
      },
      {
        name: '衣物',
        items: [{ name: '冲锋衣' }, { name: '保暖层' }, { name: '换洗衣物' }, { name: '徒步鞋' }],
      },
      {
        name: '安全',
        items: [{ name: '急救包' }, { name: '驱蚊液' }, { name: '垃圾袋' }, { name: '备用电池' }],
      },
    ],
  },
]

export function groupsFromTemplate(template: ChecklistTemplate): ChecklistGroup[] {
  return template.groups.map((group) => ({
    id: newId(),
    name: group.name,
    items: group.items.map((item) => ({
      id: newId(),
      name: item.name,
      qty: item.qty ?? '1',
    })),
  }))
}
