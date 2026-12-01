import { createBrowserRouter } from 'react-router-dom'
import DefaultLayout from '@/layouts/DefaultLayout'
import Home from '@/pages/Home'
import MarkdownReaderPage from '@/tools/markdown-reader'

export const router = createBrowserRouter([
  {
    path: '/',
    element: <DefaultLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: 'tools/markdown-reader', element: <MarkdownReaderPage /> },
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
])
