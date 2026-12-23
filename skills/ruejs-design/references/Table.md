# Table · 表格

下例接收服务端返回的当前页。父组件在 changePage 中请求下一页并更新 rows、page 和 total。

## 常用参数与事件

- `dataSource` 行对象数组
- `columns` 列数组，含 title、dataIndex、formatter、sorter 等
- `rowKey` `string|((record: any) => TableKey)`，默认 `'key'`
- `pagination` `false | { current?, pageSize?, defaultCurrent?, defaultPageSize?, onChange? }`
- `loading` `boolean|{ spinning?: boolean; tip?: any }`
- `showHeader` `boolean`，默认 `true`
- `rowSelection` `{ selectedRowKeys?, onChange?, preserveSelectedRowKeys?, … }`
- `expandable` `{ expandedRowRender?, expandedRowKeys?, … }`
- `scroll` `{ x?: number|string|true, y?: number|string, scrollToFirstRowOnChange?: boolean }`
- `onChange` `(pagination, filters, sorter, extra)`

## 接入要点

- dataSource 是行数组。rowKey 默认取 key，也可传字段名或函数，每行须有稳定唯一键。
- columns 每列用 title、dataIndex。嵌套路径用字符串数组。formatter(value, record, index) 返回字符串或数字。
- 本地排序用 sorter(a,b)，筛选用 filters 和 onFilter(value,record)。统一监听 onChange(pagination,filters,sorter,extra)。
- 勾选用 rowSelection.selectedRowKeys 和 rowSelection.onChange(keys,rows,info)。loading 控制加载态。
- 0.9.23 的内置分页按处理后的行数算总量。服务端分页须关闭内置分页，外部 Pagination 的 pageSize 与接口保持一致，切换筛选后回到第一页。
- 本地分页传完整 dataSource 和 pagination 对象，初值 defaultCurrent 为 1、defaultPageSize 为 10。传 current 后需在 pagination.onChange 中写回。
- 需要展开详情时设置 expandable.expandedRowRender。勾选跨页保留时使用稳定 rowKey，并用 rowSelection.preserveSelectedRowKeys。

## 示例

```tsx
import { Table, Pagination } from '@rue-js/design'

type Order = { id: string; amount: number }
export const Orders = ({
  rows,
  total,
  page,
  changePage,
}: {
  rows: Order[]
  total: number
  page: number
  changePage: (page: number) => void
}) => (
  <div>
    <Table
      rowKey="id"
      dataSource={rows}
      pagination={false}
      columns={[
        { title: '订单号', dataIndex: 'id' },
        { title: '金额', dataIndex: 'amount', formatter: value => Number(value).toFixed(2) },
      ]}
    />
    <Pagination total={total} current={page} pageSize={20} onChange={changePage} />
  </div>
)
```
