import { createBrowserRouter, createHashRouter, Navigate, useSearchParams } from 'react-router-dom'
import { isLocalMode } from '@/lib/repo'
import DefaultLayout from '@/layouts/DefaultLayout'
import Home from '@/pages/Home'
import LoginPage from '@/pages/Login'
import { RequireAuth } from '@/lib/auth'
import MarkdownReaderPage from '@/tools/markdown-reader'

/** 旧的拼图与切图入口已合并进图片处理，保留原 ?tab=long 的落点 */
function ComposeRedirect() {
  const [params] = useSearchParams()
  const tab = params.get('tab') === 'long' ? 'long' : 'grid'
  return <Navigate to={`/tools/image-tools?tab=${tab}`} replace />
}

const routes = [
  { path: '/login', element: <LoginPage /> },
  {
    // 公开只读页：不登录也能看，链接即凭证
    path: '/s/checklist/:token',
    lazy: () =>
      import('@/pages/ChecklistSharePage').then((module) => ({
        Component: module.default,
      })),
  },
  {
    // 公开只读页：不登录也能看，链接即凭证
    path: '/s/:token',
    lazy: () =>
      import('@/pages/SharePage').then((module) => ({
        Component: module.default,
      })),
  },
  {
    // 文件中转站公开下载页：链接即凭证
    path: '/t/:token',
    lazy: () =>
      import('@/pages/TransferPage').then((module) => ({
        Component: module.default,
      })),
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <DefaultLayout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Home /> },
      {
        path: 'tools/image-tools',
        lazy: () => import('@/tools/image-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/image-compose',
        element: <ComposeRedirect />,
      },
      {
        path: 'tools/qr-tools',
        lazy: () => import('@/tools/qr-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/sheet-tools',
        lazy: () => import('@/tools/sheet-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/ebook-reader',
        lazy: () => import('@/tools/ebook-reader').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/packing-list',
        lazy: () => import('@/tools/packing-list').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/packing-list/:id',
        lazy: () =>
          import('@/tools/packing-list/ChecklistPage').then((module) => ({
            Component: module.default,
          })),
      },
      {
        path: 'settings/ai',
        lazy: () => import('@/pages/AiSettings').then((module) => ({ Component: module.default })),
      },
      {
        path: 'tools/text-tools',
        lazy: () => import('@/tools/text-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/pdf-tools',
        lazy: () => import('@/tools/pdf-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/archive-tools',
        lazy: () => import('@/tools/archive-tools').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/file-transfer',
        lazy: () => import('@/tools/file-transfer').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/office-convert',
        lazy: () => import('@/tools/office-convert').then(module => ({ Component: module.default })),
      },
      {
        path: 'tools/markdown-reader',
        element: <MarkdownReaderPage />,
      },
      {
        // 管理后台：页面内部再校验一次 role，非管理员看到提示而不是空白
        path: 'admin',
        lazy: () => import('@/pages/Admin').then((module) => ({ Component: module.default })),
      },
      {
        // 阅读页单独分包：react-markdown / katex / shiki 都不进列表页首屏
        path: 'tools/markdown-reader/:id',
        lazy: () =>
          import('@/tools/markdown-reader/ReaderPage').then((module) => ({
            Component: module.default,
          })),
      },
    ],
  },
]

// 纯前端版用 hash 路由：不依赖服务端重写规则，静态托管甚至本地文件都能打开
export const router = isLocalMode ? createHashRouter(routes) : createBrowserRouter(routes)
