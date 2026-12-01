# Frontend

Vite + React + TypeScript。工具站主体在这里。

## 源码分层

```
src/
├── main.tsx              应用入口
├── App.tsx               根组件
├── router/               路由表：工具页面按 registry 自动挂载
├── layouts/              全局布局（侧栏、页头、主题切换）
├── pages/                非工具类页面（首页、关于、404）
├── tools/                每个工具一个目录
│   ├── registry.ts       工具注册表（名称、slug、状态、图标）
│   └── markdown-reader/  Markdown 阅读器（首个工具）
├── components/           与具体工具无关的通用组件、设计系统实现
├── lib/
│   ├── api/              后端接口层，唯一出网口
│   └── md/               Markdown 解析管线（可复用给其他工具）
└── styles/               全局样式、设计令牌、主题变量
```

## 已接入

- 依赖已安装（`pnpm install`），`pnpm build` 通过
- `lib/md` 已实现目录提取与标题去重
- 渲染：react-markdown + remark-gfm + remark-math + rehype-katex + rehype-slug + shiki
- 后端接口经 `lib/api/client.ts` 统一访问，开发时由 Vite 代理到 `127.0.0.1:18080`
