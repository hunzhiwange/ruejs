import ComponentImportGuide from './ComponentImportGuide'
import type { FC } from '@rue-js/rue'
import { ref } from '@rue-js/rue'
import SidebarPlayground from '../site/SidebarPlaygroundDesign'
import Code from '../site/components/Code'
import { Badge, Menu, Tabs } from '@rue-js/design'
interface ApiRow {
  prop: string
  description: string
  type: string
  defaultValue: string
}

const ApiTableRow: FC<{ row: ApiRow }> = ({ row }) => (
  <tr>
    <td>
      <code>{row.prop}</code>
    </td>
    <td>{row.description}</td>
    <td>
      <code>{row.type}</code>
    </td>
    <td>
      <code>{row.defaultValue}</code>
    </td>
  </tr>
)

const ApiTable: FC<{ rows: ApiRow[] }> = ({ rows }) => {
  return (
    <div className="not-prose overflow-x-auto rounded-box border border-base-300 bg-base-100">
      <table className="table table-zebra">
        <thead>
          <tr>
            <th>属性</th>
            <th>说明</th>
            <th>类型</th>
            <th>默认值</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <ApiTableRow key={row.prop} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

const menuItemLinkApiRows: ApiRow[] = [
  {
    prop: 'as',
    description:
      '指定交互节点类型；传入 to / href 时通常保持默认 a，纯动作项可改成 button 或 span。',
    type: "'a' | 'button' | 'span'",
    defaultValue: "'a'",
  },
  {
    prop: 'href',
    description: '外链或普通锚点地址；存在 href 且未传 to 时渲染原生 a 标签。',
    type: 'string',
    defaultValue: '-',
  },
  {
    prop: 'to',
    description: 'Rue Router 路由地址；传入后渲染 RouterLink，适合站内导航菜单。',
    type: 'string',
    defaultValue: '-',
  },
  {
    prop: 'target / rel',
    description: '外链透传属性；target="_blank" 且未传 rel 时，会自动补上安全的 rel。',
    type: 'string',
    defaultValue: '-',
  },
  {
    prop: 'title',
    description: '透传到交互节点的 title，适合长文案或补充说明。',
    type: 'string',
    defaultValue: '-',
  },
  {
    prop: 'disabled',
    description: '禁用点击与导航；会移除 href / to 的实际跳转并输出 aria-disabled。',
    type: 'boolean',
    defaultValue: 'false',
  },
  {
    prop: 'onClick',
    description: '点击回调；可与 href / to 共用，也可配合 preventDefault 自定义拦截逻辑。',
    type: '(event: MouseEvent) => void',
    defaultValue: '-',
  },
  {
    prop: 'icon / extra',
    description: '菜单项前置图标与右侧补充内容，适合链接导航里展示状态、快捷键或徽标。',
    type: 'any',
    defaultValue: '-',
  },
]

const MenuDemo: FC = () => {
  const tRecommended = ref<'preview' | 'code'>('preview')
  const tMultipleEnhanced = ref<'preview' | 'code'>('preview')
  const tCompoundEnhanced = ref<'preview' | 'code'>('preview')
  const tBasic = ref<'preview' | 'code'>('preview')
  const tResponsive = ref<'preview' | 'code'>('preview')
  const tIconOnly = ref<'preview' | 'code'>('preview')
  const tIconOnlyH = ref<'preview' | 'code'>('preview')
  const tIconOnlyTooltip = ref<'preview' | 'code'>('preview')
  const tIconOnlyHTooltip = ref<'preview' | 'code'>('preview')
  const tSizes = ref<'preview' | 'code'>('preview')
  const tDisabled = ref<'preview' | 'code'>('preview')
  const tIcons = ref<'preview' | 'code'>('preview')
  const tIconsBadge = ref<'preview' | 'code'>('preview')
  const tNoPadRadius = ref<'preview' | 'code'>('preview')
  const tTitle = ref<'preview' | 'code'>('preview')
  const tTitleParent = ref<'preview' | 'code'>('preview')
  const tSubmenu = ref<'preview' | 'code'>('preview')
  const tCollapsible = ref<'preview' | 'code'>('preview')
  const tDropdownClassJS = ref<'preview' | 'code'>('preview')
  const tFileTree = ref<'preview' | 'code'>('preview')
  const tActiveItem = ref<'preview' | 'code'>('preview')
  const tHorizontal = ref<'preview' | 'code'>('preview')
  const tHorizontalSubmenu = ref<'preview' | 'code'>('preview')
  const tMega = ref<'preview' | 'code'>('preview')
  const tCollapsibleResponsive = ref<'preview' | 'code'>('preview')
  const tArray = ref<'preview' | 'code'>('preview')
  const tArrayInternal = ref<'preview' | 'code'>('preview')
  const tNavigation = ref<'preview' | 'code'>('preview')
  const recommendedSelectedKey = ref('overview')
  const recommendedOpenKeys = ref<string[]>(['workspace'])
  const compoundSelectedKeys = ref<string[]>(['profile'])
  const compoundOpenKeys = ref<string[]>(['settings'])
  const recommendedMenuClassName =
    "bg-base-200 rounded-box w-80 [&_button[aria-expanded='true'].menu-active]:!bg-transparent [&_button[aria-expanded='true'].menu-active]:!text-base-content"
  const fileTreeMenuClassName =
    'bg-base-200 rounded-box max-w-xs w-full [&_button>span]:inline-flex [&_button>span]:items-center [&_button>span]:gap-2 [&_button>span>svg]:shrink-0 [&_summary]:flex [&_summary]:items-center [&_summary]:gap-2 [&_summary>svg]:shrink-0'

  const toggleDropdownByClass = (event: MouseEvent) => {
    const toggle = event.currentTarget as HTMLElement | null
    const dropdown = toggle?.nextElementSibling as HTMLElement | null
    if (!toggle || !dropdown) return
    const nextOpen = !toggle.classList.contains('menu-dropdown-show')
    toggle.classList.toggle('menu-dropdown-show', nextOpen)
    dropdown.classList.toggle('menu-dropdown-show', nextOpen)
    toggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false')
  }

  const menuData = [
    {
      label: 'Solutions',
      children: ['Design', 'Development', 'Hosting', 'Domain register'],
    },
    {
      label: 'Enterprise',
      children: ['CRM software', 'Marketing management', 'Security', 'Consulting'],
    },
    {
      label: 'Products',
      children: [
        'UI Kit',
        'WordPress themes',
        'WordPress plugins',
        {
          label: 'Open source',
          children: ['Auth management system', 'VScode theme', 'Color picker app'],
        },
      ],
    },
    {
      label: 'Company',
      children: ['About us', 'Contact us', 'Privacy policy', 'Press kit'],
    },
  ]

  const menuItems = [
    { kind: 'title', children: 'Main' },
    {
      kind: 'item',
      children: 'Solutions',
      submenu: {
        items: ['Design', 'Development', 'Hosting', 'Domain register'].map(t => ({
          kind: 'item',
          children: t,
        })),
      },
    },
    {
      kind: 'item',
      children: 'Enterprise',
      dropdownToggle: { children: 'More' },
      dropdown: {
        visible: true,
        items: ['CRM software', 'Marketing management', 'Security', 'Consulting'].map(t => ({
          kind: 'item',
          children: t,
        })),
      },
    },
    {
      kind: 'item',
      children: 'Products',
      submenu: {
        items: [
          { kind: 'item', children: 'UI Kit' },
          { kind: 'item', children: 'WordPress themes' },
          { kind: 'item', children: 'WordPress plugins' },
          {
            kind: 'item',
            children: 'Open source',
            submenu: {
              items: ['Auth management system', 'VScode theme', 'Color picker app'].map(t => ({
                kind: 'item',
                children: t,
              })),
            },
          },
        ],
      },
    },
    {
      kind: 'item',
      children: 'Company',
      submenu: {
        items: ['About us', 'Contact us', 'Privacy policy', 'Press kit'].map(t => ({
          kind: 'item',
          children: t,
        })),
      },
    },
  ] as any

  const recommendedItems = [
    {
      type: 'group',
      label: 'Console',
      children: [
        {
          key: 'overview',
          label: 'Overview',
          icon: <span className="inline-flex h-2.5 w-2.5 rounded-full bg-primary" />,
          extra: (
            <Badge size="xs" variant="info">
              Live
            </Badge>
          ),
        },
        {
          type: 'submenu',
          key: 'workspace',
          label: 'Workspace',
          icon: <span className="inline-flex h-2.5 w-2.5 rounded-full bg-secondary" />,
          children: [
            { key: 'projects', label: 'Projects' },
            { key: 'deployments', label: 'Deployments' },
            {
              key: 'activity',
              label: 'Activity Feed',
              extra: (
                <Badge size="xs" variant="warning">
                  12
                </Badge>
              ),
            },
          ],
        },
      ],
    },
    { type: 'divider' },
    {
      type: 'group',
      label: 'Team',
      children: [
        {
          key: 'billing',
          label: 'Billing',
          extra: 'Cmd+B',
        },
        {
          key: 'members',
          label: 'Members',
          extra: (
            <Badge size="xs" variant="success">
              8
            </Badge>
          ),
        },
        {
          key: 'danger-zone',
          label: 'Danger Zone',
          danger: true,
        },
      ],
    },
  ] as any

  const multipleItems = [
    {
      type: 'group',
      label: 'Inbox',
      children: [
        {
          key: 'mentions',
          label: 'Mentions',
          extra: (
            <Badge size="xs" variant="error">
              3
            </Badge>
          ),
        },
        {
          key: 'reviews',
          label: 'Code Reviews',
          extra: (
            <Badge size="xs" variant="warning">
              5
            </Badge>
          ),
        },
      ],
    },
    { type: 'divider', dashed: true },
    {
      type: 'group',
      label: 'Archive',
      children: [
        { key: 'archived', label: 'Archived Threads' },
        { key: 'muted', label: 'Muted Channels', disabled: true },
      ],
    },
  ] as any

  return (
    <SidebarPlayground>
      <div className="max-w-none prose prose-sm md:prose-base">
        <h1>Menu 菜单</h1>
        <p className="text-sm mt-3 mb-3">
          Menu 用于垂直或水平展示导航链接。它同时支持组合静态结构，以及 `items / selectedKeys /
          openKeys / group / divider / extra` 等数据驱动 API。
        </p>
        <ComponentImportGuide name="Menu" subpath="menu" />

        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 推荐：items 数据驱动导航
          </h2>
          <p className="mb-3 text-sm text-base-content/70">
            适合后台导航、设置菜单、侧边栏这类需要受控选中态和展开态的场景。
          </p>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tRecommended.value}
            onChange={k => (tRecommended.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tRecommended.value === 'preview' ? (
            <Menu
              mode="inline"
              className={recommendedMenuClassName}
              items={recommendedItems}
              selectedKeys={[recommendedSelectedKey.value]}
              openKeys={recommendedOpenKeys.value}
              onSelect={info => (recommendedSelectedKey.value = String(info.key))}
              onOpenChange={keys => (recommendedOpenKeys.value = keys as string[])}
            />
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`import { Badge, Menu } from '@rue-js/design'
import { ref } from '@rue-js/rue';

const selectedKey = ref('overview');
const openKeys = ref(['workspace']);

const items = [
  {
    type: 'group', label: 'Console', children: [
      {
        key: 'overview', label: 'Overview', icon: <span className="inline-flex h-2.5 w-2.5 rounded-full bg-primary" />, extra: <Badge size="xs" variant="info">Live</Badge>, }, {
        type: 'submenu', key: 'workspace', label: 'Workspace', icon: <span className="inline-flex h-2.5 w-2.5 rounded-full bg-secondary" />, children: [
          { key: 'projects', label: 'Projects' }, { key: 'deployments', label: 'Deployments' }, { key: 'activity', label: 'Activity Feed', extra: <Badge size="xs" variant="warning">12</Badge> }, ], }, ], }, { type: 'divider' }, {
    type: 'group', label: 'Team', children: [
      { key: 'billing', label: 'Billing', extra: 'Cmd+B' }, { key: 'members', label: 'Members', extra: <Badge size="xs" variant="success">8</Badge> }, { key: 'danger-zone', label: 'Danger Zone', danger: true }, ], }, ];

<Menu
  mode="inline"
  className="bg-base-200 rounded-box w-80 [&_button[aria-expanded='true'].menu-active]:!bg-transparent [&_button[aria-expanded='true'].menu-active]:!text-base-content"
  items={items}
  selectedKeys={[selectedKey.value]}
  openKeys={openKeys.value}
  onSelect={info => (selectedKey.value = String(info.key))}
  onOpenChange={keys => (openKeys.value = keys as string[])}
/>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 推荐：多选、分组与分割线
          </h2>
          <p className="mb-3 text-sm text-base-content/70">
            沿着常见菜单组件的 `multiple + group + divider` 思路，适合消息筛选、标签面板一类场景。
          </p>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tMultipleEnhanced.value}
            onChange={k => (tMultipleEnhanced.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tMultipleEnhanced.value === 'preview' ? (
            <Menu
              className="bg-base-200 rounded-box w-80"
              items={multipleItems}
              multiple
              defaultSelectedKeys={['mentions', 'archived']}
            />
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`const items = [
  {
    type: 'group', label: 'Inbox', children: [
      { key: 'mentions', label: 'Mentions', extra: <Badge size="xs" variant="error">3</Badge> }, { key: 'reviews', label: 'Code Reviews', extra: <Badge size="xs" variant="warning">5</Badge> }, ], }, { type: 'divider', dashed: true }, {
    type: 'group', label: 'Archive', children: [
      { key: 'archived', label: 'Archived Threads' }, { key: 'muted', label: 'Muted Channels', disabled: true }, ], }, ];

<Menu
  className="bg-base-200 rounded-box w-80"
  items={items}
  multiple
  defaultSelectedKeys={['mentions', 'archived']}
/>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 推荐：组合式语义 API
          </h2>
          <p className="mb-3 text-sm text-base-content/70">
            如果你更喜欢手写 JSX 结构，可以直接使用 `Menu.SubMenu / Menu.ItemGroup / Menu.Divider`。
          </p>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tCompoundEnhanced.value}
            onChange={k => (tCompoundEnhanced.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tCompoundEnhanced.value === 'preview' ? (
            <Menu
              className="bg-base-200 rounded-box w-80"
              selectedKeys={compoundSelectedKeys.value}
              openKeys={compoundOpenKeys.value}
              onSelect={info => (compoundSelectedKeys.value = info.selectedKeys as string[])}
              onOpenChange={keys => (compoundOpenKeys.value = keys as string[])}
            >
              <Menu.ItemGroup title="Account">
                <Menu.Item
                  eventKey="profile"
                  icon={<span className="inline-flex h-2.5 w-2.5 rounded-full bg-primary" />}
                >
                  Profile
                </Menu.Item>
                <Menu.Item eventKey="notifications" extra={<Badge size="xs">2</Badge>}>
                  Notifications
                </Menu.Item>
              </Menu.ItemGroup>
              <Menu.Divider />
              <Menu.SubMenu
                eventKey="settings"
                title="Settings"
                icon={<span className="inline-flex h-2.5 w-2.5 rounded-full bg-accent" />}
              >
                <Menu.Item eventKey="security">Security</Menu.Item>
                <Menu.Item eventKey="tokens" extra="Beta">
                  API Tokens
                </Menu.Item>
              </Menu.SubMenu>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`const selectedKeys = ref(['profile']);
const openKeys = ref(['settings']);

<Menu
  className="bg-base-200 rounded-box w-80"
  selectedKeys={selectedKeys.value}
  openKeys={openKeys.value}
  onSelect={info => (selectedKeys.value = info.selectedKeys as string[])}
  onOpenChange={keys => (openKeys.value = keys as string[])}
>
  <Menu.ItemGroup title="Account">
    <Menu.Item eventKey="profile" icon={<span className="inline-flex h-2.5 w-2.5 rounded-full bg-primary" />}>
      Profile
    </Menu.Item>
    <Menu.Item eventKey="notifications" extra={<Badge size="xs">2</Badge>}>
      Notifications
    </Menu.Item>
  </Menu.ItemGroup>
  <Menu.Divider />
  <Menu.SubMenu
    eventKey="settings"
    title="Settings"
    icon={<span className="inline-flex h-2.5 w-2.5 rounded-full bg-accent" />}
  >
    <Menu.Item eventKey="security">Security</Menu.Item>
    <Menu.Item eventKey="tokens" extra="Beta">API Tokens</Menu.Item>
  </Menu.SubMenu>
</Menu>`}
            />
          )}
        </div>
        <div className="my-8 rounded-box border border-base-300/60 bg-base-100 px-4 py-3 text-sm text-base-content/70 not-prose">
          下面的示例全部使用 Rue 当前静态/基础结构写法，用于展示 daisyUI 风格能力与覆盖范围。
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 导航跳转</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tNavigation.value}
            onChange={k => (tNavigation.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tNavigation.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item to="/examples/hello-world">路由跳转到 Hello World</Menu.Item>
              <Menu.Item href="https://example.com" target="_blank" rel="noreferrer">
                跳转到外部网站
              </Menu.Item>
              <Menu.Item onClick={() => alert('clicked')}>点击执行逻辑</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`import { Menu } from '@rue-js/design'
<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item to="/examples/hello-world">路由跳转到 Hello World</Menu.Item>
  <Menu.Item href="https://example.com" target="_blank" rel="noreferrer">跳转到外部网站</Menu.Item>
  <Menu.Item onClick={() => alert('clicked')}>点击执行逻辑</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # Menu 通过数据渲染（数组）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tArray.value}
            onChange={k => (tArray.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tArray.value === 'preview' ? (
            <Menu
              items={menuItems}
              className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max"
            />
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`import { Menu } from '@rue-js/design'
const menuData = [
  { label: 'Solutions', children: ['Design', 'Development', 'Hosting', 'Domain register'] },
  { label: 'Enterprise', children: ['CRM software', 'Marketing management', 'Security', 'Consulting'] },
  {
    label: 'Products',
    children: [
      'UI Kit',
      'WordPress themes',
      'WordPress plugins',
      { label: 'Open source', children: ['Auth management system', 'VScode theme', 'Color picker app'] },
    ],
  },
  { label: 'Company', children: ['About us', 'Contact us', 'Privacy policy', 'Press kit'] },
];
<Menu className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max">
  {menuData.map((g, i) => (
    <li key={i}>
      <Menu.Item>{g.label}</Menu.Item>
      <Menu.Submenu>
        {g.children.map((c, j) =>
          typeof c === 'string' ? (
            <Menu.Item key={j}>{c}</Menu.Item>
          ) : (
            <li key={j}>
              <Menu.Item>{c.label}</Menu.Item>
              <Menu.Submenu>
                {c.children.map((x, k) => (
                  <Menu.Item key={k}>{x}</Menu.Item>
                ))}
              </Menu.Submenu>
            </li>
          )
        )}
      </Menu.Submenu>
    </li>
  ))}
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # Menu 通过数据渲染（数组，组件内部）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tArrayInternal.value}
            onChange={k => (tArrayInternal.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tArrayInternal.value === 'preview' ? (
            <Menu
              items={menuItems}
              className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max"
            />
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`import { Menu } from '@rue-js/design'
const menuItems = [
  { kind: 'title', children: 'Main' },
  { kind: 'item', children: 'Solutions', submenu: { items: ['Design', 'Development', 'Hosting', 'Domain register'].map(t => ({ kind: 'item', children: t })) } },
  { kind: 'item', children: 'Enterprise', dropdownToggle: { children: 'More' }, dropdown: { visible: true, items: ['CRM software', 'Marketing management', 'Security', 'Consulting'].map(t => ({ kind: 'item', children: t })) } },
  { kind: 'item', children: 'Products', submenu: { items: [
    { kind: 'item', children: 'UI Kit' },
    { kind: 'item', children: 'WordPress themes' },
    { kind: 'item', children: 'WordPress plugins' },
    { kind: 'item', children: 'Open source', submenu: { items: ['Auth management system', 'VScode theme', 'Color picker app'].map(t => ({ kind: 'item', children: t })) } },
  ] } },
  { kind: 'item', children: 'Company', submenu: { items: ['About us', 'Contact us', 'Privacy policy', 'Press kit'].map(t => ({ kind: 'item', children: t })) } },
];
<Menu items={menuItems} className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max" />`}
            />
          )}
        </div>

        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># Menu</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tBasic.value}
            onChange={k => (tBasic.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tBasic.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item as="button">Item 1</Menu.Item>
              <Menu.Item as="button">Item 2</Menu.Item>
              <Menu.Item as="button">Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item as="button">Item 1</Menu.Item>
  <Menu.Item as="button">Item 2</Menu.Item>
  <Menu.Item as="button">Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 响应式：小屏垂直，大屏水平
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tResponsive.value}
            onChange={k => (tResponsive.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tResponsive.value === 'preview' ? (
            <Menu className="menu-vertical lg:menu-horizontal bg-base-200 rounded-box">
              <Menu.Item as="button">Item 1</Menu.Item>
              <Menu.Item as="button">Item 2</Menu.Item>
              <Menu.Item as="button">Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="menu-vertical lg:menu-horizontal bg-base-200 rounded-box">
  <Menu.Item as="button">Item 1</Menu.Item>
  <Menu.Item as="button">Item 2</Menu.Item>
  <Menu.Item as="button">Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 仅图标</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIconOnly.value}
            onChange={k => (tIconOnly.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIconOnly.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box">
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box">
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 仅图标（水平）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIconOnlyH.value}
            onChange={k => (tIconOnlyH.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIconOnlyH.value === 'preview' ? (
            <Menu direction="horizontal" className="bg-base-200 rounded-box">
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu direction="horizontal" className="bg-base-200 rounded-box">
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 仅图标（带 tooltip）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIconOnlyTooltip.value}
            onChange={k => (tIconOnlyTooltip.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIconOnlyTooltip.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box">
              <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Home">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0 h6"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Details">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Stats">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0 a2 2 0 002 2h2a2 2 0 002-2m0 0 V5a2 2 0 012-2h2a2 2 0 012 2v14 a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box">
  <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Home">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0 a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4 a1 1 0 001 1m-6 0 h6" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Details">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button" className="tooltip tooltip-right" data-tip="Stats">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6 a2 2 0 002 2h2a2 2 0 002-2zm0 0 V9a2 2 0 012-2h2 a2 2 0 012 2v10m-6 0 a2 2 0 002 2h2 a2 2 0 002-2m0 0 V5 a2 2 0 012-2h2 a2 2 0 012 2v14 a2 2 0 01-2 2h-2 a2 2 0 01-2-2z" />
    </svg>
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 仅图标（水平，tooltip）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIconOnlyHTooltip.value}
            onChange={k => (tIconOnlyHTooltip.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIconOnlyHTooltip.value === 'preview' ? (
            <Menu direction="horizontal" className="bg-base-200 rounded-box mt-6">
              <Menu.Item as="button" className="tooltip" data-tip="Home">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0 a1 1 0 001-1v-4a1 1 0 011-1h2 a1 1 0 011 1v4 a1 1 0 001 1m-6 0 h6"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button" className="tooltip" data-tip="Details">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </Menu.Item>
              <Menu.Item as="button" className="tooltip" data-tip="Stats">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6 a2 2 0 002 2h2 a2 2 0 002-2zm0 0 V9 a2 2 0 012-2h2 a2 2 0 012 2v10m-6 0 a2 2 0 002 2h2 a2 2 0 002-2m0 0 V5 a2 2 0 012-2h2 a2 2 0 012 2v14 a2 2 0 01-2 2h-2 a2 2 0 01-2-2z"
                  />
                </svg>
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu direction="horizontal" className="bg-base-200 rounded-box mt-6">
  <Menu.Item as="button" className="tooltip" data-tip="Home">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0 a1 1 0 001-1v-4a1 1 0 011-1h2 a1 1 0 011 1v4 a1 1 0 001 1m-6 0 h6" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button" className="tooltip" data-tip="Details">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  </Menu.Item>
  <Menu.Item as="button" className="tooltip" data-tip="Stats">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6 a2 2 0 002 2h2 a2 2 0 002-2zm0 0 V9 a2 2 0 012-2h2 a2 2 0 012 2v10m-6 0 a2 2 0 002 2h2 a2 2 0 002-2m0 0 V5 a2 2 0 012-2h2 a2 2 0 012 2v14 a2 2 0 01-2 2h-2 a2 2 0 01-2-2z" />
    </svg>
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># Menu 尺寸</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tSizes.value}
            onChange={k => (tSizes.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tSizes.value === 'preview' ? (
            <div className="grid gap-6">
              <Menu size="xs" className="bg-base-200 rounded-box w-56">
                <Menu.Item as="button">Xsmall 1</Menu.Item>
                <Menu.Item as="button">Xsmall 2</Menu.Item>
              </Menu>
              <Menu size="sm" className="bg-base-200 rounded-box w-56">
                <Menu.Item as="button">Small 1</Menu.Item>
                <Menu.Item as="button">Small 2</Menu.Item>
              </Menu>
              <Menu size="md" className="bg-base-200 rounded-box w-56">
                <Menu.Item as="button">Medium 1</Menu.Item>
                <Menu.Item as="button">Medium 2</Menu.Item>
              </Menu>
              <Menu size="lg" className="bg-base-200 rounded-box w-56">
                <Menu.Item as="button">Large 1</Menu.Item>
                <Menu.Item as="button">Large 2</Menu.Item>
              </Menu>
              <Menu size="xl" className="bg-base-200 rounded-box w-56">
                <Menu.Item as="button">Xlarge 1</Menu.Item>
                <Menu.Item as="button">Xlarge 2</Menu.Item>
              </Menu>
            </div>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<div className="grid gap-6">
  <Menu size="xs" className="bg-base-200 rounded-box w-56">
    <Menu.Item as="button">Xsmall 1</Menu.Item>
    <Menu.Item as="button">Xsmall 2</Menu.Item>
  </Menu>
  <Menu size="sm" className="bg-base-200 rounded-box w-56">
    <Menu.Item as="button">Small 1</Menu.Item>
    <Menu.Item as="button">Small 2</Menu.Item>
  </Menu>
  <Menu size="md" className="bg-base-200 rounded-box w-56">
    <Menu.Item as="button">Medium 1</Menu.Item>
    <Menu.Item as="button">Medium 2</Menu.Item>
  </Menu>
  <Menu size="lg" className="bg-base-200 rounded-box w-56">
    <Menu.Item as="button">Large 1</Menu.Item>
    <Menu.Item as="button">Large 2</Menu.Item>
  </Menu>
  <Menu size="xl" className="bg-base-200 rounded-box w-56">
    <Menu.Item as="button">Xlarge 1</Menu.Item>
    <Menu.Item as="button">Xlarge 2</Menu.Item>
  </Menu>
</div>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 禁用项目</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tDisabled.value}
            onChange={k => (tDisabled.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tDisabled.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item as="button">Enabled item</Menu.Item>
              <Menu.Item as="button" liClassName="menu-disabled">
                disabled item
              </Menu.Item>
              <Menu.Item as="a" className="menu-disabled">
                disabled item
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item as="button">Enabled item</Menu.Item>
  <Menu.Item as="button" liClassName="menu-disabled">disabled item</Menu.Item>
  <Menu.Item as="a" className="menu-disabled">disabled item</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 带图标</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIcons.value}
            onChange={k => (tIcons.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIcons.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                  />
                </svg>
                Item 2
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                Item 1
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
                Item 3
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
    Item 2
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
    Item 1
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
    Item 3
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 带图标与徽章（响应式）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tIconsBadge.value}
            onChange={k => (tIconsBadge.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tIconsBadge.value === 'preview' ? (
            <Menu className="bg-base-200 lg:menu-horizontal rounded-box">
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                  />
                </svg>
                Inbox <Badge size="xs">99+</Badge>
              </Menu.Item>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-5 w-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
                Updates{' '}
                <Badge size="xs" variant="warning">
                  NEW
                </Badge>
              </Menu.Item>
              <Menu.Item as="button">
                Stats <Badge size="xs" variant="info" />
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 lg:menu-horizontal rounded-box">
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
    Inbox <Badge size="xs">99+</Badge>
  </Menu.Item>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
    Updates <Badge size="xs" variant="warning">NEW</Badge>
  </Menu.Item>
  <Menu.Item as="button">
    Stats <Badge size="xs" variant="info" />
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 去除内边距和圆角
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tNoPadRadius.value}
            onChange={k => (tNoPadRadius.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tNoPadRadius.value === 'preview' ? (
            <Menu className="bg-base-200 w-56 [&_li>*]:rounded-none p-0">
              <Menu.Item>Item 1</Menu.Item>
              <Menu.Item>Item 2</Menu.Item>
              <Menu.Item>Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 w-56 [&_li>*]:rounded-none p-0">
  <Menu.Item>Item 1</Menu.Item>
  <Menu.Item>Item 2</Menu.Item>
  <Menu.Item>Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 带标题</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tTitle.value}
            onChange={k => (tTitle.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tTitle.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Title>Title</Menu.Title>
              <Menu.Item>Item 1</Menu.Item>
              <Menu.Item>Item 2</Menu.Item>
              <Menu.Item>Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Title>Title</Menu.Title>
  <Menu.Item>Item 1</Menu.Item>
  <Menu.Item>Item 2</Menu.Item>
  <Menu.Item>Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 标题作为父级
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tTitleParent.value}
            onChange={k => (tTitleParent.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tTitleParent.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <li>
                <Menu.Title as="h2">Title</Menu.Title>
                <ul>
                  <Menu.Item>Item 1</Menu.Item>
                  <Menu.Item>Item 2</Menu.Item>
                  <Menu.Item>Item 3</Menu.Item>
                </ul>
              </li>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <li>
    <Menu.Title as="h2">Title</Menu.Title>
    <ul>
      <Menu.Item>Item 1</Menu.Item>
      <Menu.Item>Item 2</Menu.Item>
      <Menu.Item>Item 3</Menu.Item>
    </ul>
  </li>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 子菜单</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tSubmenu.value}
            onChange={k => (tSubmenu.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tSubmenu.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item as="button">Item 1</Menu.Item>
              <li>
                <Menu.Item as="button">Parent</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item as="button">Submenu 1</Menu.Item>
                  <Menu.Item as="button">Submenu 2</Menu.Item>
                  <li>
                    <Menu.Item as="button">Parent</Menu.Item>
                    <Menu.Submenu>
                      <Menu.Item as="button">Submenu 1</Menu.Item>
                      <Menu.Item as="button">Submenu 2</Menu.Item>
                    </Menu.Submenu>
                  </li>
                </Menu.Submenu>
              </li>
              <Menu.Item as="button">Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item as="button">Item 1</Menu.Item>
  <li>
    <Menu.Item as="button">Parent</Menu.Item>
    <Menu.Submenu>
      <Menu.Item as="button">Submenu 1</Menu.Item>
      <Menu.Item as="button">Submenu 2</Menu.Item>
      <li>
        <Menu.Item as="button">Parent</Menu.Item>
        <Menu.Submenu>
          <Menu.Item as="button">Submenu 1</Menu.Item>
          <Menu.Item as="button">Submenu 2</Menu.Item>
        </Menu.Submenu>
      </li>
    </Menu.Submenu>
  </li>
  <Menu.Item as="button">Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 可折叠子菜单
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tCollapsible.value}
            onChange={k => (tCollapsible.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tCollapsible.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item as="button">Item 1</Menu.Item>
              <li>
                <details open>
                  <summary>Parent</summary>
                  <ul>
                    <Menu.Item as="button">Submenu 1</Menu.Item>
                    <Menu.Item as="button">Submenu 2</Menu.Item>
                    <li>
                      <details open>
                        <summary>Parent</summary>
                        <ul>
                          <Menu.Item as="button">Submenu 1</Menu.Item>
                          <Menu.Item as="button">Submenu 2</Menu.Item>
                        </ul>
                      </details>
                    </li>
                  </ul>
                </details>
              </li>
              <Menu.Item as="button">Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item as="button">Item 1</Menu.Item>
  <li>
    <details open>
      <summary>Parent</summary>
      <ul>
        <Menu.Item as="button">Submenu 1</Menu.Item>
        <Menu.Item as="button">Submenu 2</Menu.Item>
        <li>
          <details open>
            <summary>Parent</summary>
            <ul>
              <Menu.Item as="button">Submenu 1</Menu.Item>
              <Menu.Item as="button">Submenu 2</Menu.Item>
            </ul>
          </details>
        </li>
      </ul>
    </details>
  </li>
  <Menu.Item as="button">Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 通过类名控制展开（JS）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tDropdownClassJS.value}
            onChange={k => (tDropdownClassJS.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tDropdownClassJS.value === 'preview' ? (
            <div className="grid gap-6">
              <Menu className="bg-base-200 rounded-box w-56">
                <Menu.Item>Item 1</Menu.Item>
                <li>
                  <Menu.DropdownToggle onClick={toggleDropdownByClass}>Parent</Menu.DropdownToggle>
                  <Menu.Dropdown>
                    <Menu.Item>Submenu 1</Menu.Item>
                    <Menu.Item>Submenu 2</Menu.Item>
                  </Menu.Dropdown>
                </li>
              </Menu>
              <Menu className="bg-base-200 rounded-box w-56">
                <Menu.Item>Item 1</Menu.Item>
                <li>
                  <Menu.DropdownToggle show onClick={toggleDropdownByClass}>
                    Parent
                  </Menu.DropdownToggle>
                  <Menu.Dropdown show>
                    <Menu.Item>Submenu 1</Menu.Item>
                    <Menu.Item>Submenu 2</Menu.Item>
                  </Menu.Dropdown>
                </li>
              </Menu>
            </div>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`import { Menu } from '@rue-js/design'

const toggleDropdownByClass = (event: MouseEvent) => {
  const toggle = event.currentTarget as HTMLElement | null;
  const dropdown = toggle?.nextElementSibling as HTMLElement | null;
  if (!toggle || !dropdown) return;
  const nextOpen = !toggle.classList.contains('menu-dropdown-show');
  toggle.classList.toggle('menu-dropdown-show', nextOpen);
  dropdown.classList.toggle('menu-dropdown-show', nextOpen);
  toggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
};

<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item>Item 1</Menu.Item>
  <li>
    <Menu.DropdownToggle onClick={toggleDropdownByClass}>Parent</Menu.DropdownToggle>
    <Menu.Dropdown>
      <Menu.Item>Submenu 1</Menu.Item>
      <Menu.Item>Submenu 2</Menu.Item>
    </Menu.Dropdown>
  </li>
</Menu>

<Menu className="bg-base-200 rounded-box w-56">
  <Menu.Item>Item 1</Menu.Item>
  <li>
    <Menu.DropdownToggle show onClick={toggleDropdownByClass}>Parent</Menu.DropdownToggle>
    <Menu.Dropdown show>
      <Menu.Item>Submenu 1</Menu.Item>
      <Menu.Item>Submenu 2</Menu.Item>
    </Menu.Dropdown>
  </li>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 文件树</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tFileTree.value}
            onChange={k => (tFileTree.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tFileTree.value === 'preview' ? (
            <Menu size="xs" className={fileTreeMenuClassName}>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                  className="w-4 h-4"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                  />
                </svg>
                resume.pdf
              </Menu.Item>
              <li>
                <details open>
                  <summary>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                      className="w-4 h-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z"
                      />
                    </svg>
                    My Files
                  </summary>
                  <ul>
                    <Menu.Item as="button">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth={1.5}
                        stroke="currentColor"
                        className="w-4 h-4"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                        />
                      </svg>
                      Project-final.psd
                    </Menu.Item>
                    <Menu.Item as="button">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth={1.5}
                        stroke="currentColor"
                        className="w-4 h-4"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                        />
                      </svg>
                      Project-final-2.psd
                    </Menu.Item>
                    <li>
                      <details open>
                        <summary>
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                            strokeWidth={1.5}
                            stroke="currentColor"
                            className="w-4 h-4"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z"
                            />
                          </svg>
                          Images
                        </summary>
                        <ul>
                          <Menu.Item as="button">
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth={1.5}
                              stroke="currentColor"
                              className="w-4 h-4"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
                              />
                            </svg>
                            Screenshot1.png
                          </Menu.Item>
                          <Menu.Item as="button">
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              fill="none"
                              viewBox="0 0 24 24"
                              strokeWidth={1.5}
                              stroke="currentColor"
                              className="w-4 h-4"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
                              />
                            </svg>
                            Screenshot2.png
                          </Menu.Item>
                          <li>
                            <details open>
                              <summary>
                                <svg
                                  xmlns="http://www.w3.org/2000/svg"
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  strokeWidth={1.5}
                                  stroke="currentColor"
                                  className="w-4 h-4"
                                >
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z"
                                  />
                                </svg>
                                Others
                              </summary>
                              <ul>
                                <Menu.Item as="button">
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    strokeWidth={1.5}
                                    stroke="currentColor"
                                    className="w-4 h-4"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
                                    />
                                  </svg>
                                  Screenshot3.png
                                </Menu.Item>
                              </ul>
                            </details>
                          </li>
                        </ul>
                      </details>
                    </li>
                  </ul>
                </details>
              </li>
              <Menu.Item as="button">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                  className="w-4 h-4"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"
                  />
                </svg>
                reports-final-2.pdf
              </Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu
  size="xs"
  className="bg-base-200 rounded-box max-w-xs w-full [&_button>span]:inline-flex [&_button>span]:items-center [&_button>span]:gap-2 [&_button>span>svg]:shrink-0 [&_summary]:flex [&_summary]:items-center [&_summary]:gap-2 [&_summary>svg]:shrink-0"
>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
    resume.pdf
  </Menu.Item>
  <li>
    <details open>
      <summary>
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
        </svg>
        My Files
      </summary>
      <ul>
        <Menu.Item as="button">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
          </svg>
          Project-final.psd
        </Menu.Item>
        <Menu.Item as="button">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
          </svg>
          Project-final-2.psd
        </Menu.Item>
        <li>
          <details open>
            <summary>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
              </svg>
              Images
            </summary>
            <ul>
              <Menu.Item as="button">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
                </svg>
                Screenshot1.png
              </Menu.Item>
              <Menu.Item as="button">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
                </svg>
                Screenshot2.png
              </Menu.Item>
              <li>
                <details open>
                  <summary>
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 014.5 9.75h15A2.25 2.25 0 0121.75 12v.75m-8.69-6.44l-2.12-2.12a1.5 1.5 0 00-1.061-.44H4.5A2.25 2.25 0 002.25 6v12a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9a2.25 2.25 0 00-2.25-2.25h-5.379a1.5 1.5 0 01-1.06-.44z" />
                    </svg>
                    Others
                  </summary>
                  <ul>
                    <Menu.Item as="button">
                      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
                      </svg>
                      Screenshot3.png
                    </Menu.Item>
                  </ul>
                </details>
              </li>
            </ul>
          </details>
        </li>
      </ul>
    </details>
  </li>
  <Menu.Item as="button">
    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
    reports-final-2.pdf
  </Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 激活项</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tActiveItem.value}
            onChange={k => (tActiveItem.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tActiveItem.value === 'preview' ? (
            <Menu className="bg-base-200 rounded-box w-56">
              <Menu.Item>Item 1</Menu.Item>
              <Menu.Item className="menu-active">Item 2</Menu.Item>
              <Menu.Item>Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="bg-base-200 rounded-box w-56"><Menu.Item className="menu-active">Item 2</Menu.Item></Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 水平菜单</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tHorizontal.value}
            onChange={k => (tHorizontal.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tHorizontal.value === 'preview' ? (
            <Menu direction="horizontal" className="bg-base-200 rounded-box">
              <Menu.Item>Item 1</Menu.Item>
              <Menu.Item>Item 2</Menu.Item>
              <Menu.Item>Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu direction="horizontal" className="bg-base-200 rounded-box">
  <Menu.Item>Item 1</Menu.Item>
  <Menu.Item>Item 2</Menu.Item>
  <Menu.Item>Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold"># 水平子菜单</h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tHorizontalSubmenu.value}
            onChange={k => (tHorizontalSubmenu.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tHorizontalSubmenu.value === 'preview' ? (
            <Menu direction="horizontal" className="bg-base-200 rounded-box">
              <Menu.Item>Item 1</Menu.Item>
              <li>
                <Menu.Item>Parent</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item>Submenu 1</Menu.Item>
                  <Menu.Item>Submenu 2</Menu.Item>
                </Menu.Submenu>
              </li>
              <Menu.Item>Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu direction="horizontal" className="bg-base-200 rounded-box">
  <Menu.Item>Item 1</Menu.Item>
  <li>
    <Menu.Item>Parent</Menu.Item>
    <Menu.Submenu>
      <Menu.Item>Submenu 1</Menu.Item>
      <Menu.Item>Submenu 2</Menu.Item>
    </Menu.Submenu>
  </li>
  <Menu.Item>Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # Mega 菜单（响应式）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tMega.value}
            onChange={k => (tMega.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tMega.value === 'preview' ? (
            <Menu className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max">
              <li>
                <Menu.Item>Solutions</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item>Design</Menu.Item>
                  <Menu.Item>Development</Menu.Item>
                  <Menu.Item>Hosting</Menu.Item>
                  <Menu.Item>Domain register</Menu.Item>
                </Menu.Submenu>
              </li>
              <li>
                <Menu.Item>Enterprise</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item>CRM software</Menu.Item>
                  <Menu.Item>Marketing management</Menu.Item>
                  <Menu.Item>Security</Menu.Item>
                  <Menu.Item>Consulting</Menu.Item>
                </Menu.Submenu>
              </li>
              <li>
                <Menu.Item>Products</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item>UI Kit</Menu.Item>
                  <Menu.Item>WordPress themes</Menu.Item>
                  <Menu.Item>WordPress plugins</Menu.Item>
                  <li>
                    <Menu.Item>Open source</Menu.Item>
                    <Menu.Submenu>
                      <Menu.Item>Auth management system</Menu.Item>
                      <Menu.Item>VScode theme</Menu.Item>
                      <Menu.Item>Color picker app</Menu.Item>
                    </Menu.Submenu>
                  </li>
                </Menu.Submenu>
              </li>
              <li>
                <Menu.Item>Company</Menu.Item>
                <Menu.Submenu>
                  <Menu.Item>About us</Menu.Item>
                  <Menu.Item>Contact us</Menu.Item>
                  <Menu.Item>Privacy policy</Menu.Item>
                  <Menu.Item>Press kit</Menu.Item>
                </Menu.Submenu>
              </li>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="xl:menu-horizontal bg-base-200 rounded-box lg:min-w-max">
  <li>
    <Menu.Item>Solutions</Menu.Item>
    <Menu.Submenu>
      <Menu.Item>Design</Menu.Item>
      <Menu.Item>Development</Menu.Item>
      <Menu.Item>Hosting</Menu.Item>
      <Menu.Item>Domain register</Menu.Item>
    </Menu.Submenu>
  </li>
  <li>
    <Menu.Item>Enterprise</Menu.Item>
    <Menu.Submenu>
      <Menu.Item>CRM software</Menu.Item>
      <Menu.Item>Marketing management</Menu.Item>
      <Menu.Item>Security</Menu.Item>
      <Menu.Item>Consulting</Menu.Item>
    </Menu.Submenu>
  </li>
  <li>
    <Menu.Item>Products</Menu.Item>
    <Menu.Submenu>
      <Menu.Item>UI Kit</Menu.Item>
      <Menu.Item>WordPress themes</Menu.Item>
      <Menu.Item>WordPress plugins</Menu.Item>
      <li>
        <Menu.Item>Open source</Menu.Item>
        <Menu.Submenu>
          <Menu.Item>Auth management system</Menu.Item>
          <Menu.Item>VScode theme</Menu.Item>
          <Menu.Item>Color picker app</Menu.Item>
        </Menu.Submenu>
      </li>
    </Menu.Submenu>
  </li>
  <li>
    <Menu.Item>Company</Menu.Item>
    <Menu.Submenu>
      <Menu.Item>About us</Menu.Item>
      <Menu.Item>Contact us</Menu.Item>
      <Menu.Item>Privacy policy</Menu.Item>
      <Menu.Item>Press kit</Menu.Item>
    </Menu.Submenu>
  </li>
</Menu>`}
            />
          )}
        </div>
        <div className="component-preview not-prose text-base-content my-6 lg:my-12">
          <h2 className="component-preview-title mt-2 mb-1 text-lg font-semibold">
            # 可折叠（响应式）
          </h2>
          <Tabs
            style="box"
            items={[
              { key: 'preview', label: '预览' },
              { key: 'code', label: 'JSX代码' },
            ]}
            activeKey={tCollapsibleResponsive.value}
            onChange={k => (tCollapsibleResponsive.value = k as 'preview' | 'code')}
            className="mb-3"
          />
          {tCollapsibleResponsive.value === 'preview' ? (
            <Menu className="lg:menu-horizontal bg-base-200 rounded-box lg:mb-64">
              <Menu.Item as="button">Item 1</Menu.Item>
              <li>
                <details open>
                  <summary>Parent item</summary>
                  <ul>
                    <Menu.Item as="button">Submenu 1</Menu.Item>
                    <Menu.Item as="button">Submenu 2</Menu.Item>
                    <li>
                      <details open>
                        <summary>Parent</summary>
                        <ul>
                          <Menu.Item as="button">item 1</Menu.Item>
                          <Menu.Item as="button">item 2</Menu.Item>
                        </ul>
                      </details>
                    </li>
                  </ul>
                </details>
              </li>
              <Menu.Item as="button">Item 3</Menu.Item>
            </Menu>
          ) : (
            <Code
              className="mt-2"
              lang="tsx"
              code={`<Menu className="lg:menu-horizontal bg-base-200 rounded-box lg:mb-64">
  <Menu.Item as="button">Item 1</Menu.Item>
  <li>
    <details open>
      <summary>Parent item</summary>
      <ul>
        <Menu.Item as="button">Submenu 1</Menu.Item>
        <Menu.Item as="button">Submenu 2</Menu.Item>
        <li>
          <details open>
            <summary>Parent</summary>
            <ul>
              <Menu.Item as="button">item 1</Menu.Item>
              <Menu.Item as="button">item 2</Menu.Item>
            </ul>
          </details>
        </li>
      </ul>
    </details>
  </li>
  <Menu.Item as="button">Item 3</Menu.Item>
</Menu>`}
            />
          )}
        </div>

        <h2>API</h2>
        <p className="text-sm text-base-content/70">
          `Menu.Item` 内置了常用链接能力，导航跳转示例里出现的 `to`、`href`、`target`
          等属性可直接用于菜单项。
        </p>
        <h3>Menu.Item 链接相关</h3>
        <ApiTable rows={menuItemLinkApiRows} />
      </div>
    </SidebarPlayground>
  )
}

export default MenuDemo
